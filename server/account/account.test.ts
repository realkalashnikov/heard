import { afterEach, beforeEach, expect, test } from 'bun:test';
import { accountIdentity, authorizationReturn, exchange, hash, production, randomKey, seal, startAuthorization, verifyAppGrant } from '../discord/auth';
import { catalogFavorite } from './http';
import { discordReturnLocation } from './return';

const pages = 'https://realkalashnikov.github.io';
const originalKey = process.env.DISCORD_SESSION_KEY;
beforeEach(() => { process.env.DISCORD_SESSION_KEY = randomKey(); });
afterEach(() => {
	if (originalKey === undefined) delete process.env.DISCORD_SESSION_KEY;
	else process.env.DISCORD_SESSION_KEY = originalKey;
});

test('account requests identify alone and trusts the Discord user endpoint for its owner', async () => {
	const verifier = randomKey();
	const { state, url } = startAuthorization(pages, hash(verifier), 'account');
	const params = new URL(url).searchParams;
	expect(params.get('scope')).toBe('identify');
	expect(params.get('code_challenge_method')).toBe('S256');
	expect(params.get('code_challenge')).toBe(hash(verifier));
	const calls: string[] = [];
	const discord = Object.assign(async (url: unknown, init?: RequestInit) => {
		calls.push(String(url));
		if (calls.length === 1) {
			expect((init?.body as URLSearchParams).get('code_verifier')).toBe(verifier);
			return Response.json({ token_type: 'Bearer', access_token: 'test-only', scope: 'identify' });
		}
		expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-only');
		return Response.json({ id: '123456789012345678', global_name: 'Conta de teste' });
	}, { preconnect: fetch.preconnect });
	expect(() => exchange(pages, state, verifier, 'code')).toThrow();
	await expect(accountIdentity(production, state, verifier, 'code', discord)).rejects.toThrow();
	await expect(accountIdentity(pages, state, randomKey(), 'code', discord)).rejects.toThrow();
	const presence = startAuthorization(pages, hash(verifier));
	await expect(accountIdentity(pages, presence.state, verifier, 'code', discord)).rejects.toThrow();
	expect(await accountIdentity(pages, state, verifier, 'code', discord)).toEqual({ discordId: '123456789012345678', name: 'Conta de teste' });
	expect(calls).toEqual(['https://discord.com/api/v10/oauth2/token', 'https://discord.com/api/v10/users/@me']);
});

test('web callbacks preserve their origin and do not exchange cancelled or expired requests', () => {
	const challenge = hash(randomKey());
	for (const origin of [pages, production]) {
		const { state } = startAuthorization(origin, challenge, 'account');
		const target = new URL(authorizationReturn(new URLSearchParams({ state, error: 'access_denied' })));
		expect(target.href.split('#')[0]).toBe(origin === pages ? `${pages}/heard/?tela=ajustes` : `${production}/ajustes`);
		expect(new URLSearchParams(target.hash.slice(1))).toEqual(new URLSearchParams({ conta: state, cancel: '1' }));
		const late = seal({ flow: 'account', origin, challenge, expires: Date.now() - 1 }, 'oauth-state');
		const expired = new URL(authorizationReturn(new URLSearchParams({ state: late, code: 'too-late' })));
		expect(new URLSearchParams(expired.hash.slice(1))).toEqual(new URLSearchParams({ conta: late, expired: '1' }));
	}
});

test('the native return leaves no session, authorization code or state on the browser landing page', async () => {
	const app = 'tauri://localhost';
	const verifier = randomKey();
	const { state } = startAuthorization(app, hash(verifier), 'account');
	const writes: unknown[] = [];
	const location = await discordReturnLocation(new URLSearchParams({ state, code: 'app-code' }), async (key, result) => { writes.push([key, result]); });
	expect(location).toBe(`${production}/ajustes#conta-app=ready`);
	expect(writes).toEqual([[state, { code: 'app-code' }]]);
	expect(() => verifyAppGrant(pages, state, verifier)).toThrow();
	expect(() => verifyAppGrant(app, state, randomKey())).toThrow();
	expect(() => verifyAppGrant(app, state, verifier)).not.toThrow();
});

test('cloud favorites contain catalog metadata only; a linked local file is never transferred', () => {
	const song = { id: 'c-sSVY8axz8', kind: 'song', title: 'Que Tal', artist: 'Marina Sena, Fleezus', source: 'youtube', seconds: 190 };
	const entry = catalogFavorite({ ...song, linkedFileId: 'local-id', audioFormat: 'ec3-joc', cover: 'blob:local' });
	expect(JSON.parse(JSON.stringify(entry))).toEqual(song);
	expect(() => catalogFavorite({ ...song, source: 'local' })).toThrow();
});
