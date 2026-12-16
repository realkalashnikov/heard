import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Entry } from '../../packages/core/src/catalog.js';
import { accountIdentity, allowedAccountOrigin, PresenceError, startAuthorization, verifyAppGrant } from '../discord/auth.js';
import { accountSession, signIn, takeAppReturn } from './store.js';

export function catalogFavorite(value: unknown): Entry {
	if (!value || typeof value !== 'object') throw new PresenceError(400, 'Favorita inválida.');
	const item = value as Partial<Entry>;
	const text = (s: unknown) => typeof s === 'string' ? s.trim().slice(0, 300) : '';
	const { kind, id } = item;
	if (!kind || !['song', 'artist', 'album'].includes(kind) || typeof id !== 'string' ||
		!(kind === 'song' ? /^[\w-]{11}$/ : /^[\w-]{3,100}$/).test(id) || item.source !== 'youtube' || !text(item.title)) {
		throw new PresenceError(400, 'Escolha uma favorita do catálogo. Arquivos ficam neste dispositivo.');
	}
	const identifier = (s: unknown) => typeof s === 'string' && /^[\w-]{3,100}$/.test(s) ? s : undefined;
	const cover = typeof item.cover === 'string' && item.cover.length <= 1500 && /^https:\/\/(?:(?:lh\d|yt\d)\.googleusercontent\.com|i\.ytimg\.com)\//i.test(item.cover) ? item.cover : undefined;
	const artists = Array.isArray(item.artists) ? item.artists.slice(0, 24).flatMap(person => {
		const name = text(person?.name);
		return name ? [{ name, id: identifier(person.id) }] : [];
	}) : undefined;
	return { source: 'youtube', kind, id, title: text(item.title), artist: text(item.artist), artists, album: text(item.album) || undefined, cover,
		albumId: identifier(item.albumId), artistId: identifier(item.artistId), playlistId: identifier(item.playlistId),
		licensedAudio: item.licensedAudio === 'stereo' || item.licensedAudio === 'stereo+atmos' ? item.licensedAudio : undefined,
		seconds: Math.max(0, Math.min(86400, Number(item.seconds) || 0)) };
}

export async function accountHandler(req: IncomingMessage, res: ServerResponse) {
	res.setHeader('Cache-Control', 'no-store');
	res.setHeader('Vary', 'Origin');
	res.setHeader('Referrer-Policy', 'no-referrer');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	const origin = req.headers.origin || '';
	try {
		if (!allowedAccountOrigin(origin)) throw new PresenceError(403, 'Origem do player desconhecida.');
		res.setHeader('Access-Control-Allow-Origin', origin);
		if (req.method === 'OPTIONS') {
			res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' }).end();
			return;
		}
		if (req.method !== 'POST') throw new PresenceError(405, 'Use POST.');
		if (!req.headers['content-type']?.startsWith('application/json')) throw new PresenceError(415, 'Envie JSON.');
		const chunks: Buffer[] = []; let size = 0;
		for await (const chunk of req) {
			const bytes = Buffer.from(chunk); size += bytes.length;
			if (size > 8192) throw new PresenceError(413, 'Pedido muito grande.');
			chunks.push(bytes);
		}
		let input: Record<string, unknown>;
		try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PresenceError(400, 'JSON inválido.'); }
		if (!input || typeof input !== 'object') throw new PresenceError(400, 'Pedido inválido.');
		if (input.action === 'login') {
			res.end(JSON.stringify(startAuthorization(origin, String(input.challenge || ''), 'account'))); return;
		}
		if (input.action === 'confirm' || input.action === 'resume') {
			const state = String(input.state || '');
			const verifier = String(input.verifier || '');
			let code = String(input.code || '');
			if (input.action === 'resume') {
				verifyAppGrant(origin, state, verifier);
				const result = await takeAppReturn(state);
				if (!result) { res.end(JSON.stringify({ pending: true })); return; }
				if ('cancel' in result) throw new PresenceError(400, 'A entrada com Discord foi cancelada.');
				code = result.code;
			}
			const identity = await accountIdentity(origin, state, verifier, code);
			res.end(JSON.stringify(await signIn(origin, identity))); return;
		}
		const owned = await accountSession(origin, (req.headers.authorization || '').replace(/^Bearer /, ''));
		if (input.action === 'library') { res.end(JSON.stringify(await owned.library())); return; }
		if (input.action === 'logout') await owned.logout();
		else if (input.action === 'favorite' && typeof input.add === 'boolean') await owned.favorite(catalogFavorite(input.entry), input.add);
		else throw new PresenceError(400, 'Ação de conta desconhecida.');
		res.end('{}');
	} catch (error) {
		res.writeHead(error instanceof PresenceError ? error.status : 503).end(JSON.stringify({
			error: error instanceof PresenceError ? error.message : 'A Conta Heard não respondeu. Tente novamente.',
		}));
	}
}
