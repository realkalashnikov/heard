import { Innertube, YTNodes } from 'youtubei.js';
import type { Entry, Kind } from '../packages/core/src/catalog';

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
    fetch: Object.assign((input: RequestInfo | URL, init?: RequestInit) => fetch(input, { ...init, signal: AbortSignal.timeout(12000) }), { preconnect: fetch.preconnect }),
  }).catch(error => { client = undefined; throw error; });
  return client;
}

type MusicRow = InstanceType<typeof YTNodes.MusicResponsiveListItem>;
function entry(row: MusicRow, kind: Kind, parent?: {title: string; artist: string}): Entry | undefined {
  const title = row.title ?? row.name;
  if (!row.id || !title || (kind === 'song' && !/^[\w-]{11}$/.test(row.id))) return;
  const artist =
    row.artists?.map(a => a.name).join(', ') ||
    row.authors?.map(a => a.name).join(', ') ||
    row.author?.name ||
    parent?.artist ||
    row.flex_columns?.[1]?.title?.toString() ||
    '';
  const cover = row.thumbnails?.filter(t => t.url.startsWith('https://')).sort((a,b) => b.width - a.width)[0]?.url;
  return { kind, id: row.id, title, artist, seconds: row.duration?.seconds || 0, cover,
    album: row.album?.name ?? parent?.title, albumId: row.album?.id,
    artistId: row.artists?.[0]?.channel_id ?? row.authors?.[0]?.channel_id, source: 'youtube' };
}

export async function musicQuery(kind: Kind, query: string, browse: boolean): Promise<Entry[]> {
  const yt = await getClient();
  let rows: MusicRow[] = [];
  let resultKind = kind;
  let parent: {title: string; artist: string} | undefined;
  if (kind === 'album' && !browse && !query) {
    const explore = await yt.music.getExplore();
    const items = explore.sections.flatMap(s => s.contents.filterType(YTNodes.MusicTwoRowItem));
    return items.filter(x => x.item_type === 'album' && x.id).slice(0, 12).map(x => ({
      id: x.id as string, kind: 'album', title: x.title.toString(), source: 'youtube', seconds: 0,
      artist: x.subtitle?.toString().split(' • ').at(-1) || '',
      cover: x.thumbnail?.[0]?.url,
    }));
  }
	if (!browse) {
		const page = await yt.music.search(query, { type: kind });
		rows = page.contents?.filterType(YTNodes.MusicShelf).flatMap(s => [...s.contents]) ?? [];
	} else if (kind === 'album' && query.startsWith('VL')) {
		const page = await yt.music.getPlaylist(query);
		rows = [...(page.items ?? [])].filter((row): row is MusicRow => row.is(YTNodes.MusicResponsiveListItem));
		parent = { title: page.header?.is(YTNodes.MusicDetailHeader, YTNodes.MusicResponsiveHeader) ? page.header.title?.toString() ?? '' : '', artist: '' };
		resultKind = 'song';
	} else if (kind === 'album') {
    const page = await yt.music.getAlbum(query);
    rows = [...(page.contents ?? [])];
    parent = { title: page.header?.title?.toString() ?? '', artist: page.header?.is(YTNodes.MusicResponsiveHeader) ? page.header.strapline_text_one?.toString() ?? '' : '' };
    resultKind = 'song';
  } else if (kind === 'artist') {
    const page = await yt.music.getArtist(query);
    rows = page.sections.flatMap(s => s.is(YTNodes.MusicShelf) ? [...s.contents] : []);
    resultKind = 'song';
  }
  const unique = new Map<string, Entry>();
  for (const row of rows) {
    const result = entry(row, resultKind, parent);
    if (result && !unique.has(result.id)) unique.set(result.id, result);
  }
  return [...unique.values()].slice(0, 100);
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
				return [{ kind: 'song', id: item.id, title: item.title.toString(), artist, seconds: 0, cover: item.thumbnail?.[0]?.url, source: 'youtube' }];
			}
			if (!['album', 'playlist', 'artist'].includes(item.item_type)) return [];
			return [{ kind: item.item_type === 'artist' ? 'artist' : 'album', id: item.id, title: item.title.toString(), artist, seconds: 0, cover: item.thumbnail?.[0]?.url, source: 'youtube', playlistId: item.item_type === 'playlist' ? item.id : undefined }];
		});
		const title = section.header?.title?.toString() || 'Para você';
		return entries.length ? [{ title, entries }] : [];
	});
}

const cache = new Map<string, { at: number; result: Promise<{ entries: Entry[]; sections?: { title: string; entries: Entry[] }[] }> }>();
export async function catalogResponse(url: URL): Promise<Response> {
	const kind = url.searchParams.get('kind') ?? 'song';
	const home = url.pathname.endsWith('/home');
	const browse = url.pathname.endsWith('/browse');
	const query = url.searchParams.get(browse ? 'id' : 'q')?.trim() ?? '';
	if (!home && ((kind !== 'song' && kind !== 'artist' && kind !== 'album') || (!query && kind !== 'album') || query.length > 180 ||
		(browse && (kind === 'song' || !/^[A-Za-z0-9_-]{3,100}$/.test(query))))) {
		return Response.json({ error: 'Consulta inválida.' }, { status: 400 });
	}
	const key = JSON.stringify([kind, browse, home, query]);
  let saved = cache.get(key);
  if (!saved || Date.now() - saved.at > 300000) {
    if (cache.size >= 160) { const first = cache.keys().next(); if (!first.done) cache.delete(first.value); }
		saved = {
			at: Date.now(),
			result: home
				? musicHome().then((sections) => ({ sections, entries: sections.flatMap((section) => section.entries) }))
				: musicQuery(kind as Kind, query, browse).then((entries) => ({ entries })),
		};
    cache.set(key, saved);
  }
	try { return Response.json(await saved.result, { headers: { 'Cache-Control': 'public, max-age=120' } }); }
  catch { if (cache.get(key) === saved) cache.delete(key); return Response.json({ error: 'YouTube Music indisponível. Tente novamente.' }, { status: 502 }); }
}
