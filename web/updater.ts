import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

export const APP_VERSION = "0.1.0-beta.4";

type Check = { state: "current" } | { state: "unsupported"; message: string }
	| { state: "available"; version: string; format: "apk" | "nsis" | "deb" | "appimage" };
type Outcome = "applied" | "installer-opened" | "permission-required";

export type UpdateStatus =
	| { state: "idle" }
	| { state: "checking" }
	| { state: "up-to-date"; checkedAt: number }
	| {
			state: "available";
			version: string;
			format?: Extract<Check, { state: "available" }>["format"];
			permissionRequired?: boolean;
			message?: string;
			install?: () => Promise<void>;
	  }
	| { state: "downloading"; progress?: number }
	| { state: "ready" | "installer-opened"; version: string }
	| { state: "error"; message: string };

let initialWebBuildSig: string | null = null;

export async function installUpdate(offer: Extract<UpdateStatus, { state: "available" }>, set: (status: UpdateStatus) => void) {
	if (offer.install) return offer.install();
	const progress = new Channel<number>();
	let active = true;
	progress.onmessage = (value) => { if (active) set({state: "downloading", progress: value}); };
	set({state: "downloading"});
	try {
		const outcome = await invoke<Outcome>("updater_install", {version: offer.version, progress});
		if (outcome === "permission-required") set({...offer, permissionRequired: true, message: undefined});
		else if (outcome === "installer-opened") set({state: "installer-opened", version: offer.version});
		else if (outcome === "applied") set({state: "ready", version: offer.version});
		else throw new Error("Resposta inválida do instalador.");
	} catch (error) {
		set({...offer, permissionRequired: false, message: typeof error === "string" ? error : "A instalação falhou. Tente novamente."});
	} finally { active = false; }
}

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
			const release = await invoke<Check>("updater_check");
			status = release.state === "current" ? {state:"up-to-date", checkedAt:Date.now()}
				: release.state === "unsupported" ? {state:"error", message:release.message} : release;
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
