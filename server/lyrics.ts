import type { IncomingMessage, ServerResponse } from "node:http";
import {
	bestLyrics,
	parseLrc,
	type LyricsResult,
	type LyricLine,
} from "../packages/core/src/lyrics.js";

type Recording = {
	title: string;
	artist: string;
	duration: number;
	album: string;
	id: string;
};
const norm = (s: string) =>
	s
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();
function matches(
	q: Recording,
	title: string,
	artist: string,
	duration?: number,
) {
	return (
		norm(title) === norm(q.title) &&
		(norm(artist) === norm(q.artist) ||
			(duration && norm(artist) === norm(q.artist.split(", ")[0]))) &&
		(!duration || !q.duration || Math.abs(q.duration - duration) <= 5)
	);
}
async function request(
	url: string,
	signal: AbortSignal,
	options?: RequestInit,
) {
	const res = await fetch(url, { ...options, signal });
	if (!res.ok) throw new Error("Provedor indisponível");
	return res;
}
async function lrclib(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult> {
	const params = new URLSearchParams({
		artist_name: q.artist,
		track_name: q.title,
	});
	if (q.duration) params.set("duration", String(q.duration));
	if (q.album) params.set("album_name", q.album);
	const data = await (
		await request(`https://lrclib.net/api/get?${params}`, signal)
	).json();
	return {
		provider: "LRCLIB",
		lines: parseLrc(data.syncedLyrics ?? ""),
		plain: data.plainLyrics || (data.instrumental ? "Faixa instrumental." : ""),
	};
}
type DeezerLyrics = {
	text?: string;
	synchronizedLines?: {
		milliseconds: number;
		line: string;
		lineTranslated?: string;
	}[];
	synchronizedWordByWordLines?: {
		start: number;
		words: { start: number; end: number; word: string }[];
	}[];
};
async function deezer(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult | null> {
	const query = new URLSearchParams({
		q: `${q.artist} ${q.title}`,
		limit: "15",
	});
	const search = await (
		await request(`https://api.deezer.com/search?${query}`, signal)
	).json();
	const hit = search.data?.find(
		(t: { title: string; artist: { name: string }; duration: number }) =>
			matches(q, t.title, t.artist.name, t.duration),
	);
	if (!hit) return null;
	const { jwt } = await (
		await request("https://auth.deezer.com/login/anonymous?jo=p&rto=c", signal)
	).json();
	if (!jwt) return null;
	const result = await (
		await request("https://pipe.deezer.com/api", signal, {
			method: "POST",
			headers: {
				Authorization: `Bearer ${jwt}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				variables: { id: String(hit.id) },
				query:
					"query($id:String!){track(trackId:$id){lyrics{text synchronizedLines{line lineTranslated milliseconds} synchronizedWordByWordLines{start words{start end word}}}}}",
			}),
		})
	).json();
	const lyric: DeezerLyrics | undefined = result.data?.track?.lyrics;
	if (!lyric) return null;
	const timed = lyric.synchronizedLines ?? [];
	const lines: LyricLine[] = (lyric.synchronizedWordByWordLines ?? [])
		.filter((l) => l.words?.length)
		.map((l) => ({
			time: l.start / 1000,
			text: l.words.map((w) => w.word).join(" "),
			words: l.words
				.filter((w) => w.end > w.start)
				.map((w) => ({
					text: w.word,
					start: w.start / 1000,
					end: w.end / 1000,
				})),
			translation: timed.find((t) => Number(t.milliseconds) === Number(l.start))
				?.lineTranslated,
		}));
	return {
		provider: "Deezer",
		plain: lyric.text,
		lines: lines.length
			? lines
			: timed.map((l) => ({
					time: l.milliseconds / 1000,
					text: l.line,
					translation: l.lineTranslated,
				})),
	};
}
let desktopToken: { value: string; expires: number } | undefined;

async function musixmatch(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult | null> {
	async function call(method: string, fields: Record<string, string>) {
		const params = new URLSearchParams({
			app_id: "web-desktop-app-v1.0",
			...fields,
		});
		const { message } = await (
			await request(
				`https://apic-desktop.musixmatch.com/ws/1.1/${method}?${params}`,
				signal,
			)
		).json();
		if (message?.header?.status_code === 401) desktopToken = undefined;
		return message?.header?.status_code === 200 ? message.body : null;
	}
	if (!desktopToken || desktopToken.expires <= Date.now()) {
		const token = (await call("token.get", {}))?.user_token;
		if (typeof token !== "string" || !token) return null;
		desktopToken = { value: token, expires: Date.now() + 55_000 };
	}
	const usertoken = desktopToken.value;
	const data = await call("macro.subtitles.get", {
		usertoken,
		q_track: q.title,
		q_artist: q.artist,
		namespace: "lyrics_richsynched",
		subtitle_format: "mxm",
		format: "json",
	});
	const calls = data?.macro_calls;
	const track = calls?.["matcher.track.get"]?.message?.body?.track;
	if (
		!track ||
		!matches(q, track.track_name, track.artist_name, track.track_length)
	)
		return null;
	const plain = calls["track.lyrics.get"]?.message?.body?.lyrics?.lyrics_body;
	const subtitle =
		calls["track.subtitles.get"]?.message?.body?.subtitle_list?.[0]?.subtitle
			?.subtitle_body;
	let lines: LyricLine[] = [];
	if (subtitle) {
		const parsed = JSON.parse(subtitle);
		const rows = Array.isArray(parsed) ? parsed : parsed?.subtitle;
		if (Array.isArray(rows))
			lines = rows
				.filter((row) => row?.text && Number.isFinite(row.time?.total))
				.map((row) => ({ text: row.text, time: row.time.total }));
	}
	if (track.has_richsync)
		try {
			const rich = await call("track.richsync.get", {
				usertoken,
				track_id: String(track.track_id),
				commontrack_id: String(track.commontrack_id),
			});
			const timed = parseRichsync(rich?.richsync?.richsync_body);
			if (timed.length) lines = timed;
		} catch {
			/* Keep available line timings when richsync is unavailable. */
		}
	return { provider: "Musixmatch", lines, plain };
}

export function parseRichsync(body?: string): LyricLine[] {
	if (!body) return [];
	const rows = JSON.parse(body);
	if (!Array.isArray(rows)) return [];
	return rows.flatMap((row) => {
		if (
			!Number.isFinite(row.ts) ||
			!Number.isFinite(row.te) ||
			!Array.isArray(row.l)
		)
			return [];
		const words = row.l.map((part: { c: string; o: number }, i: number) => ({
			text: part.c,
			start: row.ts + part.o,
			end: i + 1 < row.l.length ? row.ts + row.l[i + 1].o : row.te,
		}));
		if (
			!words.length ||
			words.some(
				(w: { text: string; start: number; end: number }) =>
					typeof w.text !== "string" ||
					!Number.isFinite(w.start) ||
					!(w.end > w.start),
			)
		)
			return [];
		return [
			{
				time: row.ts,
				text: row.x || words.map((w: { text: string }) => w.text).join(""),
				words,
			},
		];
	});
}
async function letras(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult | null> {
	const params = new URLSearchParams({
		q: `${q.title} ${q.artist}`,
		wt: "json",
		callback: "LetrasSug",
	});
	const raw = await (
		await request(`https://solr.sscdn.co/letras/m1/?${params}`, signal)
	).text();
	const data = JSON.parse(
		raw
			.trim()
			.replace(/^LetrasSug\(/, "")
			.replace(/\);?$/, ""),
	);
	const doc = data.response?.docs?.find(
		(d: { t: string; txt: string; art: string }) =>
			String(d.t) === "2" && matches(q, d.txt, d.art),
	);
	if (!doc || ![doc.dns, doc.url].every((s) => /^[\w-]+$/.test(s))) return null;
	const html = await (
		await request(`https://www.letras.mus.br/${doc.dns}/${doc.url}/`, signal)
	).text();
	const plain = html
		.match(/<div class="lyric-original[^>]*">([\s\S]*?)<\/div>/i)?.[1]
		.replace(/<br\s*\/?>|<\/p>/gi, "\n")
		.replace(/<[^>]+>/g, "")
		.replace(/&amp;/g, "&")
		.trim();
	const meta = html.match(
		/_omq\.push\(\['ui\/lyric',\s*({[\s\S]*?})\s*,/i,
	)?.[1];
	const lines: LyricLine[] = [];
	if (meta)
		try {
			const { ID, YoutubeID } = JSON.parse(meta);
			if (/^\d+$/.test(String(ID)) && q.id && YoutubeID === q.id) {
				const sub = await (
					await request(
						`https://www.letras.mus.br/api/v2/subtitle/${ID}/${YoutubeID}/`,
						signal,
					)
				).json();
				for (const [text, start] of JSON.parse(sub.Original.Subtitle))
					if (typeof text === "string" && Number.isFinite(Number(start)))
						lines.push({ time: Number(start), text });
			}
		} catch {
			/* original text remains available without subtitles */
		}
	return { provider: "Letras.mus", lines, plain };
}

export async function lyricsHandler(req: IncomingMessage, res: ServerResponse) {
	res.setHeader("Access-Control-Allow-Origin", "*");
	if (req.method !== "GET") return res.writeHead(405).end();
	const p = new URL(req.url ?? "/", "https://heard.invalid").searchParams;
	const q = {
		title: p.get("title")?.trim() ?? "",
		artist: p.get("artist")?.trim() ?? "",
		album: p.get("album") ?? "",
		duration: Number(p.get("duration")),
		id: p.get("id") ?? "",
	};
	if (
		!q.title ||
		!q.artist ||
		q.title.length > 512 ||
		q.artist.length > 512 ||
		q.album.length > 512 ||
		!Number.isFinite(q.duration) ||
		q.duration < 0
	)
		return res.writeHead(400).end();
	const signal = AbortSignal.timeout(6500);
	const results = await Promise.all(
		[deezer, musixmatch, lrclib, letras].map((provider) =>
			provider(q, signal).catch(() => null),
		),
	);
	const lyrics = bestLyrics(results);
	res.setHeader("Content-Type", "application/json");
	if (lyrics)
		res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");
	res.writeHead(lyrics ? 200 : 404).end(JSON.stringify(lyrics));
}
