import { isAtmosContainer } from '../packages/core/src/atmos.js';
import type { Entry } from '../packages/core/src/catalog.js';

type Editions = { stereo: string; atmos?: string };

function mediaUrl(value: unknown): string | undefined {
	if (typeof value !== 'string') return;
	try {
		const url = new URL(value);
		if (url.protocol === 'https:' && !url.username && !url.password && !url.hash) return url.href;
	} catch { /* Only URLs supplied by the operator are accepted. */ }
}

export function parseEditions(config: string): Map<string, Editions> {
	const recordings = new Map<string, Editions>();
	let rows: unknown;
	try { rows = JSON.parse(config); } catch { return recordings; }
	if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return recordings;
	for (const [id, row] of Object.entries(rows)) {
		if (!/^[\w-]{11}$/.test(id) || !row || typeof row !== 'object') continue;
		const stereo = mediaUrl(row.stereo);
		if (stereo) recordings.set(id, { stereo, atmos: mediaUrl(row.atmos) });
	}
	return recordings;
}

let previous: string | undefined;
let editions = new Map<string, Editions>();
export function licensedEditions(id: string) {
	const config = process.env.HEARD_LICENSED_AUDIO;
	if (config !== previous) {
		editions = parseEditions(config || '{}');
		previous = config;
	}
	return editions.get(id);
}

export function withEditions(entry: Entry): Entry {
	const sources = entry.kind === 'song' && licensedEditions(entry.id);
	return sources ? { ...entry, licensedAudio: sources.atmos ? 'stereo+atmos' : 'stereo' } : entry;
}

export type LicensedAsset = { url: string; mime: string; contentLength: number; etag?: string; joc: boolean };
const verified = new Map<string, { expires: number; asset: LicensedAsset }>();

/** Validate the origin's real media metadata, not its file name or an album-level badge. */
export async function inspectAsset(url: string, spatial: boolean, signal: AbortSignal, request = fetch): Promise<LicensedAsset> {
	const cacheKey = `${spatial}:${url}`;
	const cached = verified.get(cacheKey);
	if (cached && cached.expires > Date.now()) return cached.asset;
	const options = { signal, redirect: 'error', credentials: 'omit' } as const;
	const head = await request(url, { ...options, method: 'HEAD' });
	const mime = head.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';
	const contentLength = Number(head.headers.get('content-length'));
	if (!head.ok || !mime.startsWith('audio/') || !Number.isSafeInteger(contentLength) || contentLength <= 0) {
		throw new Error('A origem licenciada não informou um arquivo de áudio completo.');
	}
	const tag = head.headers.get('etag');
	const etag = tag?.startsWith('"') ? tag : undefined;
	if (spatial) {
		const joc = mime === 'audio/mp4' && await isAtmosContainer(contentLength, async (start, end) => {
			const headers: Record<string, string> = { Range: `bytes=${start}-${end - 1}` };
			if (etag) headers['If-Match'] = etag;
			const part = await request(url, { ...options, headers });
			if (part.status !== 206 || part.headers.get('content-range') !== `bytes ${start}-${end - 1}/${contentLength}` ||
				Number(part.headers.get('content-length')) !== end - start) {
				await part.body?.cancel();
				throw new Error('A origem licenciada não atende intervalos de bytes.');
			}
			const bytes = await part.arrayBuffer();
			if (bytes.byteLength !== end - start) throw new Error('Metadados incompletos.');
			return bytes;
		});
		if (!joc) throw new Error('A edição espacial não contém uma faixa E-AC-3 JOC identificável.');
	}
	const asset = { url, mime, contentLength, etag, joc: spatial };
	if (verified.size >= 100) verified.clear();
	verified.set(cacheKey, { asset, expires: Date.now() + 60_000 });
	return asset;
}
