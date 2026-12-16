import { useSyncExternalStore } from "react";

const key = "heard:youtube-fallback";
let tabChoice: string | null = null;

export function rememberYouTubeFallback(enabled: boolean) {
	// A fallback never renews this grant. Only a click can start a new day.
	tabChoice = enabled ? new Date().toDateString() : "off";
	try { sessionStorage.setItem(key, tabChoice); } catch { /* Keep the in-memory choice. */ }
	try { localStorage.setItem(key, tabChoice); } catch { /* The current tab still works. */ }
	window.dispatchEvent(new Event(key));
}

export function hasVideoChoice(tab: string | null, day: string | null, today: string) {
	if (day === "off") return false;
	if (day === today) return true;
	// A different tab can revoke the grant, even if this one was suspended.
	return Boolean(tab && (!day || tab === day) && Number.isFinite(Date.parse(tab)));
}

export function canUseYouTubeFallback() {
	let tab = tabChoice;
	let day: string | null = null;
	try { tab ??= sessionStorage.getItem(key); } catch { /* Storage may be blocked. */ }
	try { day = localStorage.getItem(key); } catch { /* Tab only. */ }
	return hasVideoChoice(tab, day, new Date().toDateString());
}

function subscribe(refresh: () => void) {
	const sync = (event: StorageEvent) => {
		if (event.key !== key && event.key !== null) return;
		if (!event.newValue || event.newValue === "off") {
			tabChoice = null;
			try { sessionStorage.removeItem(key); } catch { /* Storage may be blocked. */ }
		}
		refresh();
	};
	window.addEventListener(key, refresh);
	window.addEventListener("storage", sync);
	window.addEventListener("focus", refresh);
	return () => {
		window.removeEventListener(key, refresh);
		window.removeEventListener("storage", sync);
		window.removeEventListener("focus", refresh);
	};
}

export function useYouTubeFallback() {
	return useSyncExternalStore(subscribe, canUseYouTubeFallback);
}
