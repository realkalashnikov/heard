import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { hostedPlayer, localPlayer } from '../../packages/core/src/player-origin.js';

export const scopes = "openid sdk.social_layer_presence";
const pages = "https://realkalashnikov.github.io";
export const production = hostedPlayer;
export const applicationId = () => process.env.DISCORD_APPLICATION_ID || "1576246594586804347";
export const callback = () => process.env.DISCORD_REDIRECT_URI || `${production}/api/discord`;
export const hash = (text: string) => createHash("sha256").update(text).digest("base64url");
export const randomKey = () => randomBytes(32).toString("base64url");
export const isKey = (value: unknown): value is string => typeof value === "string" && /^[\w-]{43}$/.test(value);

export class PresenceError extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

export function allowedOrigin(origin: string) {
	return origin === localPlayer || origin === pages || origin === production || origin === new URL(callback()).origin;
}

export function returnPage(origin: string) {
	if (!allowedOrigin(origin)) throw new PresenceError(403, "Origem do player desconhecida.");
	return origin === pages ? `${pages}/heard/?tela=integracoes/discord` : `${origin}/integracoes/discord`;
}

export function encryptionKey() {
	const raw = process.env.DISCORD_SESSION_KEY;
	if (!isKey(raw)) throw new PresenceError(503, "A chave de sessão da presença ainda não foi configurada.");
	return Buffer.from(raw, "base64url");
}

export function seal(value: unknown, purpose: string) {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
	cipher.setAAD(Buffer.from(purpose));
	const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
	return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url");
}

export function unseal<T>(value: string, purpose: string): T {
	const key = encryptionKey();
	try {
		const buf = Buffer.from(value, "base64url");
		const cipher = createDecipheriv("aes-256-gcm", key, buf.subarray(0, 12));
		cipher.setAAD(Buffer.from(purpose));
		cipher.setAuthTag(buf.subarray(12, 28));
		return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)), cipher.final()]).toString("utf8"));
	} catch {
		throw new PresenceError(401, "Sessão inválida. Conecte o Discord novamente.");
	}
}

type Flow = 'presence' | 'account';
type Grant = { origin: string; challenge: string; expires: number; flow?: Flow };
const appOrigins = new Set(['http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost']);

export function allowedAccountOrigin(origin: string) {
	return allowedOrigin(origin) || appOrigins.has(origin);
}

export function startAuthorization(origin: string, challenge: string, flow: Flow = 'presence') {
	if (!(flow === 'account' ? allowedAccountOrigin(origin) : allowedOrigin(origin))) throw new PresenceError(403, 'Origem do player desconhecida.');
	if (!isKey(challenge)) throw new PresenceError(400, "Pedido de autorização inválido.");
	const state = seal({ origin, challenge, flow, expires: Date.now() + 600_000 }, "oauth-state");
	const query = new URLSearchParams({ client_id: applicationId(), response_type: "code", redirect_uri: callback(),
		scope: flow === 'account' ? 'identify' : scopes, code_challenge_method: "S256", code_challenge: challenge, state });
	return { url: `https://discord.com/oauth2/authorize?${query}`, state };
}

function decodeGrant(state: string) {
	if (!state || state.length > 2048) throw new PresenceError(400, "Retorno OAuth2 inválido.");
	return unseal<Grant>(state, "oauth-state");
}

export function readGrant(state: string) {
	const grant = decodeGrant(state);
	if (grant.expires <= Date.now()) throw new PresenceError(401, "Pedido expirado. Conecte o Discord novamente.");
	return grant;
}

export function authorizationReturn(query: URLSearchParams) {
	const state = query.get("state") || "";
	const grant = decodeGrant(state);
	const account = grant.flow === 'account';
	const app = account && appOrigins.has(grant.origin);
	let destination: string;
	if (account && allowedAccountOrigin(grant.origin)) {
		destination = grant.origin === pages ? `${pages}/heard/?tela=ajustes` : `${app ? production : grant.origin}/ajustes`;
	} else destination = returnPage(grant.origin);
	const target = new URL(destination);
	const reply = new URLSearchParams({ [app ? 'conta-app' : account ? 'conta' : 'discord']: state });
	// A valid but late callback may return to its player, never exchange its code.
	if (grant.expires <= Date.now()) reply.set("expired", "1");
	else if (query.has("error")) reply.set("cancel", "1");
	else reply.set("code", query.get("code") || "");
	target.hash = reply.toString();
	return target.href;
}

export type Tokens = { access: string; refresh: string; expires: number };

async function requestToken(params: URLSearchParams, send: typeof fetch) {
	params.set("client_id", applicationId());
	if (process.env.DISCORD_CLIENT_SECRET) params.set("client_secret", process.env.DISCORD_CLIENT_SECRET);
	const response = await send("https://discord.com/api/v10/oauth2/token", {
		method: "POST", body: params, signal: AbortSignal.timeout(10_000), redirect: "error",
	});
	const data = await response.json();
	if (!response.ok) {
		if (data.error === "invalid_grant") throw new PresenceError(401, "A autorização expirou ou foi revogada. Conecte o Discord novamente.");
		if (data.error === "invalid_client") throw new PresenceError(503, "O Discord recusou a configuração OAuth2 do Heard.");
		throw new PresenceError(503, "O Discord não pôde renovar ou concluir a autorização agora.");
	}
	return data;
}

export async function discordToken(params: URLSearchParams, previous?: Tokens, send = fetch): Promise<Tokens> {
	const data = await requestToken(params, send);
	const refresh = data.refresh_token || previous?.refresh;
	if (data.token_type?.toLowerCase() !== "bearer" || typeof data.access_token !== "string" || !data.access_token ||
		typeof refresh !== "string" || !refresh || !(data.expires_in > 0) || !Number.isFinite(data.expires_in) ||
		(!previous || data.scope !== undefined) && !scopes.split(" ").every(s => String(data.scope).split(" ").includes(s))) {
		throw new PresenceError(403, "O Discord não concedeu os escopos de presença ao Heard.");
	}
	return { access: data.access_token, refresh, expires: Date.now() + data.expires_in * 1000 };
}

function verifyGrant(flow: Flow, origin: string, state: string, verifier: string) {
	const grant = readGrant(state);
	if ((grant.flow || 'presence') !== flow || grant.origin !== origin || !isKey(verifier) || hash(verifier) !== grant.challenge) {
		throw new PresenceError(403, "Conclua a autorização na aba em que conectou o Discord.");
	}
}

export function verifyAppGrant(origin: string, state: string, verifier: string) {
	if (!appOrigins.has(origin)) throw new PresenceError(403, 'Retorne ao aplicativo em que começou.');
	verifyGrant('account', origin, state, verifier);
}

function codeExchange(flow: Flow, origin: string, state: string, verifier: string, code: string) {
	verifyGrant(flow, origin, state, verifier);
	if (!/^[\w.-]{1,512}$/.test(code)) throw new PresenceError(400, 'Código de autorização inválido.');
	return new URLSearchParams({ grant_type: 'authorization_code', redirect_uri: callback(), code_verifier: verifier, code });
}

export function exchange(origin: string, state: string, verifier: string, code: string, send = fetch) {
	return discordToken(codeExchange('presence', origin, state, verifier, code), undefined, send);
}

export async function accountIdentity(origin: string, state: string, verifier: string, code: string, send = fetch) {
	const token = await requestToken(codeExchange('account', origin, state, verifier, code), send);
	if (token.token_type?.toLowerCase() !== 'bearer' || !String(token.scope).split(' ').includes('identify') || typeof token.access_token !== 'string' || !token.access_token) {
		throw new PresenceError(403, 'O Discord não concedeu a identificação da conta.');
	}
	const reply = await send('https://discord.com/api/v10/users/@me', {
		headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10_000), redirect: 'error',
	});
	if (!reply.ok) throw new PresenceError(503, 'Não foi possível identificar sua conta no Discord.');
	const me = await reply.json();
	if (typeof me.id !== 'string' || !/^\d{17,20}$/.test(me.id)) throw new PresenceError(502, 'O Discord não identificou a conta.');
	return { discordId: me.id, name: String(me.global_name || me.username || 'Ouvinte').slice(0, 80) };
}
