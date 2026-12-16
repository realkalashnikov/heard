const MAX_BYTES = 22 * 1024 * 1024;
// The web stream serves 1 MiB ranges. Also bound the number of tiny responses.
const MAX_PARTS = 32;

type RequestAudio = (url: string, options: RequestInit) => Promise<Response>;

/** A decoder can succeed on the first range alone. Only give it a complete recording. */
export async function analysisAudio(url: string, request: RequestAudio = fetch): Promise<ArrayBuffer | null> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 12_000);
	let offset = 0;
	let audio: Uint8Array<ArrayBuffer> | undefined;
	let etag: string | null = null;
	try {
		for (let part = 0; part < MAX_PARTS; part++) {
			const response = await request(url, {
				signal: controller.signal,
				headers: offset ? { Range: `bytes=${offset}-` } : undefined,
			});
			const { headers, body, status } = response;
			if (!body) return null;
			const length = headers.get("Content-Length");
			if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BYTES)) return null;
			const range = headers.get("Content-Range");
			let until: number | undefined;
			if (status === 206) {
				const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(range ?? "");
				if (!match) return null;
				const start = Number(match[1]);
				until = Number(match[2]) + 1;
				const size = Number(match[3]);
				if (start !== offset || until <= start || until > size || size > MAX_BYTES) return null;
				if (audio && (audio.length !== size || etag !== headers.get("ETag"))) return null;
				if (length !== null && Number(length) !== until - start) return null;
				audio ??= new Uint8Array(size);
				etag = headers.get("ETag");
			} else if (status === 200 && !offset && range === null) {
				until = length === null ? undefined : Number(length);
				audio = new Uint8Array(until ?? MAX_BYTES);
			} else return null;

			const reader = body.getReader();
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (offset + value.byteLength > (until ?? MAX_BYTES)) return null;
				audio.set(value, offset);
				offset += value.byteLength;
			}
			if (!offset || (until !== undefined && offset !== until)) return null;
			if (offset === audio.length) return audio.buffer;
			if (status === 200) return audio.buffer.slice(0, offset);
		}
		return null;
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
		controller.abort();
	}
}
