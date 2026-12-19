import { invoke, isTauri } from "@tauri-apps/api/core";

export const APP_VERSION = "0.1.0-beta.3";

export type UpdateStatus =
	| { state: "idle" }
	| { state: "checking" }
	| { state: "up-to-date"; checkedAt: number }
	| {
			state: "available";
			version: string;
			notes?: string;
			url?: string;
			install?: () => Promise<void>;
	  }
	| { state: "downloading"; progress?: number }
	| { state: "ready"; version: string }
	| { state: "error"; message: string };

let initialWebBuildSig: string | null = null;

async function fetchWebBuildSignature(): Promise<string | null> {
	try {
		const res = await fetch(`${import.meta.env.BASE_URL}index.html?t=${Date.now()}`, {
			cache: "no-store",
		});
		if (!res.ok) return null;
		const html = await res.text();
		const match = html.match(/src="([^"]*\/assets\/index-[^"]+\.js)"/);
		return match?.[1] ?? html.slice(0, 256);
	} catch {
		return null;
	}
}

export async function checkForUpdates(
	onProgress?: (status: UpdateStatus) => void,
): Promise<UpdateStatus> {
	onProgress?.({ state: "checking" });

	if (isTauri()) {
		let status: UpdateStatus;
		try {
			const release = await invoke<{version:string;url:string} | null>('check_release');
			status = release ? {state:'available', ...release} : {state:'up-to-date',checkedAt:Date.now()};
		} catch (error) {
			status = {state:'error', message:typeof error === 'string' ? error : 'Falha ao verificar novas versões.'};
		}
		onProgress?.(status);
		return status;
	}

	// Web mode: compare deployed index.html asset hash without stale cache
	if (import.meta.env.DEV) {
		const dev: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
		onProgress?.(dev);
		return dev;
	}
	const sig = await fetchWebBuildSignature();
	if (!sig) {
		const failed: UpdateStatus = {
			state: "error",
			message: "Não foi possível verificar atualizações agora.",
		};
		onProgress?.(failed);
		return failed;
	}
	if (initialWebBuildSig === null) {
		initialWebBuildSig = sig;
		const ok: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
		onProgress?.(ok);
		return ok;
	}
	if (sig !== initialWebBuildSig) {
		const avail: UpdateStatus = {
			state: "available",
			version: "nova versão web",
			install: async () => {
				window.location.reload();
			},
		};
		onProgress?.(avail);
		return avail;
	}
	const ok: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
	onProgress?.(ok);
	return ok;
}
