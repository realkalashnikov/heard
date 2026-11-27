import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { lastfmAction, lastfmCallback, signature } from "./lastfm";
import { heardSince, qualifies } from "../packages/lastfm/src/listen";

test("counts listened time, excluding pauses and seeks", () => {
	const start = { time: 0, position: 0, playing: true };
	expect(heardSince(start, { time: 500, position: 130, playing: true })).toBe(
		0,
	);
	expect(
		heardSince(
			{ ...start, playing: false },
			{ time: 119000, position: 119, playing: true },
		),
	).toBe(0);
	expect(heardSince(start, { time: 500, position: 0.5, playing: false })).toBe(
		0.5,
	);
	expect([
		qualifies(30, 30),
		qualifies(238, 118.9),
		qualifies(238, 119),
		qualifies(600, 240),
	]).toEqual([false, false, true, true]);
});
test("signs sorted UTF-8 parameters, excluding format", () => {
	expect(
		signature({ track: "É", artist: "B", format: "json" }, "fixture"),
	).toBe(createHash("md5").update("artistBtrackÉfixture").digest("hex"));
});
test("token grant, bounded session and batch submission form an authenticated flow", async () => {
	const calls: URLSearchParams[] = [];
	const upstream = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit) => {
			const params =
				init?.body instanceof URLSearchParams
					? init.body
					: new URL(String(input)).searchParams;
			calls.push(params);
			const answers: Record<string, unknown> = {
				"auth.getToken": { token: "one-time" },
				"auth.getSession": {
					session: { name: "listener", key: "private-key" },
				},
				"track.scrobble": {
					scrobbles: { "@attr": { accepted: 1, ignored: 0 } },
				},
			};
			return Response.json(answers[params.get("method") ?? ""]);
		},
		{ preconnect: fetch.preconnect },
	);
	const env = { key: "fixture", secret: "test-only" };
	const grant = await lastfmAction({ action: "connect" }, "", env, upstream);
	const auth = await lastfmAction(
		{ action: "confirm", ticket: grant.ticket },
		"",
		env,
		upstream,
	);
	expect(auth.session).not.toContain("private-key");
	const input = {
		action: "scrobble",
		rows: [{ track: "Song", artist: "Artist", timestamp: 1000000000 }],
	};
	expect(
		await lastfmAction(input, `Bearer ${auth.session}`, env, upstream),
	).toEqual({ accepted: 1, ignored: 0 });
	expect(calls.at(-1)?.get("track[0]")).toBe("Song");
	const webConfig = {
		...env,
		callback: "https://heard.example/api/lastfm",
		returnTo: "https://player.example/heard/",
	};
	const nonce = crypto.randomUUID();
	const web = await lastfmAction(
		{ action: "web-connect", nonce },
		"",
		webConfig,
		upstream,
	);
	const callback = new URL(new URL(web.url ?? "").searchParams.get("cb") ?? "");
	callback.searchParams.set("token", "one-time");
	const returned = new URL(lastfmCallback(callback, env.secret));
	expect(returned.origin + returned.pathname).toBe(webConfig.returnTo);
	const confirm = {
		action: "web-confirm",
		ticket: returned.hash.slice(8),
		nonce,
	};
	await expect(
		lastfmAction({ ...confirm, nonce: crypto.randomUUID() }, "", env, upstream),
	).rejects.toThrow("mesma aba");
	expect((await lastfmAction(confirm, "", env, upstream)).user).toBe(
		"listener",
	);
	await expect(
		lastfmAction(input, `Bearer ${grant.ticket}`, env, upstream),
	).rejects.toThrow("Autorização expirada");
});
