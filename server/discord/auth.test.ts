import { afterEach, beforeEach, expect, test } from "bun:test";
import { authorizationReturn, discordToken, exchange, hash, production, randomKey, readGrant, returnPage, scopes, seal, startAuthorization, unseal } from "./auth";
import { activityLine } from "./runtime";

const pages = "https://realkalashnikov.github.io";
const prior = process.env.DISCORD_SESSION_KEY;
beforeEach(() => { process.env.DISCORD_SESSION_KEY = randomKey(); });
afterEach(() => {
	if (prior === undefined) delete process.env.DISCORD_SESSION_KEY;
	else process.env.DISCORD_SESSION_KEY = prior;
});

test('Conta e presença retornam à porta fixa, sem liberar outras portas locais', () => {
	const origin = 'http://127.0.0.1:4191';
	for (const flow of ['account', 'presence'] as const) {
		const { state } = startAuthorization(origin, hash(randomKey()), flow);
		expect(readGrant(state).origin).toBe(origin);
		expect(() => startAuthorization('http://127.0.0.1:5329', hash(randomKey()), flow)).toThrow();
	}
	expect(returnPage(origin)).toBe(`${origin}/integracoes/discord`);
});

test("Pages and Vercel share a callback but cannot finish each other's PKCE grant", async () => {
	const verifier = randomKey();
	const { url, state } = startAuthorization(pages, hash(verifier));
	const query = new URL(url).searchParams;
	expect(query.get("code_challenge_method")).toBe("S256");
	expect(query.get("code_challenge")).toBe(hash(verifier));
	expect(query.get("scope")).toBe(scopes);
	expect(returnPage(readGrant(state).origin)).toBe(`${pages}/heard/?tela=integracoes/discord`);
	const tokenEndpoint = Object.assign(async (_url: unknown, init?: RequestInit) => {
		const body = init?.body as URLSearchParams;
		expect(body.get("code_verifier")).toBe(verifier);
		expect(body.get("redirect_uri")).toBe(query.get("redirect_uri"));
		return Response.json({ token_type: "Bearer", access_token: "test-access", refresh_token: "test-refresh", scope: scopes, expires_in: 3600 });
	}, { preconnect: fetch.preconnect });
	expect(() => exchange(production, state, verifier, "test-code", tokenEndpoint)).toThrow();
	expect(() => exchange(pages, state, randomKey(), "test-code", tokenEndpoint)).toThrow();
	const tokens = await exchange(pages, state, verifier, "test-code", tokenEndpoint);
	expect(tokens.refresh).toBe("test-refresh");
	const id = hash(randomKey());
	const stored = seal(tokens, id);
	expect(unseal(stored, id)).toEqual(tokens);
	expect(() => unseal(stored, hash(randomKey()))).toThrow();
});

test("renewal accepts a rotated refresh token without requesting new consent", async () => {
	const previous = { access: "old-access", refresh: "old-refresh", expires: 0 };
	const endpoint = Object.assign(async () => Response.json({ token_type: "Bearer", access_token: "new-access", refresh_token: "rotated", expires_in: 3600 }), { preconnect: fetch.preconnect });
	const next = await discordToken(new URLSearchParams({ grant_type: "refresh_token", refresh_token: previous.refresh }), previous, endpoint);
	expect(next.refresh).toBe("rotated");
	expect(next.expires).toBeGreaterThan(Date.now());
});

test("a late Discord callback returns to its original player without forwarding or exchanging a code", () => {
	const verifier = randomKey();
	for (const origin of [pages, production]) {
		const state = seal({ origin, challenge: hash(verifier), expires: Date.now() - 1 }, "oauth-state");
		const query = new URLSearchParams({ state, code: "late-code" });
		const target = new URL(authorizationReturn(query));
		const result = new URLSearchParams(target.hash.slice(1));
		expect(target.href.split("#")[0]).toBe(returnPage(origin));
		expect(result.get("discord")).toBe(state);
		expect(result.get("expired")).toBe("1");
		expect(result.has("code")).toBe(false);
		expect(() => exchange(origin, state, verifier, "late-code")).toThrow("Pedido expirado");
	}
	expect(() => authorizationReturn(new URLSearchParams({ state: "invalid" }))).toThrow();
});

test("the SDK receives a track or an explicit clear; fields cannot become another command", () => {
	expect(activityLine({ title: "Que Tal", artist: "Marina Sena, Fleezus", album: "\n\t", start: 10, end: 200 }, 4))
		.toBe("activity\t4\tQue Tal\tMarina Sena, Fleezus\t\t\t10\t200");
	expect(activityLine(null, 5)).toBe("clear\t5");
});
