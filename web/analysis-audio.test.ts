import { expect, test } from "bun:test";
import { analysisAudio } from "./analysis-audio";

function part(range: string, data: string, etag = '"v1"') {
	return new Response(data, { status: 206, headers: { "Content-Range": range, ETag: etag } });
}

test("analysis reads through the last byte of a recording served in 1 MiB ranges", async () => {
	const source = new Uint8Array(2_293_244).map((_, i) => i % 251);
	const starts: number[] = [];
	const result = await analysisAudio("/stream", async (_, options) => {
		const range = new Headers(options.headers).get("Range");
		const start = range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0;
		starts.push(start);
		const end = Math.min(start + 1_048_576, source.length);
		return new Response(source.slice(start, end), {
			status: 206,
			headers: { "Content-Range": `bytes ${start}-${end - 1}/${source.length}`, "Content-Length": String(end - start) },
		});
	});
	expect(starts).toEqual([0, 1_048_576, 2_097_152]);
	expect(result).toEqual(source.buffer);
});

test("analysis rejects gaps, duplicates, switched assets and incomplete or excessive bodies", async () => {
	for (const last of [
		part("bytes 0-1/4", "ab"), part("bytes 3-3/4", "d"), part("bytes 2-4/4", "cde"),
		part("bytes 2-3/*", "cd"), part("bytes 2-3/5", "cd"), part("bytes 2-3/4", "cd", '"v2"'),
		part("bytes 2-3/4", "c"), part("bytes 2-3/4", "cde"), new Response("abcd"),
		new Response("cd", { status: 206 }), new Response(null, { status: 503 }),
	]) {
		let requests = 0;
		const result = await analysisAudio("/stream", async () => ++requests === 1 ? part("bytes 0-1/4", "ab") : last);
		expect(result).toBeNull();
		expect(requests).toBe(2);
	}
	for (const first of [
		part("bytes 1-2/3", "bc"), part("bytes 0-1/23068673", "ab"),
		new Response("ab", { headers: { "Content-Length": "3" } }),
		new Response("abc", { headers: { "Content-Length": "2" } }),
		new Response("a", { headers: { "Content-Range": "bytes 0-0/16" } }),
	]) expect(await analysisAudio("/stream", async () => first)).toBeNull();
});

test("whole 200 and single 206 responses deliver the same audio without another request", async () => {
	for (const response of [new Response("abcd"), new Response("abcd", { headers: { "Content-Length": "4" } }), part("bytes 0-3/4", "abcd")]) {
		const result = await analysisAudio("/stream", async () => response);
		expect(result).toEqual(new TextEncoder().encode("abcd").buffer);
	}
});
