// Last.fm often returns a generic star placeholder even when catalogue art exists.
const cache = new Map<string, { url: string; expires: number }>();

const norm = (s: string) =>
	s
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim();

const clean = (s: string) =>
	s
		.replace(
			/\s*[([][^)\]]*\b(?:feat\.?|ft\.?|featuring|deluxe|remaster(?:ed)?|expanded|anniversary|bonus|edition|version|explicit|clean|single|ep)\b[^)\]]*[)\]]/gi,
			"",
		)
		.replace(/\s*-\s*(?:single|ep|remaster(?:ed)?\s*\d*)$/i, "")
		.trim();

export type CoverHit = {
	name?: string;
	title?: string;
	picture_big?: string;
	picture_medium?: string;
	cover_big?: string;
	cover_medium?: string;
	artist?: { name?: string };
	album?: { cover_big?: string; cover_medium?: string };
};

function sameName(a: string, b: string) {
	const na = norm(a);
	const nb = norm(b);
	if (!na || !nb) return false;
	return na === nb || norm(clean(a)) === norm(clean(b));
}

export function pickCover(
	hits: CoverHit[] | undefined,
	kind: "artist" | "album" | "track",
	artist: string,
	name: string,
) {
	if (!Array.isArray(hits)) return "";
	const hit = hits.find((h) =>
		kind === "artist"
			? sameName(h.name ?? "", artist)
			: sameName(h.title ?? "", name) &&
				sameName(h.artist?.name ?? "", artist),
	);
	const cover =
		hit?.picture_big ||
		hit?.cover_big ||
		hit?.album?.cover_big ||
		hit?.picture_medium ||
		hit?.cover_medium ||
		hit?.album?.cover_medium ||
		"";
	return cover.startsWith("https://") ? cover : "";
}

async function lookup(
	kind: "artist" | "album" | "track",
	artist: string,
	name: string,
) {
	const url = new URL(
		`https://api.deezer.com/search${kind === "track" ? "" : `/${kind}`}`,
	);
	const query =
		kind === "artist" ? artist : `${artist} ${clean(name) || name}`;
	url.search = new URLSearchParams({ q: query, limit: "10" }).toString();
	const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
	if (!response.ok) throw new Error("Deezer indisponível");
	const { data } = (await response.json()) as { data?: CoverHit[] };
	return pickCover(data, kind, artist, name);
}

export async function coverResponse(params: URLSearchParams) {
	const kind = params.get("art");
	const artist = params.get("artist")?.trim();
	const name = params.get("name")?.trim();
	const track = params.get("track")?.trim() || "";
	if (
		!artist ||
		!name ||
		artist.length > 300 ||
		name.length > 300 ||
		track.length > 300 ||
		(kind !== "artist" && kind !== "album" && kind !== "track")
	)
		return Response.json({ error: "Consulta inválida." }, { status: 400 });
	const key = JSON.stringify([kind, artist, name, track]);
	const saved = cache.get(key);
	if (saved && saved.expires > Date.now())
		return Response.json(
			{ url: saved.url },
			{ headers: { "Cache-Control": "public, max-age=3600" } },
		);
	try {
		let result = await lookup(kind, artist, name);
		if (!result && kind === "album" && track)
			result = await lookup("track", artist, track);
		if (cache.size >= 500) cache.delete(cache.keys().next().value ?? "");
		cache.set(key, {
			url: result,
			expires: Date.now() + (result ? 3_600_000 : 120_000),
		});
		return Response.json(
			{ url: result },
			{ headers: { "Cache-Control": "public, max-age=3600" } },
		);
	} catch {
		return Response.json({ url: "" }, { status: 503 });
	}
}
