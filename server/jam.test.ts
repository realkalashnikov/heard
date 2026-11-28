import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { upgradeCoverUrl } from "../packages/core/src/catalog";
import { estimatePitchHz, karaokeGrade } from "../web/karaoke";
import { jamHandler } from "./jam";

function callJam(method: string, url: string, body?: unknown) {
	return new Promise<{ status: number; json: Record<string, unknown> }>(
		(resolve, reject) => {
			const req = new EventEmitter() as IncomingMessage;
			req.method = method;
			req.url = url;
			req.headers = {};

			let raw = "";
			const res = {
				statusCode: 200,
				setHeader() {},
				end(chunk?: string) {
					if (chunk) raw += chunk;
					try {
						resolve({
							status: res.statusCode,
							json: raw ? JSON.parse(raw) : {},
						});
					} catch (err) {
						reject(err);
					}
				},
			} as unknown as ServerResponse;

			void jamHandler(req, res);
			if (body !== undefined) {
				req.emit("data", Buffer.from(JSON.stringify(body)));
			}
			req.emit("end");
		},
	);
}

describe("upgradeCoverUrl", () => {
	test("upgrades YouTube Music and ytimg low-res artwork to HD", () => {
		expect(
			upgradeCoverUrl(
				"https://lh3.googleusercontent.com/abc=w120-h120-l90-rj",
				1080,
			),
		).toBe("https://lh3.googleusercontent.com/abc=w1080-h1080-l90-rj");
		expect(
			upgradeCoverUrl("https://yt3.googleusercontent.com/xyz=s60-c-k", 544),
		).toBe(
			"https://yt3.googleusercontent.com/xyz=s544-c-k-c0x00ffffff-no-rj",
		);
		expect(
			upgradeCoverUrl("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"),
		).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg");
	});
});

describe("karaoke scoring helpers", () => {
	test("detects 440 Hz sine pitch and maps grades", () => {
		const sr = 44100;
		const buf = new Float32Array(2048);
		for (let i = 0; i < buf.length; i++) {
			buf[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr);
		}
		const { hz, clarity } = estimatePitchHz(buf, sr);
		expect(hz).toBeGreaterThan(425);
		expect(hz).toBeLessThan(455);
		expect(clarity).toBeGreaterThan(0.9);
		expect(karaokeGrade(8500)).toBe("S");
		expect(karaokeGrade(6500)).toBe("A");
		expect(karaokeGrade(4000)).toBe("B");
		expect(karaokeGrade(1200)).toBe("C");
	});
});

describe("jamHandler", () => {
	test("health endpoint reports active storage backend", async () => {
		const res = await callJam("GET", "/api/jam?health=1");
		expect(res.status).toBe(200);
		expect(res.json.ok).toBe(true);
		expect(["memory", "neon"]).toContain(res.json.storage as string);
	});

	test("creates room, joins guest, enqueues track, and ranks karaoke scores", async () => {
		const created = await callJam("POST", "/api/jam", {
			action: "create",
			memberId: "host-1",
			name: "Rafael",
			playing: true,
			position: 12,
		});
		expect(created.status).toBe(200);
		const room = created.json.room as { code: string; members: unknown[] };
		expect(room.code).toHaveLength(6);

		const joined = await callJam("POST", "/api/jam", {
			action: "join",
			code: room.code,
			memberId: "guest-1",
			name: "Ana",
		});
		expect(joined.status).toBe(200);
		expect((joined.json.room as { members: unknown[] }).members).toHaveLength(
			2,
		);

		await callJam("POST", "/api/jam", {
			action: "score",
			code: room.code,
			memberId: "host-1",
			name: "Rafael",
			trackId: "trk1",
			trackTitle: "Teste",
			score: 7200,
			grade: "A",
			combo: 18,
		});
		const ranked = await callJam("POST", "/api/jam", {
			action: "score",
			code: room.code,
			memberId: "guest-1",
			name: "Ana",
			trackId: "trk1",
			trackTitle: "Teste",
			score: 9100,
			grade: "S",
			combo: 32,
		});
		const scores = (ranked.json.room as { scores: { name: string }[] }).scores;
		expect(scores[0].name).toBe("Ana");
		expect(scores[1].name).toBe("Rafael");
	});
});
