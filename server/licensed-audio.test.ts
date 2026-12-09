import { expect, test } from 'bun:test';
import { inspectAsset, parseEditions } from './licensed-audio';
import { isAtmosFile, spatialOutput } from '../web/atmos';

function box(type: string, ...parts: Uint8Array[]) {
	const body = Buffer.concat(parts), header = Buffer.alloc(8);
	header.writeUInt32BE(8 + body.length);
	header.write(type, 4);
	return Buffer.concat([header, body]);
}

function example(joc: boolean, type = 'ec-3') {
	const dec3 = box('dec3', Buffer.from([0, 0, 32, 0, 0, joc ? 1 : 0, 16]));
	const stsd = box('stsd', Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), box(type, Buffer.alloc(28), dec3));
	const media = box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from('soun')), box('minf', box('stbl', stsd)));
	return new Blob([new Uint8Array(box('mdat', Buffer.alloc(2048))), new Uint8Array(box('moov', box('trak', media)))]);
}

test('JOC belongs to the audio sample description, not an album badge, file extension or ordinary EC-3', async () => {
	expect(await isAtmosFile(example(true))).toBe(true);
	expect(await isAtmosFile(example(false))).toBe(false);
	expect(await isAtmosFile(example(true, 'mp4a'))).toBe(false);
	expect(await isAtmosFile(example(true).slice(0, -2))).toBe(false);
	expect(await isAtmosFile(new Blob(['Dolby Atmos ec-3 dec3']))).toBe(false);
});

test('publisher editions are keyed by exact recording; JOC verification requests metadata ranges only', async () => {
	const url = 'https://media.example/fixture.m4a', id = 'aa000000001';
	expect(parseEditions(JSON.stringify({ [id]: { stereo: url, atmos: 'file:///example.m4a' }, wrong: { stereo: url } })))
		.toEqual(new Map([[id, { stereo: url, atmos: undefined }]]));
	const file = example(true);
	const request: typeof fetch = Object.assign(async (_input: RequestInfo | URL, init?: RequestInit) => {
		const headers = new Headers({ 'Content-Type': 'audio/mp4', 'Content-Length': String(file.size), ETag: '"fixture"' });
		if (init?.method === 'HEAD') return new Response(null, { headers });
		const ranges = new Headers(init?.headers);
		expect(ranges.get('If-Match')).toBe('"fixture"');
		const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(ranges.get('Range') || '') || [];
		expect(Number(end) - Number(start)).toBeLessThan(256);
		headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
		headers.set('Content-Length', String(Number(end) - Number(start) + 1));
		return new Response(file.slice(Number(start), Number(end) + 1), { status: 206, headers });
	}, { preconnect: fetch.preconnect });
	expect((await inspectAsset(url, true, AbortSignal.timeout(1000), request)).joc).toBe(true);
});

test('a decoder accepting EC-3 without checking spatialRendering cannot certify the output', async () => {
	for (const [recognizes, supports, expected] of [[false, true, 'unknown'], [true, false, 'unsupported'], [true, true, 'supported']] as const) {
		const result = await spatialOutput({ async decodingInfo(config) {
			if (recognizes) expect(Reflect.get(config.audio || {}, 'spatialRendering')).toBe(true);
			return { supported: supports, smooth: true, powerEfficient: false, keySystemAccess: null };
		} });
		expect(result).toBe(expected);
	}
});
