import { type Contribution, digestPattern, MIX_DATASET, type MixHead, ORIGINAL_HEAD, validContribution, validHead } from '../packages/core/src/mix-learning';
import type { MixVote, TrackProfile } from './automix';
import { readPreference, remember } from './library';
import { sharedBackend } from './music';

const endpoint = `${sharedBackend}/api/automix`;
const cache = 'automix-community-v1';
const choice = 'automix-contribute';
const pending = 'heard:mix-outbox:';
const changed = 'heard:mix-community';
let current: { release: string; head: MixHead } | undefined;
let connected = false;
let lastCheck = 0;
let sending: AbortController | undefined;
let refreshing: Promise<void> | undefined;

export const globalRelease = () => current?.release ?? 'bundled';
export const modelBase = () => globalRelease() === ORIGINAL_HEAD ? 'bundled' : globalRelease();
export const globalHead = () => current?.head;
export const contributes = () => readPreference<boolean>(choice, false) === true;
function notify() { window.dispatchEvent(new Event(changed)); }

async function digest(text: string) {
	const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// Group repeated evaluations of the same recordings across installations, even
// when IDs differ. Never serialize filenames, catalog IDs, profiles or waveforms.
export async function pairFingerprint(a: TrackProfile, b: TrackProfile) {
	if (!a.local || !b.local || !contributes() || !globalThis.crypto?.subtle) return;
	const signature = (p: TrackProfile) => [p.duration.toFixed(1), ...[p.head, p.tail].map(f =>
		f.rms.filter((_, i) => i % 10 === 0).map(x => Math.round(x * 100)))];
	return digest(JSON.stringify([signature(a), signature(b)])).catch(() => undefined);
}

function keys() {
	try { return Object.keys(localStorage).filter(key => key.startsWith(pending)); } catch { return []; }
}

export function communityStatus() {
	return { enabled: contributes(), connected, waiting: keys().length, sent: readPreference<number>('automix-sent', 0) };
}

export function toggleContributions(enabled: boolean) {
	remember(choice, enabled);
	if (!enabled) {
		sending?.abort();
		for (const key of keys()) localStorage.removeItem(key);
	}
	notify();
}

export function contribute(vote: MixVote, pair: string) {
	if (!contributes() || !vote.recipe || !vote.source || !globalThis.crypto?.randomUUID) return;
	const { style, seq, glob, rating, bpm_match, recipe, source } = vote;
	const sample: Contribution = { schema: MIX_DATASET, id: crypto.randomUUID(), pair, style, seq, glob, rating, bpm_match, recipe, source };
	if (!validContribution(sample) || keys().length >= 64) return;
	try { localStorage.setItem(pending + sample.id, JSON.stringify(sample)); } catch { return; }
	notify();
	void flush();
}

async function flush() {
	if (sending || !contributes()) return;
	const controller = new AbortController();
	sending = controller;
	try {
		while (contributes() && !controller.signal.aborted) {
			const key = keys()[0];
			if (!key) break;
			const body = localStorage.getItem(key);
			let sample: unknown;
			try { sample = body && JSON.parse(body); } catch { sample = null; }
			if (!validContribution(sample)) { localStorage.removeItem(key); continue; }
			const response = await fetch(endpoint, {
				method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
				headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sample),
				signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
			});
			if (response.status !== 204 && response.status !== 400 && response.status !== 413) break;
			if (response.status === 204 && localStorage.getItem(key)) remember('automix-sent', readPreference<number>('automix-sent', 0) + 1);
			localStorage.removeItem(key);
		}
	} catch { /* Retry on reconnect; the event UUID makes delivery idempotent. */ }
	finally { sending = undefined; notify(); }
}

type Check = (head: MixHead) => boolean;
export async function verifyRelease(data: unknown, check: Check) {
	if (!data || typeof data !== 'object') throw new Error('Manifesto ausente');
	const { release, content } = data as Record<string, unknown>;
	if (release === 'bundled' && content === null) return undefined;
	if (typeof release !== 'string' || !digestPattern.test(release) || typeof content !== 'string' || content.length > 24000 ||
		await digest(content) !== release) throw new Error('Integridade inválida');
	const head: unknown = JSON.parse(content);
	if (!validHead(head, release) || !check(head)) throw new Error('Modelo incompatível');
	return { release, head };
}

async function refresh(check: Check) {
	if (!lastCheck) {
		const cached = readPreference(cache, null);
		if (cached) {
			current = await verifyRelease(cached, check).catch(() => undefined);
			notify();
		}
	}
	try {
		const response = await fetch(endpoint, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(10000) });
		if (!response.ok) throw new Error();
		const data: unknown = await response.json();
		const verified = await verifyRelease(data, check);
		if (verified?.release !== current?.release) current = verified;
		remember(cache, data);
		connected = true;
	} catch { connected = false; }
	lastCheck = Date.now();
	notify();
}

export function followCommunity(check: Check, update: () => void) {
	function sync() {
		if (!refreshing && Date.now() - lastCheck >= (connected ? 3600000 : 60000)) {
			refreshing = refresh(check).finally(() => { refreshing = undefined; });
		}
		void flush();
	}
	function storage(event: StorageEvent) {
		if (event.key === `heard:${choice}` && !contributes()) sending?.abort();
		if (event.key?.startsWith(pending) || event.key === `heard:${choice}`) update();
	}
	window.addEventListener(changed, update);
	window.addEventListener('online', sync);
	window.addEventListener('storage', storage);
	const timer = window.setInterval(sync, 300000);
	sync();
	return () => {
		clearInterval(timer);
		window.removeEventListener(changed, update);
		window.removeEventListener('online', sync);
		window.removeEventListener('storage', storage);
	};
}
