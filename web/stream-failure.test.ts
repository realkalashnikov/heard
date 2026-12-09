import { expect, test } from "bun:test";
import { streamNeedsSession } from "./stream-failure";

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
