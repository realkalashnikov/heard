export const directStreamFailure = "O áudio direto desta faixa não está disponível agora.";
export const streamSessionFailure = "O YouTube pediu uma sessão ao servidor do Heard. O áudio direto está indisponível.";

// Pin the package tested with the full recording, independently of the updater.
const testedWindowsPlayer = "https://github.com/realkalashnikov/heard/releases/download/v0.1.0-beta.2/Heard_0.1.0-beta.2_x64-setup.exe";

export function windowsDownloadForStreamError(message: string, userAgent: string) {
	if (message !== streamSessionFailure || !/Windows NT/i.test(userAgent) || !/Win64|WOW64/i.test(userAgent)) return null;
	return testedWindowsPlayer;
}

type RequestHeaders = (src: string, init: RequestInit) => Promise<Response>;

/** MediaError omits the server response. Diagnose only the failed stream and never send a cookie. */
export async function streamNeedsSession(src: string, signal: AbortSignal, request: RequestHeaders = fetch) {
	try {
		const response = await request(src, { method: "HEAD", credentials: "omit", cache: "no-store", signal });
		return response.status === 503 && response.headers.get("X-Heard-Stream-Error") === "upstream-session-required";
	} catch {
		return false;
	}
}
