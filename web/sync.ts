import { backend } from "./music";

export const SYNC_KEYS = [
	"lastfm-account",
	"saved",
	"theme",
	"backdrop",
	"mesh",
	"transition",
	"autoplay",
	"lyrics-prefs",
	"sponsorblock",
	"sponsorblock-categories",
	"discord-scopes",
	"now-lyrics",
] as const;

const SYNC_TS_KEY = "heard:profile-synced-at";
const SYNC_EVENT = "heard:profile-synced";

let pushTimer: number | undefined;
let applyingRemote = false;

export function collectProfile(includeSecrets = true): Record<string, unknown> {
	const data: Record<string, unknown> = {};
	for (const key of SYNC_KEYS) {
		if (!includeSecrets && key === "lastfm-account") continue;
		const raw = localStorage.getItem(`heard:${key}`);
		if (raw !== null) {
			try {
				data[key] = JSON.parse(raw);
			} catch {
				/* ignore corrupted entry */
			}
		}
	}
	return data;
}

export function applyProfile(
	data: Record<string, unknown>,
	updatedAt = Date.now(),
): boolean {
	applyingRemote = true;
	let changed = false;
	try {
		for (const key of SYNC_KEYS) {
			if (!(key in data)) continue;
			const nextRaw = JSON.stringify(data[key]);
			const prevRaw = localStorage.getItem(`heard:${key}`);
			if (prevRaw !== nextRaw) {
				localStorage.setItem(`heard:${key}`, nextRaw);
				changed = true;
			}
		}
		localStorage.setItem(SYNC_TS_KEY, String(updatedAt));
	} finally {
		applyingRemote = false;
	}
	if (changed && typeof window !== "undefined") {
		window.dispatchEvent(new CustomEvent(SYNC_EVENT));
	}
	return changed;
}

export function onProfileSync(listener: () => void): () => void {
	window.addEventListener(SYNC_EVENT, listener);
	return () => window.removeEventListener(SYNC_EVENT, listener);
}

export async function pushLocalProfile(): Promise<boolean> {
	if (applyingRemote || backend) return false;
	try {
		const updatedAt = Date.now();
		const res = await fetch("/api/profile", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				updatedAt,
				data: collectProfile(true),
			}),
		});
		if (!res.ok) return false;
		const saved = (await res.json()) as { updatedAt?: number };
		if (saved.updatedAt) {
			localStorage.setItem(SYNC_TS_KEY, String(saved.updatedAt));
		}
		return true;
	} catch {
		return false;
	}
}

export function scheduleProfilePush() {
	if (applyingRemote || backend || typeof window === "undefined") return;
	window.clearTimeout(pushTimer);
	pushTimer = window.setTimeout(() => {
		void pushLocalProfile();
	}, 250);
}

export async function pullLocalProfile(force = false): Promise<{
	available: boolean;
	changed: boolean;
}> {
	if (backend) return { available: false, changed: false };
	try {
		const res = await fetch("/api/profile", { cache: "no-store" });
		if (!res.ok) return { available: false, changed: false };
		const remote = (await res.json()) as {
			updatedAt?: number;
			data?: Record<string, unknown>;
		};
		const remoteTs = typeof remote.updatedAt === "number" ? remote.updatedAt : 0;
		const localTs = Number(localStorage.getItem(SYNC_TS_KEY) ?? "0") || 0;
		if (remoteTs === 0 || !remote.data || !Object.keys(remote.data).length) {
			// Seed local server store from current browser/app if we already have data
			const localData = collectProfile(true);
			if (Object.keys(localData).length > 0) void pushLocalProfile();
			return { available: true, changed: false };
		}
		if (force || remoteTs > localTs) {
			const changed = applyProfile(remote.data, remoteTs);
			return { available: true, changed };
		}
		return { available: true, changed: false };
	} catch {
		return { available: false, changed: false };
	}
}

export function exportProfileCode(includeLastfm = false): string {
	const payload = {
		v: 1,
		data: collectProfile(includeLastfm),
	};
	const bytes = new TextEncoder().encode(JSON.stringify(payload));
	let bin = "";
	for (const b of bytes) bin += String.fromCharCode(b);
	return `HEARD1:${btoa(bin)}`;
}

export function importProfileCode(code: string): boolean {
	const trimmed = code.trim();
	if (!trimmed.startsWith("HEARD1:")) return false;
	try {
		const bin = atob(trimmed.slice(7));
		const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
		const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
			v?: number;
			data?: Record<string, unknown>;
		};
		if (parsed.v !== 1 || !parsed.data || typeof parsed.data !== "object") {
			return false;
		}
		applyProfile(parsed.data, Date.now());
		void pushLocalProfile();
		return true;
	} catch {
		return false;
	}
}
