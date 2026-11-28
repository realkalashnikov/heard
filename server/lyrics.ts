import type { IncomingMessage, ServerResponse } from "node:http";
import {
	bestLyrics,
	hasNonLatinScript,
	isBackingVocalLine,
	needsServerRomanization,
	parseLrc,
	parseWriters,
	romanizeOffline,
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
const stripFeat = (s: string) =>
	s.replace(/\s*[([](?:feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]/gi, "").trim();
export function matches(
	q: Recording,
	title: string,
	artist: string,
	duration?: number,
) {
	const closeDuration =
		!duration || !q.duration || Math.abs(q.duration - duration) <= 5;
	if (!closeDuration) return false;
	const exactTitle = norm(title) === norm(q.title);
	const featTitle =
		Boolean(duration && q.duration) &&
		norm(stripFeat(title)) === norm(stripFeat(q.title));
	const primaryArtist = norm(q.artist.split(/,\s*|\s*&\s*/)[0] ?? q.artist);
	const artistMatch =
		norm(artist) === norm(q.artist) ||
		(Boolean(duration) && norm(artist) === primaryArtist);
	return (exactTitle || featTitle) && artistMatch;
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
type LrcRow = {
	trackName?: string;
	artistName?: string;
	duration?: number;
	syncedLyrics?: string;
	plainLyrics?: string;
	instrumental?: boolean;
};
async function lrclib(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult | null> {
	const params = new URLSearchParams({
		artist_name: q.artist,
		track_name: q.title,
	});
	if (q.duration) params.set("duration", String(q.duration));
	if (q.album) params.set("album_name", q.album);
	try {
		const data: LrcRow = await (
			await request(`https://lrclib.net/api/get?${params}`, signal)
		).json();
		const lines = parseLrc(data.syncedLyrics ?? "");
		const plain =
			data.plainLyrics || (data.instrumental ? "Faixa instrumental." : "");
		if (lines.length || plain) return { provider: "LRCLIB", lines, plain };
	} catch {
		/* Fall back to filtered LRCLIB search when album or featuring tags differ. */
	}
	const search = new URLSearchParams({
		track_name: stripFeat(q.title),
		artist_name: q.artist.split(/,\s*|\s*&\s*/)[0] ?? q.artist,
	});
	const rows: LrcRow[] = await (
		await request(`https://lrclib.net/api/search?${search}`, signal)
	).json();
	if (!Array.isArray(rows)) return null;
	const valid = rows.filter(
		(r) =>
			r.trackName &&
			r.artistName &&
			matches(q, r.trackName, r.artistName, r.duration),
	);
	const picked = valid.find((r) => r.syncedLyrics) ?? valid[0];
	if (!picked) return null;
	return {
		provider: "LRCLIB",
		lines: parseLrc(picked.syncedLyrics ?? ""),
		plain:
			picked.plainLyrics || (picked.instrumental ? "Faixa instrumental." : ""),
	};
}
type DeezerLyrics = {
	text?: string;
	writers?: string;
	copyright?: string;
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
	const runQuery = async (withCredits: boolean) =>
		(
			await request("https://pipe.deezer.com/api", signal, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${jwt}`,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					variables: { id: String(hit.id) },
					query: withCredits
						? "query($id:String!){track(trackId:$id){lyrics{text writers copyright synchronizedLines{line lineTranslated milliseconds} synchronizedWordByWordLines{start words{start end word}}}}}"
						: "query($id:String!){track(trackId:$id){lyrics{text synchronizedLines{line lineTranslated milliseconds} synchronizedWordByWordLines{start words{start end word}}}}}",
				}),
			})
		).json();
	let result = await runQuery(true);
	if (!result.data?.track?.lyrics && result.errors?.length) {
		result = await runQuery(false);
	}
	const lyric: DeezerLyrics | undefined = result.data?.track?.lyrics;
	if (!lyric) return null;
	const timed = lyric.synchronizedLines ?? [];
	const lines: LyricLine[] = (lyric.synchronizedWordByWordLines ?? [])
		.filter((l) => l.words?.length)
		.map((l) => {
			const valid = l.words.filter((w) => w.end > w.start);
			return {
				time: l.start / 1000,
				text: l.words.map((w) => w.word).join(" "),
				words: valid.map((w, idx) => ({
					text: idx < valid.length - 1 ? `${w.word} ` : w.word,
					start: w.start / 1000,
					end: w.end / 1000,
				})),
				translation: timed.find(
					(t) => Number(t.milliseconds) === Number(l.start),
				)?.lineTranslated,
			};
		});
	const writers = parseWriters(lyric.writers);
	return {
		provider: "Deezer",
		plain: lyric.text,
		...(writers.length ? { writers } : {}),
		...(lyric.copyright?.trim() ? { copyright: lyric.copyright.trim() } : {}),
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
const desktopGuid = crypto.randomUUID();
const desktopHeaders = {
	accept: "application/json",
	"user-agent":
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
	cookie:
		"AWSELB=unknown; x-mxm-user-id=undefined; x-mxm-token-guid=undefined; mxm-encrypted-token=",
};

async function musixmatch(
	q: Recording,
	signal: AbortSignal,
): Promise<LyricsResult | null> {
	async function call(method: string, fields: Record<string, string>) {
		const params = new URLSearchParams({
			app_id: "web-desktop-app-v1.0",
			guid: desktopGuid,
			...fields,
		});
		const { message } = await (
			await request(
				`https://apic-desktop.musixmatch.com/ws/1.1/${method}?${params}`,
				signal,
				{ headers: desktopHeaders },
			)
		).json();
		if (message?.header?.status_code === 401) desktopToken = undefined;
		return message?.header?.status_code === 200 ? message.body : null;
	}
	if (!desktopToken || desktopToken.expires <= Date.now()) {
		const token = (await call("token.get", {}))?.user_token;
		// Musixmatch returns an all-zero decoy token when desktop access is restricted.
		if (
			typeof token !== "string" ||
			!token ||
			/^0{6,}|UpgradeOnly/i.test(token)
		)
			return null;
		desktopToken = { value: token, expires: Date.now() + 55_000 };
	}
	const usertoken = desktopToken.value;
	const data = await call("macro.subtitles.get", {
		usertoken,
		q_track: stripFeat(q.title),
		q_artist: q.artist.split(/,\s*|\s*&\s*/)[0] ?? q.artist,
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
	const lyricsObj = calls["track.lyrics.get"]?.message?.body?.lyrics;
	const plain = lyricsObj?.lyrics_body;
	const copyright =
		typeof lyricsObj?.lyrics_copyright === "string"
			? lyricsObj.lyrics_copyright.trim()
			: undefined;
	const writersMatch = copyright?.match(/Writer(?:\(s\)|s)?\s*:\s*([^\n]+)/i);
	const writers = parseWriters(writersMatch?.[1]);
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
	return {
		provider: "Musixmatch",
		lines,
		plain,
		...(writers.length ? { writers } : {}),
		...(copyright ? { copyright } : {}),
	};
}

export function parseRichsync(body?: string): LyricLine[] {
	if (!body) return [];
	const rows = JSON.parse(body);
	if (!Array.isArray(rows)) return [];
	return rows.flatMap((row) => {
		if (
			!Number.isFinite(row.ts) ||
			!Number.isFinite(row.te) ||
			!(row.te > row.ts) ||
			!Array.isArray(row.l)
		)
			return [];
		const words: { text: string; start: number; end: number }[] = [];
		for (let i = 0; i < row.l.length; i++) {
			const part = row.l[i] as { c?: unknown; o?: unknown };
			if (typeof part?.c !== "string" || !Number.isFinite(part?.o)) return [];
			const start = row.ts + Number(part.o);
			const next =
				i + 1 < row.l.length && Number.isFinite(row.l[i + 1]?.o)
					? row.ts + Number(row.l[i + 1].o)
					: row.te;
			if (!part.c.trim()) {
				const prev = words.at(-1);
				if (prev) prev.text += part.c;
				continue;
			}
			const end = next > start ? next : Math.max(start + 0.04, row.te);
			words.push({ text: part.c, start, end });
		}
		if (!words.length) return [];
		return [
			{
				time: row.ts,
				text: row.x || words.map((w) => w.text).join(""),
				words,
			},
		];
	});
}

const VALID_LANGS = new Set(["pt", "en", "es", "fr", "de", "it", "ja", "ko", "zh-CN"]);

async function gtxBatch(
	lines: string[],
	targetLang: string,
	needRom: boolean,
	signal: AbortSignal,
): Promise<{ translated: string[]; romanized: string[]; sourceLang?: string }> {
	const translated = new Array<string>(lines.length).fill("");
	const romanized = new Array<string>(lines.length).fill("");
	let sourceLang: string | undefined;

	// Pack lines into <= 2800-char chunks separated by newline so 1-2 HTTP calls cover an entire song.
	const chunks: { start: number; items: string[] }[] = [];
	let cur: string[] = [];
	let curLen = 0;
	let startIdx = 0;
	for (let i = 0; i < lines.length; i++) {
		const clean = lines[i].replace(/\r?\n/g, " ").trim();
		if (cur.length && curLen + clean.length + 1 > 2800) {
			chunks.push({ start: startIdx, items: cur });
			cur = [];
			curLen = 0;
			startIdx = i;
		}
		cur.push(clean || " ");
		curLen += clean.length + 1;
	}
	if (cur.length) chunks.push({ start: startIdx, items: cur });

	for (const chunk of chunks) {
		const params = new URLSearchParams({
			client: "gtx",
			sl: "auto",
			tl: targetLang,
			q: chunk.items.join("\n"),
		});
		params.append("dt", "t");
		if (needRom) params.append("dt", "rm");
		try {
			const res = await fetch(
				`https://translate.googleapis.com/translate_a/single?${params}`,
				{ signal },
			);
			if (!res.ok) continue;
			const data = (await res.json()) as unknown[];
			if (typeof data[2] === "string" && !sourceLang) sourceLang = data[2];
			const segments = Array.isArray(data[0]) ? (data[0] as unknown[][]) : [];
			const transJoined = segments
				.map((seg) => (typeof seg[0] === "string" ? seg[0] : ""))
				.join("");
			const romJoined = segments
				.map((seg) => (typeof seg[3] === "string" ? seg[3] : ""))
				.join("");
			const tRows = transJoined.split("\n");
			const rRows = romJoined ? romJoined.split("\n") : [];
			for (let j = 0; j < chunk.items.length; j++) {
				const idx = chunk.start + j;
				if (tRows[j]?.trim()) translated[idx] = tRows[j].trim();
				if (rRows[j]?.trim()) romanized[idx] = rRows[j].trim();
			}
		} catch {
			/* Optional enrichment; keep original synced lyrics intact. */
		}
	}
	return { translated, romanized, sourceLang };
}

async function enrichLyrics(
	lyrics: LyricsResult,
	opts: { lang: string; lang2: string; romanize: boolean },
	signal: AbortSignal,
): Promise<LyricsResult> {
	if (!lyrics.lines.length) return lyrics;
	const lines = lyrics.lines.map((line) => ({
		...line,
		backing: line.backing ?? (isBackingVocalLine(line.text) || undefined),
	}));

	const texts = lines.map((l) => l.text);
	const anyNonLatin = texts.some((t) => hasNonLatinScript(t));
	const wantServerRom = opts.romanize && texts.some((t) => needsServerRomanization(t));
	const wantLang1 = VALID_LANGS.has(opts.lang) ? opts.lang : "";
	const wantLang2 =
		VALID_LANGS.has(opts.lang2) && opts.lang2 !== wantLang1 ? opts.lang2 : "";

	let sourceLang: string | undefined;
	if (wantLang1 || wantServerRom) {
		const target = wantLang1 || "en";
		const primary = await gtxBatch(texts, target, wantServerRom, signal);
		sourceLang = primary.sourceLang;
		const sameAsPrimary =
			sourceLang &&
			wantLang1 &&
			sourceLang.toLowerCase().split("-")[0] === wantLang1.toLowerCase().split("-")[0];
		for (let i = 0; i < lines.length; i++) {
			if (wantLang1 && !sameAsPrimary && primary.translated[i]) {
				const t = primary.translated[i];
				if (t.toLowerCase() !== lines[i].text.trim().toLowerCase()) {
					lines[i].translation = t;
				}
			}
			if (opts.romanize && primary.romanized[i]) {
				lines[i].romanization = primary.romanized[i];
			}
		}
	}

	if (wantLang2) {
		const secondary = await gtxBatch(texts, wantLang2, false, signal);
		const src = sourceLang ?? secondary.sourceLang;
		const sameAsSecondary =
			src && src.toLowerCase().split("-")[0] === wantLang2.toLowerCase().split("-")[0];
		if (!sameAsSecondary) {
			for (let i = 0; i < lines.length; i++) {
				const t = secondary.translated[i];
				if (t && t.toLowerCase() !== lines[i].text.trim().toLowerCase()) {
					lines[i].secondaryTranslation = t;
				}
			}
		}
	}

	if (opts.romanize && anyNonLatin) {
		for (const line of lines) {
			if (!line.romanization && hasNonLatinScript(line.text)) {
				line.romanization = romanizeOffline(line.text);
			}
		}
	}

	return { ...lyrics, lines, sourceLang };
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
		[deezer, musixmatch, lrclib].map((provider) =>
			provider(q, signal).catch(() => null),
		),
	);
	let lyrics = bestLyrics(results);
	if (lyrics) {
		const lang = p.get("lang")?.trim() ?? "";
		const lang2 = p.get("lang2")?.trim() ?? "";
		const romanize = p.get("romanize") === "1";
		if (lang || lang2 || romanize) {
			const enrichSignal = AbortSignal.timeout(3500);
			lyrics = await enrichLyrics(lyrics, { lang, lang2, romanize }, enrichSignal);
		}
	}
	res.setHeader("Content-Type", "application/json");
	if (lyrics)
		res.setHeader("Cache-Control", "public, max-age=300, s-maxage=3600");
	res.writeHead(lyrics ? 200 : 404).end(JSON.stringify(lyrics));
}
