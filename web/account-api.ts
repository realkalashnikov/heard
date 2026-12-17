import { identityBackend } from './music';

export type AccountGrant = { state: string; verifier: string; expires: number; url: string };

export class AccountError extends Error {
	constructor(readonly status: number, message: string) { super(message); }
}

export async function accountPost<T>(body: Record<string, unknown>, session?: string): Promise<T> {
	const response = await fetch(`${identityBackend}/api/account`, {
		method: 'POST', cache: 'no-store', credentials: 'omit', redirect: 'error',
		headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session}` } : {}) },
		body: JSON.stringify(body), signal: AbortSignal.timeout(30_000),
	}).catch(() => { throw new AccountError(0, 'Sem conexão com a Conta Heard. Tente novamente.'); });
	const result = await response.json().catch(() => null);
	if (!response.ok || !result) throw new AccountError(response.status, result?.error || 'A Conta Heard não respondeu. Tente novamente.');
	return result;
}

function base64url(bytes: Uint8Array) {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function accountGrant(): Promise<AccountGrant> {
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
	const { state, url } = await accountPost<{ state: string; url: string }>({ action: 'login', challenge });
	return { state, verifier, url, expires: Date.now() + 600_000 };
}
