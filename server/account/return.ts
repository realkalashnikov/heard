import { authorizationReturn, PresenceError, readGrant } from '../discord/auth.js';
import { saveAppReturn } from './store.js';

export async function discordReturnLocation(query: URLSearchParams, save = saveAppReturn) {
	const target = new URL(authorizationReturn(query));
	const reply = new URLSearchParams(target.hash.slice(1));
	const state = reply.get('conta-app');
	if (!state) return target.href;

	if (reply.has('expired')) target.hash = 'conta-app=expired';
	else {
		const code = reply.get('code') || '';
		const cancelled = reply.has('cancel');
		if (!cancelled && !/^[\w.-]{1,512}$/.test(code)) throw new PresenceError(400, 'Código de autorização inválido.');
		await save(state, cancelled ? { cancel: true } : { code }, readGrant(state).expires);
		target.hash = cancelled ? 'conta-app=cancel' : 'conta-app=ready';
	}
	return target.href;
}
