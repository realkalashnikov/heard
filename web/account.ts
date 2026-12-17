import { isTauri } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Entry } from '../packages/core/src/catalog';
import { AccountError, type AccountGrant, accountGrant, accountPost } from './account-api';
import { openExternalUrl } from './external';

const sessionKey = 'heard:account-session';
const grantKey = 'heard:account-grant';
const change = 'heard:account-changed';
type Library = { id: string; name: string; favorites: Entry[] };
const empty: Entry[] = [];

function readSession() {
	try { return localStorage.getItem(sessionKey); } catch { return null; }
}
function setSession(value: string | null) {
	if (value) localStorage.setItem(sessionKey, value);
	else localStorage.removeItem(sessionKey);
	window.dispatchEvent(new Event(change));
}
function subscribe(notify: () => void) {
	const storage = (event: StorageEvent) => { if (!event.key || event.key === sessionKey) notify(); };
	window.addEventListener('storage', storage);
	window.addEventListener(change, notify);
	return () => { window.removeEventListener('storage', storage); window.removeEventListener(change, notify); };
}
function pending(): AccountGrant | null {
	try { return JSON.parse(sessionStorage.getItem(grantKey) || 'null'); } catch { return null; }
}
function message(error: unknown) { return error instanceof Error ? error.message : 'Não foi possível concluir a operação.'; }

/** Account favorites live in memory; only the opaque session persists, outside profile sync/export. */
export function useHeardAccount() {
	const session = useSyncExternalStore(subscribe, readSession);
	const [snapshot, setSnapshot] = useState<{ session: string; library: Library } | null>(null);
	const [revision, setRevision] = useState(0);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState('');
	const [appGrant, setAppGrant] = useState(() => isTauri() ? pending() : null);
	const working = useRef(false);
	const library = session && snapshot?.session === session ? snapshot.library : null;

	const report = useCallback((error: unknown, owner: string | null) => {
		if (owner !== readSession()) return;
		if (owner && error instanceof AccountError && error.status === 401) setSession(null);
		setNotice(message(error));
	}, []);

	useEffect(() => {
		setSnapshot(null);
		if (!session) return;
		setNotice('');
		let active = true;
		void accountPost<Library>({ action: 'library', revision }, session).then(library => {
			if (active && readSession() === session) setSnapshot({ session, library });
		}).catch(error => { if (active) report(error, session); });
		return () => { active = false; };
	}, [session, revision, report]);

	const finish = useCallback(async (grant: AccountGrant, resume: boolean, code?: string) => {
		if (working.current || readSession()) return;
		working.current = true;
		setBusy(true);
		try {
			if (grant.expires <= Date.now()) throw new AccountError(401, 'O pedido expirou. Entre com Discord novamente.');
			const result = await accountPost<{ session: string } | { pending: true }>({
				action: resume ? 'resume' : 'confirm', state: grant.state, verifier: grant.verifier, code,
			});
			if (pending()?.state !== grant.state || readSession()) return;
			if ('pending' in result) { setNotice('Aguardando sua autorização no navegador.'); return; }
			setSession(result.session);
			setNotice('');
			sessionStorage.removeItem(grantKey);
			setAppGrant(null);
		} catch (error) {
			if (pending()?.state !== grant.state) return;
			if (!resume || (error instanceof AccountError && [400, 401, 403].includes(error.status))) {
				sessionStorage.removeItem(grantKey);
				setAppGrant(null);
			}
			report(error, null);
		} finally { working.current = false; setBusy(false); }
	}, [report]);

	useEffect(() => {
		function returned() {
			if (!/^#conta(?:-app)?=/.test(location.hash)) return;
			const reply = new URLSearchParams(location.hash.slice(1));
			history.replaceState(history.state, '', location.pathname + location.search);
			if (reply.has('conta-app')) {
				const status = reply.get('conta-app');
				setNotice(status === 'ready' ? 'Autorização recebida. Volte ao aplicativo Heard para concluir a entrada.'
					: status === 'cancel' ? 'Entrada cancelada. Você pode voltar ao aplicativo Heard.' : 'O pedido expirou. Entre novamente pelo aplicativo Heard.');
				return;
			}
			const grant = pending();
			if (!grant || reply.get('conta') !== grant.state) { setNotice('Conclua a entrada na mesma aba em que começou.'); return; }
			if (reply.has('expired') || reply.has('cancel') || !reply.get('code')) {
				sessionStorage.removeItem(grantKey);
				setNotice(reply.has('expired') ? 'O pedido expirou. Entre com Discord novamente.' : 'A entrada com Discord foi cancelada.');
				return;
			}
			void finish(grant, false, reply.get('code') || '');
		}
		returned();
		window.addEventListener('hashchange', returned);
		return () => window.removeEventListener('hashchange', returned);
	}, [finish]);

	useEffect(() => {
		if (!appGrant || session) return;
		const resume = () => { if (!document.hidden) void finish(appGrant, true); };
		resume();
		window.addEventListener('focus', resume);
		document.addEventListener('visibilitychange', resume);
		return () => { window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); };
	}, [appGrant, session, finish]);

	async function openGrant(grant: AccountGrant) {
		const opened = await openExternalUrl(grant.url);
		if (!opened && pending()?.state === grant.state) setNotice('Não foi possível abrir o navegador. Verifique o navegador padrão e tente novamente.');
		return opened;
	}

	async function login() {
		if (working.current || readSession()) return;
		working.current = true;
		setBusy(true);
		setNotice('');
		try {
			const grant = await accountGrant();
			sessionStorage.setItem(grantKey, JSON.stringify(grant));
			if (isTauri()) {
				if (await openGrant(grant)) setAppGrant(grant);
				else sessionStorage.removeItem(grantKey);
			} else location.assign(grant.url);
		} catch (error) { report(error, null); }
		finally { working.current = false; setBusy(false); }
	}

	async function logout() {
		if (!session || working.current) return;
		working.current = true;
		setBusy(true);
		try {
			await accountPost({ action: 'logout' }, session);
			if (readSession() === session) { setNotice(''); setSession(null); }
		} catch (error) { report(error, session); }
		finally { working.current = false; setBusy(false); }
	}

	const writes = useRef(new Set<string>());
	async function favorite(entry: Entry) {
		if (!session || readSession() !== session || !library) throw new Error('Aguarde a biblioteca da conta. Se necessário, tente novamente em Ajustes.');
		if (entry.source === 'local') throw new Error('Este arquivo fica em Biblioteca → Neste dispositivo.');
		const key = `${session}:${entry.id}`;
		if (writes.current.has(key)) return;
		writes.current.add(key);
		const add = !library.favorites.some(item => item.id === entry.id);
		try {
			await accountPost({ action: 'favorite', entry, add }, session);
			if (readSession() !== session) return;
			setSnapshot(previous => {
				if (previous?.session !== session) return previous;
				const items = previous.library.favorites.filter(item => item.id !== entry.id);
				return { session, library: { ...previous.library, favorites: add ? [entry, ...items] : items } };
			});
			return add ? 'love' : 'unlove';
		} catch (error) { report(error, session); throw error; }
		finally { writes.current.delete(key); }
	}

	return { signedIn: Boolean(session), id: library?.id, name: library?.name, favorites: library?.favorites ?? empty, busy, notice, login, logout, favorite,
		reload: () => setRevision(n => n + 1), awaitingBrowser: Boolean(appGrant),
		reopen: () => { if (appGrant) void openGrant(appGrant); },
		resume: () => { if (appGrant) void finish(appGrant, true); },
		cancel: () => { sessionStorage.removeItem(grantKey); setAppGrant(null); setNotice('A entrada com Discord foi cancelada.'); } };
}

export type HeardAccount = ReturnType<typeof useHeardAccount>;
