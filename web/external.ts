import { invoke, isTauri } from "@tauri-apps/api/core";

export async function openExternalUrl(url: string): Promise<boolean> {
	if (isTauri()) {
		try {
			await invoke("open_external_url", { url });
			return true;
		} catch {
			// Fallback to browser open if command fails
		}
	}
	window.open(url, "_blank", "noopener,noreferrer");
	return true;
}
