import { expect, test } from "bun:test";
import { directStreamFailure, streamNeedsSession, streamSessionFailure, windowsDownloadForStreamError } from "./stream-failure";

test("only a confirmed server session challenge identifies the reason for the audio error", async () => {
	const signal = new AbortController().signal;
	const url = "https://heard.test/api/stream?id=c-sSVY8axz8&codec=aac";
	for (const [status, reason, expected] of [
		[503, "upstream-session-required", true],
		[503, "", false],
		[502, "upstream-session-required", false],
		[200, "", false],
	] as const) {
		const result = await streamNeedsSession(url, signal, async (src, options) => {
			expect(src).toBe(url);
			expect(options).toMatchObject({ method: "HEAD", credentials: "omit", signal });
			return new Response(null, { status, headers: { "X-Heard-Stream-Error": reason } });
		});
		expect(result).toBe(expected);
	}
	expect(await streamNeedsSession(url, signal, () => Promise.reject(new TypeError("offline")))).toBe(false);
});

test("the download offered for a confirmed session error is the tested Windows x64 package", () => {
	const agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
	const download = windowsDownloadForStreamError(streamSessionFailure, agent);
	expect(download).toBe("https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.2/Heard_0.1.0-beta.2_x64-setup.exe");
	expect(windowsDownloadForStreamError(streamSessionFailure, "Windows NT 10.0; WOW64")).toBe(download);
	expect(windowsDownloadForStreamError(directStreamFailure, agent)).toBeNull();
	for (const other of ["Windows NT 10.0; Win32", "Linux x86_64", "Macintosh; Intel Mac OS X", "Linux; Android 15"]) {
		expect(windowsDownloadForStreamError(streamSessionFailure, other)).toBeNull();
	}
});
