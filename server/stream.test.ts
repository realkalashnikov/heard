import { expect, test } from "bun:test";
import { parseByteRange, pickAudioFormat, readCatalogRange } from "./stream";

test('não entrega corpo truncado nem bytes de outro intervalo ao player', async () => {
	const range = (body: string, start: number) => new Response(body, {status: 206, headers: {'Content-Range': `bytes ${start}-${start+2}/9`}});
	const responses = [range('d',3),range('abc',0),new Response('ef', {status:206,headers:{'Content-Range':'bytes 4-5/9','Content-Length':'2'}})];
	const parts: string[] = [];
	const result = await readCatalogRange(async part => { parts.push(part); return responses.shift() ?? Response.error(); }, 'bytes=3-5', 9, new AbortController().signal);
	expect(parts).toEqual(['bytes=3-5','bytes=4-5','bytes=4-5']);
	expect(result.headers.get('content-length')).toBe('3');
	expect(result.headers.get('content-range')).toBe('bytes 3-5/9');
	expect(await result.text()).toBe('def');
	const denied = new Response(null, {status:429});
	expect(await readCatalogRange(async () => denied, 'bytes=3-5', 9, new AbortController().signal)).toBe(denied);
});

test('reduz o bloco após falha sem progresso e recompõe os bytes em ordem', async () => {
	const parts: string[] = [];
	const result = await readCatalogRange(async part => {
		parts.push(part);
		if (parts.length === 1) throw new Error('reset');
		return new Response(new Uint8Array(65536).fill(parts.length), {status:206,headers:{'Content-Range':`${part.replace('=', ' ')}/131072`}});
	}, 'bytes=0-131071', 131072, new AbortController().signal);
	expect(parts).toEqual(['bytes=0-131071','bytes=0-65535','bytes=65536-131071']);
	const data = new Uint8Array(await result.arrayBuffer());
	expect([data[65535],data[65536]]).toEqual([2,3]);
});

test("parseByteRange clamps open and large ranges to max chunk", () => {
	expect(parseByteRange(undefined, 3_000_000)).toEqual({ kind: "full" });
	expect(parseByteRange("bytes=0-", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 0,
		end: 1_048_575,
	});
	expect(parseByteRange("bytes=2000000-4500000", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 2_000_000,
		end: 3_048_575,
	});
	expect(parseByteRange("bytes=0-1", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 0,
		end: 1,
	});
	expect(parseByteRange("bytes=-500", 5_000_000, 1_048_576)).toEqual({
		kind: "partial",
		start: 4_999_500,
		end: 4_999_999,
	});
	expect(parseByteRange("bytes=6000000-", 5_000_000)).toEqual({
		kind: "invalid",
		total: 5_000_000,
	});
	expect(parseByteRange("items=0-10", 5_000_000)).toEqual({
		kind: "invalid",
		total: 5_000_000,
	});
});

test("pickAudioFormat chooses opus or aac and skips dubbed/video formats", () => {
	const formats = [
		{
			itag: 18,
			url: "https://example.invalid/video",
			mime_type: "video/mp4",
			bitrate: 500_000,
			has_audio: true,
			has_video: true,
		},
		{
			itag: 140,
			url: "https://example.invalid/aac",
			mime_type: 'audio/mp4; codecs="mp4a.40.2"',
			bitrate: 131_000,
			has_audio: true,
			has_video: false,
		},
		{
			itag: 251,
			url: "https://example.invalid/dubbed",
			mime_type: 'audio/webm; codecs="opus"',
			bitrate: 165_000,
			has_audio: true,
			has_video: false,
			is_dubbed: true,
		},
		{
			itag: 251,
			url: "https://example.invalid/opus",
			mime_type: 'audio/webm; codecs="opus"',
			bitrate: 160_000,
			has_audio: true,
			has_video: false,
		},
	];
	expect(pickAudioFormat(formats, "opus")?.url).toBe("https://example.invalid/opus");
	expect(pickAudioFormat(formats, "aac")?.url).toBe("https://example.invalid/aac");
	expect(pickAudioFormat([{ ...formats[0] }], "opus")).toBeUndefined();
});
