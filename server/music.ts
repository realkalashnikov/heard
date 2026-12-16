import { Innertube, YTNodes } from 'youtubei.js';
import { coverResponse } from './cover.js';
import { withEditions } from './licensed-audio.js';
import { fetchForYouTube } from './youtube-fetch.js';
import { upgradeCoverUrl, type Entry, type Kind } from '../packages/core/src/catalog.js';

let client: Promise<Innertube> | undefined;
function getClient() {
  const visitorData = process.env.YOUTUBE_VISITOR_DATA?.trim() || undefined;
  const cookie = process.env.YOUTUBE_COOKIE?.trim() || undefined;
  const poToken = process.env.YOUTUBE_PO_TOKEN?.trim() || undefined;
  client ??= Innertube.create({
    lang: 'pt',
    location: 'BR',
    retrieve_player: false,
    generate_session_locally: true,
    visitor_data: visitorData,
    cookie,
    po_token: poToken,
    fetch: fetchForYouTube,
  }).catch(error => { client = undefined; throw error; });
  return client;
}

type MusicRow = InstanceType<typeof YTNodes.MusicResponsiveListItem>;
function songCredits(people: MusicRow['artists']) {
  if (!people?.length) return;
  const artists = people.filter(person => person.name?.trim()).map(person => ({ name: person.name.trim(), id: person.channel_id }));
  return artists.length ? { artists, artistId: artists[0].id, artist: artists.map(a => a.name).join(', ') } : undefined;
}

function entry(row: MusicRow, kind: Kind, parent?: {title: string; artist: string; albumId?: string}): Entry | undefined {
  const title = row.title ?? row.name;
  if (!row.id || !title || (kind === 'song' && !/^[\w-]{11}$/.test(row.id))) return;
  const credits = songCredits(row.artists) ?? songCredits(row.authors) ?? songCredits(row.author ? [row.author] : undefined);
  const artist = credits?.artist ||
    parent?.artist ||
    row.flex_columns?.[1]?.title?.toString() ||
    '';
  const rawCover = row.thumbnails?.filter(t => t.url.startsWith('https://')).sort((a,b) => b.width - a.width)[0]?.url;
  const cover = upgradeCoverUrl(rawCover, 544);
  return { kind, id: row.id, title, artist, ...credits, seconds: row.duration?.seconds || 0, cover,
    album: row.album?.name ?? (parent?.albumId ? parent.title : undefined), albumId: row.album?.id ?? parent?.albumId, source: 'youtube' };
}

type Catalog = { entries: Entry[]; collection?: Entry; sections?: { title: string; entries: Entry[] }[] };

function collectionEntry(id: string, kind: "album" | "artist", title?: string, artist = "", cover?: string): Entry | undefined {
	return title ? { id, kind, title, artist, cover: upgradeCoverUrl(cover, 544), seconds: 0, source: "youtube",
		playlistId: kind === "album" && id.startsWith("VL") ? id : undefined } : undefined;
}

export async function musicQuery(kind: Kind, query: string, browse: boolean): Promise<Catalog> {
  const yt = await getClient();
  let rows: MusicRow[] = [];
  let resultKind = kind;
  let parent: {title: string; artist: string; albumId?: string} | undefined;
  let collection: Entry | undefined;
  if (kind === 'album' && !browse && !query) {
    const explore = await yt.music.getExplore();
    const items = explore.sections.flatMap(s => s.contents.filterType(YTNodes.MusicTwoRowItem));
    const entries = items.filter(x => x.item_type === 'album' && x.id).slice(0, 12).map((x): Entry => ({
      id: x.id as string, kind: 'album', title: x.title.toString(), source: 'youtube', seconds: 0,
      artist: x.subtitle?.toString().split(' • ').at(-1) || '',
      cover: upgradeCoverUrl(x.thumbnail?.at(-1)?.url ?? x.thumbnail?.[0]?.url, 544),
    }));
    return { entries };
  }
	if (!browse) {
		const page = await yt.music.search(query, { type: kind });
		rows = page.contents?.filterType(YTNodes.MusicShelf).flatMap(s => [...s.contents]) ?? [];
	} else if (kind === 'album' && query.startsWith('VL')) {
		const page = await yt.music.getPlaylist(query);
		rows = [...(page.items ?? [])].filter((row): row is MusicRow => row.is(YTNodes.MusicResponsiveListItem));
		const header = page.header;
		if (header?.is(YTNodes.MusicDetailHeader, YTNodes.MusicResponsiveHeader)) {
			const cover = header.is(YTNodes.MusicDetailHeader) ? header.thumbnails.at(-1) : header.thumbnail?.contents.at(-1);
			parent = { title: header.title?.toString() ?? '', artist: '' };
			collection = collectionEntry(query, kind, parent.title, '', cover?.url);
		}
		resultKind = 'song';
	} else if (kind === 'album') {
    const page = await yt.music.getAlbum(query);
    rows = [...(page.contents ?? [])];
		const header = page.header;
		if (header) {
			const cover = header.is(YTNodes.MusicDetailHeader) ? header.thumbnails.at(-1) : header.thumbnail?.contents.at(-1);
      parent = { title: header.title?.toString() ?? '', albumId: query, artist: header.is(YTNodes.MusicDetailHeader) ? header.author?.name ?? '' : header.strapline_text_one?.toString() ?? '' };
			collection = collectionEntry(query, kind, parent.title, parent.artist, cover?.url);
		}
    resultKind = 'song';
  } else if (kind === 'artist') {
    const page = await yt.music.getArtist(query);
    rows = page.sections.flatMap(s => s.is(YTNodes.MusicShelf) ? [...s.contents] : []);
		const header = page.header;
		const cover = header?.is(YTNodes.MusicImmersiveHeader) ? header.thumbnail?.contents.at(-1)
			: header?.is(YTNodes.MusicVisualHeader) ? header.foreground_thumbnail.at(-1) : undefined;
		collection = collectionEntry(query, kind, header?.title?.toString(), '', cover?.url);
    resultKind = 'song';
  }
  const unique = new Map<string, Entry>();
  for (const row of rows) {
    const result = entry(row, resultKind, parent);
    if (result && !unique.has(result.id)) unique.set(result.id, result);
  }
  return { entries: [...unique.values()].slice(0, 100), collection };
}

export async function musicHome(): Promise<{ title: string; entries: Entry[] }[]> {
	const yt = await getClient();
	const home = await yt.music.getHomeFeed();
	return (home.sections ?? []).flatMap((section) => {
		if (!section.is(YTNodes.MusicCarouselShelf)) return [];
		const entries = section.contents.flatMap((item): Entry[] => {
			if (item.is(YTNodes.MusicResponsiveListItem)) {
				const song = entry(item, 'song');
				return song ? [song] : [];
			}
			if (!item.is(YTNodes.MusicTwoRowItem) || !item.id) return [];
			const artist = item.artists?.map((value) => value.name).join(', ') || item.author?.name || item.subtitle?.toString() || '';
			if (item.item_type === 'song' && /^[\w-]{11}$/.test(item.id)) {
				return [{ kind: 'song', id: item.id, title: item.title.toString(), artist, ...songCredits(item.artists ?? (item.author ? [item.author] : undefined)), seconds: 0, cover: upgradeCoverUrl(item.thumbnail?.at(-1)?.url ?? item.thumbnail?.[0]?.url, 544), source: 'youtube' }];
			}
			if (!['album', 'playlist', 'artist'].includes(item.item_type)) return [];
			return [{ kind: item.item_type === 'artist' ? 'artist' : 'album', id: item.id, title: item.title.toString(), artist, seconds: 0, cover: upgradeCoverUrl(item.thumbnail?.at(-1)?.url ?? item.thumbnail?.[0]?.url, 544), source: 'youtube', playlistId: item.item_type === 'playlist' ? item.id : undefined }];
		});
		const title = section.header?.title?.toString() || 'Para você';
		return entries.length ? [{ title, entries }] : [];
	});
}

const cache = new Map<string, { at: number; result: Promise<Catalog> }>();
const ALLOWED_IMG_HOST =
	/^(?:(?:lh\d|yt\d)\.googleusercontent\.com|i\.ytimg\.com|(?:e-cdns-images|cdn-images)\.dzcdn\.net|lastfm\.freetls\.fastly\.net)$/i;

async function imageProxyResponse(rawUrl: string): Promise<Response> {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return new Response("Invalid URL", { status: 400 });
	}
	if (parsed.protocol !== "https:" || !ALLOWED_IMG_HOST.test(parsed.hostname)) {
		return new Response("Host not allowed", { status: 403 });
	}
	try {
		const upstream = await fetch(parsed.toString(), {
			signal: AbortSignal.timeout(6000),
		});
		if (!upstream.ok) return new Response("Upstream error", { status: 502 });
		const type = upstream.headers.get("content-type") || "image/jpeg";
		if (!type.startsWith("image/")) {
			return new Response("Not an image", { status: 415 });
		}
		const buf = await upstream.arrayBuffer();
		if (buf.byteLength > 4 * 1024 * 1024) {
			return new Response("Image too large", { status: 413 });
		}
		return new Response(buf, {
			headers: {
				"Content-Type": type,
				"Cache-Control": "public, max-age=86400",
				"Access-Control-Allow-Origin": "*",
			},
		});
	} catch {
		return new Response("Fetch failed", { status: 502 });
	}
}

export async function catalogResponse(url: URL): Promise<Response> {
	const proxyImg = url.searchParams.get('img');
	if (proxyImg) return imageProxyResponse(proxyImg);
	if (url.searchParams.has('art')) return coverResponse(url.searchParams);
	const kind = url.searchParams.get('kind') ?? 'song';
	const home = url.pathname.endsWith('/home');
	const seed = url.searchParams.get('next');
	const browse = url.pathname.endsWith('/browse');
	const query = seed ?? url.searchParams.get(browse ? 'id' : 'q')?.trim() ?? '';
	if (seed !== null && !/^[\w-]{11}$/.test(seed)) return Response.json({error:'Faixa inválida.'},{status:400});
	if (!home && ((kind !== 'song' && kind !== 'artist' && kind !== 'album') || (!query && kind !== 'album') || query.length > 180 ||
		(browse && (kind === 'song' || !/^[A-Za-z0-9_-]{3,100}$/.test(query))))) {
		return Response.json({ error: 'Consulta inválida.' }, { status: 400 });
	}
	const key = JSON.stringify([kind, browse, home, query, seed]);
  let saved = cache.get(key);
  if (!saved || Date.now() - saved.at > 300000) {
    if (cache.size >= 160) { const first = cache.keys().next(); if (!first.done) cache.delete(first.value); }
		saved = {
			at: Date.now(),
			result: seed ? recommendations(seed).then(entries=>({entries})) : home
				? musicHome().then((sections) => ({ sections, entries: sections.flatMap((section) => section.entries) }))
				: musicQuery(kind as Kind, query, browse),
		};
    cache.set(key, saved);
  }
	try {
		const data = await saved.result;
		return Response.json({ ...data, entries: data.entries.map(withEditions),
			sections: data.sections?.map(s => ({ ...s, entries: s.entries.map(withEditions) })) },
		{ headers: { 'Cache-Control': 'public, max-age=120' } });
	}
  catch { if (cache.get(key) === saved) cache.delete(key); return Response.json({ error: 'YouTube Music indisponível. Tente novamente.' }, { status: 502 }); }
}

function normalizeSongKey(title: string, artist: string) {
	const clean = (value: string) =>
		value
			.toLowerCase()
			.replace(/\s*[([][^)\]]*(?:official|audio|video|lyric|remaster|hd|4k|ao vivo|live|feat\.|ft\.)[^)\]]*[)\]]/gi, "")
			.replace(/[^\p{L}\p{N}]+/gu, " ")
			.trim();
	return `${clean(title)}::${clean(artist.split(/[,&•]/)[0] || "")}`;
}

function diversifyArtists(entries: Entry[]): Entry[] {
	const pool = [...entries];
	const result: Entry[] = [];
	let lastArtist = "";
	let streak = 0;
	while (pool.length > 0) {
		const pickIdx =
			streak >= 1
				? pool.findIndex(
						(item) =>
							(item.artist || "").toLowerCase().split(/[,&]/)[0].trim() !==
							lastArtist,
					)
				: 0;
		const idx = pickIdx >= 0 ? pickIdx : 0;
		const [chosen] = pool.splice(idx, 1);
		const primary = (chosen.artist || "").toLowerCase().split(/[,&]/)[0].trim();
		streak = primary && primary === lastArtist ? streak + 1 : 1;
		lastArtist = primary;
		result.push(chosen);
	}
	return result;
}

async function recommendations(seed: string): Promise<Entry[]> {
	const yt = await getClient();
	const seenIds = new Set([seed]);
	const seenSongs = new Set<string>();
	const collected: Entry[] = [];

	const pushEntry = (entry: Entry) => {
		if (!/^[\w-]{11}$/.test(entry.id) || seenIds.has(entry.id)) return;
		const songKey = normalizeSongKey(entry.title, entry.artist);
		if (songKey.length > 3 && seenSongs.has(songKey)) return;
		seenIds.add(entry.id);
		if (songKey.length > 3) seenSongs.add(songKey);
		collected.push(entry);
	};

	let seedArtist = "";
	try {
		const panel = await yt.music.getUpNext(seed);
		for (const row of panel.contents.filterType(YTNodes.PlaylistPanelVideo)) {
			const artist = row.artists?.map((a) => a.name).join(", ") || row.author;
			if (row.video_id === seed) {
				seedArtist = artist;
				const key = normalizeSongKey(row.title.toString(), artist);
				if (key.length > 3) seenSongs.add(key);
				continue;
			}
			pushEntry({
				id: row.video_id,
				kind: "song",
				source: "youtube",
				title: row.title.toString(),
				artist,
				...songCredits(row.artists),
				album: row.album?.name,
				albumId: row.album?.id,
				cover: upgradeCoverUrl(row.thumbnail.at(-1)?.url, 544),
				seconds: row.duration?.seconds || 0,
			});
		}
	} catch {
		/* Fall through to secondary recommendation source. */
	}

	if (collected.length < 10) {
		try {
			const related = await yt.music.getRelated(seed);
			const sections =
				related && "contents" in related && Array.isArray(related.contents)
					? related.contents
					: [];
			for (const shelf of sections) {
				if (!shelf || typeof shelf !== "object" || !("contents" in shelf)) continue;
				const items = (shelf as { contents?: unknown[] }).contents ?? [];
				for (const item of items) {
					if (item && typeof item === "object" && "is" in item && typeof item.is === "function") {
						if (item.is(YTNodes.MusicResponsiveListItem)) {
							const mapped = entry(item as MusicRow, "song");
							if (mapped) pushEntry(mapped);
						} else if (item.is(YTNodes.MusicTwoRowItem)) {
							const row = item as InstanceType<typeof YTNodes.MusicTwoRowItem>;
							if (row.item_type === "song" && row.id && /^[\w-]{11}$/.test(row.id)) {
								pushEntry({
									kind: "song",
									id: row.id,
									title: row.title.toString(),
									artist: row.author?.name || row.subtitle?.toString() || "",
									...songCredits(row.artists ?? (row.author ? [row.author] : undefined)),
									seconds: 0,
									cover: upgradeCoverUrl(
										row.thumbnail?.at(-1)?.url ?? row.thumbnail?.[0]?.url,
										544,
									),
									source: "youtube",
								});
							}
						}
					}
				}
			}
		} catch {
			/* Related tab is optional for some tracks. */
		}
	}

	if (collected.length < 8 && seedArtist) {
		try {
			const { entries: fallback } = await musicQuery("song", seedArtist.split(/[,&]/)[0].trim(), false);
			for (const entry of fallback) {
				if (entry.kind === "song") pushEntry(entry);
			}
		} catch {
			/* Ignore fallback errors. */
		}
	}

	return diversifyArtists(collected).slice(0, 18);
}
