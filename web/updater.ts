import { invoke, isTauri } from "@tauri-apps/api/core";

export const APP_VERSION = "0.1.0-beta.2";
const REPO_RELEASES_API =
	"https://api.github.com/repos/realkalashnikov/heard/releases/latest";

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

function compareSemver(a: string, b: string): number {
	const parse = (v: string) =>
		v
			.replace(/^v/i, "")
			.split(/[-.]/)
			.map((p) => (Number.isFinite(Number(p)) ? Number(p) : p));
	const pa = parse(a);
	const pb = parse(b);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const va = pa[i] ?? 0;
		const vb = pb[i] ?? 0;
		if (va === vb) continue;
		if (typeof va === "number" && typeof vb === "number") return va - vb;
		return String(va).localeCompare(String(vb));
	}
	return 0;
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

type NativeUpdateInfo = {
	version: string;
	body?: string | null;
	available: boolean;
};

export async function checkForUpdates(
	onProgress?: (status: UpdateStatus) => void,
): Promise<UpdateStatus> {
	onProgress?.({ state: "checking" });

	if (isTauri()) {
		// 1. Try native signed Tauri updater command when enabled in release builds
		try {
			const res = await invoke<NativeUpdateInfo>("updater_check");
			if (res?.available && res.version) {
				const avail: UpdateStatus = {
					state: "available",
					version: res.version,
					notes: res.body ?? undefined,
					install: async () => {
						onProgress?.({ state: "downloading" });
						await invoke("updater_install");
						onProgress?.({ state: "ready", version: res.version });
					},
				};
				onProgress?.(avail);
				return avail;
			}
			const ok: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
			onProgress?.(ok);
			return ok;
		} catch {
			// Fall through to GitHub Releases check when running an unsigned dev build
		}

		try {
			const res = await fetch(REPO_RELEASES_API, {
				headers: { Accept: "application/vnd.github+json" },
			});
			if (res.ok) {
				const rel = (await res.json()) as {
					tag_name?: string;
					body?: string;
					html_url?: string;
				};
				const latest = (rel.tag_name ?? "").replace(/^v/i, "");
				if (latest && compareSemver(latest, APP_VERSION) > 0) {
					const avail: UpdateStatus = {
						state: "available",
						version: latest,
						notes: rel.body,
						url: rel.html_url,
					};
					onProgress?.(avail);
					return avail;
				}
			}
			const ok: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
			onProgress?.(ok);
			return ok;
		} catch {
			const ok: UpdateStatus = { state: "up-to-date", checkedAt: Date.now() };
			onProgress?.(ok);
			return ok;
		}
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
