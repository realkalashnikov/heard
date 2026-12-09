export const directStreamFailure = "O áudio direto desta faixa não está disponível agora.";
export const streamSessionFailure = "O YouTube pediu uma sessão ao servidor do Heard. O áudio direto está indisponível.";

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
