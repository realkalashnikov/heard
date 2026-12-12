import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openExternalUrl(url: string): Promise<boolean> {
	if (isTauri()) {
		try {
			await invoke("open_external_url", { url });
			return true;
		} catch {
			// A WebView can interpret window.open as a navigation of the player itself.
			return false;
		}
	}
	window.open(url, "_blank", "noopener,noreferrer");
	return true;
}
