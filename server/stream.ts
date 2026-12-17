import type { IncomingMessage, ServerResponse } from "node:http";
import { Constants, Innertube } from "youtubei.js";
import { fetchForYouTube } from "./youtube-fetch.js";
import { inspectAsset, licensedEditions, type LicensedAsset } from './licensed-audio.js';

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_CHUNK = 1_048_576;
const MAX_DIRECT = 3_800_000;
const CLIENTS = ["VISIONOS", "ANDROID_VR", "IOS"] as const;
type StreamClient = (typeof CLIENTS)[number];
export type AudioCodec = "opus" | "aac";

export type AudioCandidate = {
	itag?: number;
	url?: string;
	mime_type: string;
	bitrate: number;
	content_length?: number;
	has_audio: boolean;
	has_video: boolean;
	is_dubbed?: boolean;
	audio_track?: { audio_is_default: boolean };
};

type ResolvedStream = {
	itag?: number;
	url: string;
	mime: string;
	contentLength?: number;
	client: StreamClient;
	expiresAt: number;
};

export type ByteRange =
	| { kind: "full" }
	| { kind: "partial"; start: number; end?: number }
	| { kind: "invalid"; total?: number };

export function pickAudioFormat<T extends AudioCandidate>(
	formats: readonly T[],
	codec: AudioCodec = "opus",
): T | undefined {
	const available = formats.filter(
		(f) => f.has_audio && !f.has_video && Boolean(f.url),
	);
	if (!available.length) return undefined;
	const original = available.filter(
		(f) => !f.is_dubbed && f.audio_track?.audio_is_default !== false,
	);
	const pool = original.length ? original : available;
	const byBitrate = [...pool].sort((a, b) => b.bitrate - a.bitrate);
	if (codec === "aac") {
		return (
			byBitrate.find((f) => f.itag === 140) ??
			byBitrate.find((f) => f.mime_type.includes("audio/mp4")) ??
			byBitrate[0]
		);
	}
	return (
		byBitrate.find((f) => f.itag === 251) ??
		byBitrate.find((f) => f.mime_type.includes("opus")) ??
		byBitrate.find((f) => f.itag === 140) ??
		byBitrate[0]
	);
}

export function parseByteRange(
	header: string | null | undefined,
	total?: number,
	maxChunk = MAX_CHUNK,
): ByteRange {
	if (!header) return { kind: "full" };
	const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
	if (!match) return { kind: "invalid", total };
	const [, rawStart, rawEnd] = match;
	if (!rawStart && !rawEnd) return { kind: "invalid", total };
	let start: number;
	let requestedEnd: number | undefined;
	if (!rawStart) {
		if (!total || total <= 0) return { kind: "invalid", total };
		const suffix = Number(rawEnd);
		if (!Number.isFinite(suffix) || suffix <= 0) return { kind: "invalid", total };
		start = Math.max(0, total - suffix);
		requestedEnd = total - 1;
	} else {
		start = Number(rawStart);
		requestedEnd = rawEnd ? Number(rawEnd) : undefined;
		if (
			!Number.isFinite(start) ||
			start < 0 ||
			(requestedEnd !== undefined &&
				(!Number.isFinite(requestedEnd) || requestedEnd < start))
		) {
			return { kind: "invalid", total };
		}
	}
	if (total !== undefined && total > 0 && start >= total) {
		return { kind: "invalid", total };
	}
	const ceiling = start + maxChunk - 1;
	const end =
		total !== undefined && total > 0
			? Math.min(requestedEnd ?? ceiling, ceiling, total - 1)
			: requestedEnd !== undefined
				? Math.min(requestedEnd, ceiling)
				: ceiling;
	return { kind: "partial", start, end };
}

function parseTotalFromContentRange(header: string | null): number | undefined {
	if (!header) return undefined;
	const match = /\/(\d+)$/.exec(header.trim());
	if (!match) return undefined;
	const total = Number(match[1]);
	return Number.isFinite(total) && total > 0 ? total : undefined;
}

let clientPromise: Promise<Innertube> | undefined;
function getStreamClient(): Promise<Innertube> {
	const visitorData = process.env.YOUTUBE_VISITOR_DATA?.trim() || undefined;
	const cookie = process.env.YOUTUBE_COOKIE?.trim() || undefined;
	const poToken = process.env.YOUTUBE_PO_TOKEN?.trim() || undefined;
	clientPromise ??= Innertube.create({
		lang: "pt",
		location: "BR",
		retrieve_player: false,
		generate_session_locally: Boolean(visitorData),
		visitor_data: visitorData,
		cookie,
		po_token: poToken,
		fetch: fetchForYouTube,
	}).catch((error) => {
		clientPromise = undefined;
		throw error;
	});
	return clientPromise;
}

const streamCache = new Map<string, ResolvedStream>();
const pendingResolutions = new Map<string, Promise<ResolvedStream>>();
// An <audio> error does not include HTTP headers. Its diagnostic HEAD should
// not repeat all the upstream player requests for the same denied stream.
const loginRequiredUntil = new Map<string, number>();

function clientHeaders(client: StreamClient): Record<string, string> {
	if (client === "IOS") return { "User-Agent": Constants.CLIENTS.IOS.USER_AGENT };
	if (client === "ANDROID_VR")
		return { "User-Agent": Constants.CLIENTS.ANDROID_VR.USER_AGENT };
	return {};
}

function expiryFor(url: string): number {
	try {
		const raw = Number(new URL(url).searchParams.get("expire"));
		if (Number.isFinite(raw) && raw > 0) {
			return Math.min(raw * 1000 - 120_000, Date.now() + 25 * 60_000);
		}
	} catch {
		/* Ignore malformed URL parameters. */
	}
	return Date.now() + 15 * 60_000;
}

async function resolveStream(
	videoId: string,
	codec: AudioCodec,
	forceRefresh = false,
): Promise<ResolvedStream> {
	const key = `${videoId}:${codec}`;
	if ((loginRequiredUntil.get(key) ?? 0) > Date.now()) throw new StreamLoginRequired();
	loginRequiredUntil.delete(key);
	if (!forceRefresh) {
		const cached = streamCache.get(key);
		if (cached && cached.expiresAt > Date.now()) return cached;
	} else {
		streamCache.delete(key);
	}
	const inflight = pendingResolutions.get(key);
	if (inflight) return inflight;

	const work = (async () => {
		const yt = await getStreamClient();
		const poToken = process.env.YOUTUBE_PO_TOKEN?.trim() || undefined;
		let loginRequired = 0;
		for (const client of CLIENTS) {
			try {
				const info = await yt.getBasicInfo(videoId, {
					client,
					po_token: poToken,
				});
				const format = pickAudioFormat(
					info.streaming_data?.adaptive_formats ?? [],
					codec,
				);
				if (!format?.url) {
					if (info.playability_status?.status === 'LOGIN_REQUIRED') loginRequired++;
					console.warn('stream: no audio', client, info.playability_status?.status);
					continue;
				}
				const resolved: ResolvedStream = {
					itag: format.itag,
					url: format.url,
					mime: format.mime_type.split(";")[0]?.trim() || "audio/webm",
					contentLength: format.content_length,
					client,
					expiresAt: expiryFor(format.url),
				};
				if (streamCache.size >= 200) {
					const oldest = streamCache.keys().next();
					if (!oldest.done) streamCache.delete(oldest.value);
				}
				streamCache.set(key, resolved);
				return resolved;
			} catch (error) {
				console.warn('stream: player request failed', client, error instanceof Error ? error.name : 'unknown');
			}
		}
		if (loginRequired === CLIENTS.length) {
			if (loginRequiredUntil.size >= 200) {
				const oldest = loginRequiredUntil.keys().next();
				if (!oldest.done) loginRequiredUntil.delete(oldest.value);
			}
			loginRequiredUntil.set(key, Date.now() + 15000);
			throw new StreamLoginRequired();
		}
		throw new Error("Stream de áudio indisponível para esta faixa.");
	})();

	pendingResolutions.set(key, work);
	try {
		return await work;
	} finally {
		pendingResolutions.delete(key);
	}
}

function setCorsHeaders(res: ServerResponse) {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Range");
	res.setHeader(
		"Access-Control-Expose-Headers",
		"Content-Range, Content-Length, Accept-Ranges, X-Heard-Stream-Error, X-Heard-Audio-Format",
	);
	res.setHeader("Accept-Ranges", "bytes");
	res.setHeader("Cache-Control", "no-store");
}

async function fetchUpstream(
	resolved: ResolvedStream | LicensedAsset,
	rangeHeader: string | undefined,
	signal: AbortSignal,
) {
	return fetch(resolved.url, {
		headers: {
			...('client' in resolved ? clientHeaders(resolved.client) : resolved.etag ? { 'If-Match': resolved.etag } : {}),
			...(rangeHeader ? { Range: rangeHeader } : {}),
		},
		signal,
		redirect: 'client' in resolved ? 'follow' : 'error',
	});
}

// A successful status can still be followed by a truncated body. Only commit a
// bounded range to the browser once the whole requested interval is available.
export async function readCatalogRange(load: (part: string) => Promise<Response>, range: string, total: number, signal: AbortSignal) {
	const [start, end] = range.slice(6).split('-').map(Number);
	const size = end - start + 1;
	if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_CHUNK || end >= total) throw new Error('Intervalo inválido');
	const bytes = new Uint8Array(size);
	let offset = 0;
	let limit = size;
	let headers: Headers | undefined;
	let failures = 0;
	while (offset < size) {
		signal.throwIfAborted();
		const before = offset;
		const last = Math.min(end, start + offset + limit - 1);
		try {
			const response = await load(`bytes=${start + offset}-${last}`);
			if (!response.ok && response.status < 500) return response;
			const expected = `bytes ${start + offset}-${last}/${total}`;
			if (response.status !== 206 || response.headers.get('content-range') !== expected || !response.body) {
				void response.body?.cancel();
				throw new Error('Intervalo de áudio inválido');
			}
			if (headers && headers.get('etag') !== response.headers.get('etag')) {
				void response.body.cancel();
				offset = 0;
				headers = undefined;
				throw new Error('A edição de áudio mudou');
			}
			headers ??= new Headers(response.headers);
			const reader = response.body.getReader();
			while (true) {
				const { value, done } = await reader.read();
				if (done) break;
				if (start + offset + value.length > last + 1) { void reader.cancel(); offset = before; throw new Error('Intervalo excedido'); }
				bytes.set(value, offset);
				offset += value.length;
			}
			if (start + offset !== last + 1) throw new Error('Intervalo incompleto');
		} catch (error) {
			if (signal.aborted || ++failures > 2) throw error;
			if (start + offset === last + 1) offset = before;
			if (offset === before) {
				limit = Math.max(65536, Math.ceil(limit / 2));
				await new Promise(resolve => setTimeout(resolve, 100 * failures));
			}
		}
	}
	const result = new Response(bytes, { status: 206, headers });
	result.headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
	result.headers.set('Content-Length', String(size));
	return result;
}

export async function streamHandler(req: IncomingMessage, res: ServerResponse) {
	setCorsHeaders(res);
	if (req.method === "OPTIONS") {
		res.writeHead(204).end();
		return;
	}
	if (req.method !== "GET" && req.method !== "HEAD") {
		res.writeHead(405).end();
		return;
	}
	const url = new URL(req.url ?? "/", "https://heard.invalid");
	const videoId = url.searchParams.get("id")?.trim() ?? "";
	if (!VIDEO_ID.test(videoId)) {
		res.setHeader("Content-Type", "application/json");
		res.writeHead(400).end(JSON.stringify({ error: "Identificador inválido." }));
		return;
	}
	const codec: AudioCodec =
		url.searchParams.get("codec") === "aac" ? "aac" : "opus";
	const editions = licensedEditions(videoId);
	const spatial = url.searchParams.get('edition') === 'atmos';
	if (spatial && !editions?.atmos) {
		res.writeHead(404).end();
		return;
	}

	const abort = new AbortController();
	const timeout = setTimeout(() => abort.abort(), 22000);
	const onClose = () => abort.abort();
	res.on("close", onClose);

	try {
		const licensedUrl = spatial ? editions?.atmos : editions?.stereo;
		let resolved = licensedUrl ? await inspectAsset(licensedUrl, spatial, abort.signal) : await resolveStream(videoId, codec);
		if (req.method === "HEAD") {
			if (!resolved.contentLength) {
				const probe = await fetchUpstream(resolved, "bytes=0-0", abort.signal);
				void probe.body?.cancel();
				resolved.contentLength = parseTotalFromContentRange(
					probe.headers.get("content-range"),
				);
			}
			res.setHeader("Content-Type", resolved.mime);
			if ('joc' in resolved && resolved.joc) res.setHeader('X-Heard-Audio-Format', 'ec3-joc');
			if (resolved.contentLength) {
				res.setHeader("Content-Length", String(resolved.contentLength));
			}
			res.writeHead(200).end();
			return;
		}

		let parsed = parseByteRange(
			req.headers.range,
			resolved.contentLength,
			MAX_CHUNK,
		);
		if (parsed.kind === "invalid") {
			if (parsed.total) {
				res.setHeader("Content-Range", `bytes */${parsed.total}`);
			}
			res.writeHead(416).end();
			return;
		}

		if (
			parsed.kind === "full" &&
			process.env.VERCEL &&
			(!resolved.contentLength || resolved.contentLength > MAX_DIRECT)
		) {
			parsed = {
				kind: "partial",
				start: 0,
				end: resolved.contentLength
					? Math.min(MAX_CHUNK - 1, resolved.contentLength - 1)
					: MAX_CHUNK - 1,
			};
		}

		const upstreamRange =
			parsed.kind === "partial"
				? `bytes=${parsed.start}-${parsed.end ?? ""}`
				: resolved.contentLength
					? `bytes=0-${resolved.contentLength - 1}`
					: undefined;

		const load = (part = upstreamRange) => fetchUpstream(resolved, part, abort.signal);
		const read = () => 'client' in resolved && parsed.kind === 'partial' && upstreamRange && resolved.contentLength
			? readCatalogRange(load, upstreamRange, resolved.contentLength, abort.signal) : load();
		let upstream = await read();
		if ('client' in resolved && (upstream.status === 403 || upstream.status === 410)) {
			void upstream.body?.cancel();
			const fresh = await resolveStream(videoId, codec, true);
			if (fresh.itag !== resolved.itag || fresh.mime !== resolved.mime || fresh.contentLength !== resolved.contentLength) {
				throw new Error('Formato alterado durante a renovação do áudio');
			}
			resolved = fresh;
			upstream = await read();
		}

		if (!upstream.ok && upstream.status !== 206) {
			void upstream.body?.cancel();
			res.setHeader("Content-Type", "application/json");
			res
				.writeHead(502)
				.end(JSON.stringify({ error: "Não foi possível obter o áudio." }));
			return;
		}

		const upstreamContentRange = upstream.headers.get("content-range");
		if (!('client' in resolved) && upstreamRange) {
			const expected = `${upstreamRange.replace('=', ' ')}/${resolved.contentLength}`;
			if (upstream.status !== 206 || upstreamContentRange !== expected) {
				void upstream.body?.cancel();
				throw new Error('A origem licenciada não respeitou o intervalo solicitado.');
			}
		}
		const detectedTotal =
			resolved.contentLength ?? parseTotalFromContentRange(upstreamContentRange);
		if (detectedTotal && !resolved.contentLength) {
			resolved.contentLength = detectedTotal;
		}

		const contentType =
			upstream.headers.get("content-type") || resolved.mime;
		if ('joc' in resolved && resolved.joc) res.setHeader('X-Heard-Audio-Format', 'ec3-joc');
		res.setHeader("Content-Type", contentType);

		const isPartial =
			upstream.status === 206 || parsed.kind === "partial";
		if (isPartial) {
			if (upstreamContentRange) {
				res.setHeader("Content-Range", upstreamContentRange);
			} else if (parsed.kind === "partial" && detectedTotal) {
				const end = parsed.end ?? Math.min(parsed.start + MAX_CHUNK - 1, detectedTotal - 1);
				res.setHeader(
					"Content-Range",
					`bytes ${parsed.start}-${end}/${detectedTotal}`,
				);
			}
		}

		const contentLength = upstream.headers.get("content-length");
		if (contentLength) res.setHeader("Content-Length", contentLength);

		res.writeHead(isPartial ? 206 : 200);
		if (!upstream.body) {
			res.end();
			return;
		}

		const reader = upstream.body.getReader();
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done || res.destroyed) {
					if (res.destroyed) void reader.cancel();
					break;
				}
				if (!res.write(value) && !res.destroyed) {
					await new Promise<void>((resolve) => res.once("drain", resolve));
				}
			}
			if (!res.writableEnded && !res.destroyed) res.end();
		} finally {
			reader.releaseLock();
		}
	} catch (error) {
		if (!res.headersSent) {
			res.removeHeader('X-Heard-Audio-Format');
			if (error instanceof StreamLoginRequired) res.setHeader("X-Heard-Stream-Error", "upstream-session-required");
			res.setHeader("Content-Type", "application/json");
			res
				.writeHead(error instanceof StreamLoginRequired ? 503 : 502)
				.end(JSON.stringify({ error: error instanceof StreamLoginRequired ? 'O YouTube exige uma sessão para reproduzir esta faixa a partir do servidor.' : 'Stream de áudio indisponível.' }));
		} else if (!res.writableEnded) {
			res.end();
		}
	} finally {
		clearTimeout(timeout);
		res.off("close", onClose);
	}
}

class StreamLoginRequired extends Error {}
