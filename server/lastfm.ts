import {
	createCipheriv,
	createDecipheriv,
	createHash,
	hkdfSync,
	randomBytes,
} from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

type Fields = Record<string, string>;
type Input = Record<string, unknown>;
const endpoint = "https://ws.audioscrobbler.com/2.0/";
const periods = new Set([
	"overall",
	"7day",
	"1month",
	"3month",
	"6month",
	"12month",
]);
const readMethods = [
	"user.getInfo",
	"user.getRecentTracks",
	"user.getLovedTracks",
	"user.getTopTracks",
	"user.getTopArtists",
	"user.getTopAlbums",
	"user.getWeeklyTrackChart",
	"user.getWeeklyArtistChart",
	"user.getWeeklyAlbumChart",
	"track.getInfo",
	"track.getSimilar",
	"artist.getSimilar",
];

class Failure extends Error {
	constructor(
		readonly status: number,
		message: string,
		readonly code = 0,
	) {
		super(message);
	}
}
function text(value: unknown, max = 320): string {
	if (typeof value !== "string" || !value.trim() || value.length > max)
		throw new Failure(400, "Dados inválidos.");
	return value.trim();
}
export function signature(params: Fields, secret: string) {
	const payload = Object.keys(params)
		.filter((k) => !["format", "callback", "api_sig"].includes(k))
		.sort()
		.map((k) => k + params[k])
		.join("");
	return createHash("md5")
		.update(payload + secret, "utf8")
		.digest("hex");
}
function sessionCrypt(secret: string) {
	const key = Buffer.from(
		hkdfSync("sha256", secret, "heard/lastfm", "session/v1", 32),
	);
	return {
		wrap(data: Fields, lifetime: number) {
			const iv = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", key, iv);
			const body = Buffer.concat([
				cipher.update(
					JSON.stringify({ ...data, exp: Date.now() + lifetime }),
					"utf8",
				),
				cipher.final(),
			]);
			return Buffer.concat([iv, cipher.getAuthTag(), body]).toString(
				"base64url",
			);
		},
		open(token: string, purpose: string): Fields {
			try {
				if (token.length > 4096) throw new Error();
				const buf = Buffer.from(token, "base64url");
				const cipher = createDecipheriv(
					"aes-256-gcm",
					key,
					buf.subarray(0, 12),
				);
				cipher.setAuthTag(buf.subarray(12, 28));
				const data = JSON.parse(
					Buffer.concat([
						cipher.update(buf.subarray(28)),
						cipher.final(),
					]).toString("utf8"),
				);
				if (data.exp < Date.now() || data.purpose !== purpose)
					throw new Error();
				return data;
			} catch {
				throw new Failure(
					401,
					"Autorização expirada. Conecte sua conta novamente.",
				);
			}
		},
	};
}
function recording(input: Input): Fields {
	const fields: Fields = {
		track: text(input.track),
		artist: text(input.artist),
	};
	if (input.album) fields.album = text(input.album);
	if (
		typeof input.duration === "number" &&
		input.duration > 0 &&
		Number.isFinite(input.duration)
	)
		fields.duration = String(Math.round(input.duration));
	return fields;
}
export async function lastfmAction(
	input: Input,
	authorization: string,
	credentials: {
		key?: string;
		secret?: string;
		callback?: string;
		returnTo?: string;
	},
	send: typeof fetch = fetch,
) {
	const { key, secret } = credentials;
	if (input.action === "status") return { configured: Boolean(key && secret) };
	if (!key || !secret)
		throw new Failure(
			503,
			"O servidor precisa de LASTFM_API_KEY e LASTFM_SHARED_SECRET.",
		);
	const session = sessionCrypt(secret);
	async function call(method: string, fields: Fields = {}, write = false) {
		const params: Fields = { ...fields, method, api_key: key as string };
		const form = new URLSearchParams({
			...params,
			api_sig: signature(params, secret as string),
			format: "json",
		});
		const response = await send(write ? endpoint : `${endpoint}?${form}`, {
			method: write ? "POST" : "GET",
			body: write ? form : undefined,
			signal: AbortSignal.timeout(12000),
		});
		const data = await response.json();
		if (!response.ok || data.error) {
			const code = Number(data.error);
			if (code === 9)
				throw new Failure(401, "Sessão revogada. Reconecte o Last.fm.", code);
			if (code === 14)
				throw new Failure(
					409,
					"Autorize o Heard no Last.fm e tente confirmar novamente.",
					code,
				);
			if (code === 15)
				throw new Failure(401, "O pedido de autorização expirou.", code);
			if (
				[11, 16, 29].includes(code) ||
				response.status === 429 ||
				response.status >= 500
			)
				throw new Failure(503, "Last.fm temporariamente indisponível.", code);
			throw new Failure(400, "O Last.fm recusou o pedido.", code);
		}
		return data;
	}
	if (
		input.action === "web-connect" &&
		credentials.callback &&
		credentials.returnTo
	) {
		const nonce = text(input.nonce, 64);
		if (!/^[a-f\d-]{36}$/i.test(nonce))
			throw new Failure(400, "Pedido de autorização inválido.");
		const callback = new URL(credentials.callback);
		callback.searchParams.set(
			"state",
			session.wrap(
				{ purpose: "web-grant", nonce, returnTo: credentials.returnTo },
				15 * 60000,
			),
		);
		return {
			url: `https://www.last.fm/api/auth/?${new URLSearchParams({ api_key: key, cb: callback.href })}`,
		};
	}
	if (input.action === "connect") {
		const data = await call("auth.getToken");
		const token = text(data.token, 160);
		return {
			url: `https://www.last.fm/api/auth/?${new URLSearchParams({ api_key: key, token })}`,
			ticket: session.wrap({ token, purpose: "grant" }, 60 * 60 * 1000),
		};
	}
	if (input.action === "confirm" || input.action === "web-confirm") {
		const web = input.action === "web-confirm";
		const { token, nonce } = session.open(
			text(input.ticket, 4096),
			web ? "web-return" : "grant",
		);
		if (web && nonce !== input.nonce)
			throw new Failure(
				403,
				"Autorize o Heard na mesma aba em que iniciou a conexão.",
			);
		const { session: result } = await call("auth.getSession", { token });
		const user = text(result.name);
		return {
			user,
			session: session.wrap(
				{ user, sk: text(result.key), purpose: "session" },
				90 * 86400000,
			),
		};
	}
	const { user, sk } = session.open(
		authorization.replace(/^Bearer /, ""),
		"session",
	);
	if (input.action === "scrobble") {
		if (
			!Array.isArray(input.rows) ||
			input.rows.length < 1 ||
			input.rows.length > 50
		)
			throw new Failure(400, "Lote deve ter entre 1 e 50 faixas.");
		const fields: Fields = { sk };
		input.rows.forEach((row: Input, i: number) => {
			if (
				!row ||
				!Number.isSafeInteger(row.timestamp) ||
				Number(row.timestamp) <= 0
			)
				throw new Failure(400, "Timestamp inválido.");
			for (const [key, value] of Object.entries({
				...recording(row),
				timestamp: String(row.timestamp),
			}))
				fields[`${key}[${i}]`] = value;
		});
		const result = await call("track.scrobble", fields, true);
		if (!result.scrobbles?.["@attr"])
			throw new Failure(502, "Resposta incompleta do Last.fm.");
		return {
			accepted: Number(result.scrobbles["@attr"].accepted),
			ignored: Number(result.scrobbles["@attr"].ignored),
		};
	}
	if (input.action === "now") {
		await call("track.updateNowPlaying", { ...recording(input), sk }, true);
		return { ok: true };
	}
	if (input.action === "love" || input.action === "unlove") {
		await call(
			`track.${input.action}`,
			{ track: text(input.track), artist: text(input.artist), sk },
			true,
		);
		return { ok: true };
	}
	if (input.action === "tag" || input.action === "untag") {
		const add = input.action === "tag";
		await call(
			add ? "track.addTags" : "track.removeTag",
			{
				track: text(input.track),
				artist: text(input.artist),
				[add ? "tags" : "tag"]: text(input.tag, 255),
				sk,
			},
			true,
		);
		return { ok: true };
	}
	if (input.action === "read" && readMethods.includes(String(input.method))) {
		const method = String(input.method);
		const fields: Fields = {};
		if (method.startsWith("user.")) fields.user = user;
		else fields.artist = text(input.artist);
		if (method.startsWith("track.")) fields.track = text(input.track);
		if (method === "track.getInfo") fields.username = user;
		if (method.startsWith("user.getTop"))
			fields.period = periods.has(String(input.period))
				? String(input.period)
				: "overall";
		if (method !== "user.getInfo") fields.limit = "50";
		if (method === "user.getRecentTracks") {
			for (const [key, max] of Object.entries({
				page: 1_000_000,
				limit: 200,
				from: 0x7fffffff,
				to: 0x7fffffff,
			})) {
				if (input[key] === undefined) continue;
				const value = input[key];
				if (
					typeof value !== "number" ||
					!Number.isSafeInteger(value) ||
					value < 1 ||
					value > max
				)
					throw new Failure(400, "Página ou intervalo inválido.");
				fields[key] = String(value);
			}
		}
		return { data: await call(method, fields) };
	}
	throw new Failure(400, "Ação desconhecida.");
}

export function lastfmCallback(url: URL, secret: string) {
	const session = sessionCrypt(secret);
	const { nonce, returnTo } = session.open(
		text(url.searchParams.get("state"), 4096),
		"web-grant",
	);
	const target = new URL(returnTo);
	const token = url.searchParams.get("token");
	target.hash = token
		? `lastfm=${session.wrap({ purpose: "web-return", nonce, token: text(token, 160) }, 5 * 60000)}`
		: "lastfm=cancel";
	return target.href;
}

export async function lastfmHandler(
	req: IncomingMessage & { body?: unknown },
	res: ServerResponse,
) {
	const origin = req.headers.origin ?? "";
	const publicOrigin =
		process.env.HEARD_WEB_ORIGIN || "https://realkalashnikov-heard.vercel.app";
	const allowed = new Set([
		publicOrigin,
		"https://realkalashnikov.github.io",
		"http://tauri.localhost",
		"https://tauri.localhost",
		"tauri://localhost",
	]);
	const development =
		!process.env.VERCEL &&
		/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
	res.setHeader("Cache-Control", "no-store");
	res.setHeader("Vary", "Origin");
	res.setHeader("Content-Type", "application/json");
	if (origin && !allowed.has(origin) && !development) {
		res.writeHead(403).end("{}");
		return;
	}
	if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
	if (req.method === "GET") {
		try {
			const secret = process.env.LASTFM_SHARED_SECRET;
			if (!secret) throw new Error();
			const redirect = lastfmCallback(
				new URL(req.url ?? "/", publicOrigin),
				secret,
			);
			res
				.writeHead(303, {
					Location: redirect,
					"Referrer-Policy": "no-referrer",
				})
				.end();
		} catch {
			res
				.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
				.end(
					"Autorização inválida ou expirada. Volte ao Heard e tente novamente.",
				);
		}
		return;
	}
	if (req.method === "OPTIONS") {
		res.setHeader(
			"Access-Control-Allow-Headers",
			"Authorization, Content-Type",
		);
		res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
		res.writeHead(204).end();
		return;
	}
	if (
		req.method !== "POST" ||
		!req.headers["content-type"]?.startsWith("application/json")
	) {
		res.writeHead(405).end("{}");
		return;
	}
	try {
		let data = req.body;
		if (data === undefined) {
			const parts: Buffer[] = [];
			let size = 0;
			for await (const chunk of req) {
				size += chunk.length;
				if (size > 96000) throw new Failure(413, "Pedido muito grande.");
				parts.push(Buffer.from(chunk));
			}
			data = Buffer.concat(parts).toString("utf8");
		}
		if (typeof data === "string") {
			try {
				data = JSON.parse(data);
			} catch {
				throw new Failure(400, "JSON inválido.");
			}
		}
		if (!data || typeof data !== "object" || Array.isArray(data))
			throw new Failure(400, "Pedido inválido.");
		const result = await lastfmAction(
			data as Input,
			req.headers.authorization ?? "",
			{
				key: process.env.LASTFM_API_KEY,
				secret: process.env.LASTFM_SHARED_SECRET,
				callback: `${development ? origin : publicOrigin}/api/lastfm`,
				returnTo:
					development || origin === publicOrigin
						? `${origin}/`
						: origin === "https://realkalashnikov.github.io"
							? `${origin}/heard/`
							: undefined,
			},
		);
		res.writeHead(200).end(JSON.stringify(result));
	} catch (error) {
		const failure =
			error instanceof Failure
				? error
				: new Failure(502, "O Last.fm não respondeu.");
		res
			.writeHead(failure.status)
			.end(JSON.stringify({ error: failure.message, code: failure.code }));
	}
}
