import { useCallback, useEffect, useRef, useState } from "react";
import type { Activity } from "../packages/discord/src/presence";
import { identityBackend } from "./music";
import type { DiscordUser } from "./presence";

const endpoint = `${identityBackend}/api/discord`;
// Only a Heard session identifier is stored. Discord tokens stay in the backend.
const sessionKey = "heard:discord-web-session";
const grantKey = "heard:discord-web-grant";
type Status = { connected: boolean; message: string; failed?: boolean; user?: DiscordUser | null };
const offline: Status = { connected: false, message: "" };

function base64url(bytes: Uint8Array) {
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function post<T>(body: Record<string, unknown>, session?: string): Promise<T> {
	const response = await fetch(endpoint, { method: "POST", cache: "no-store", credentials: "omit",
		headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session}` } : {}) },
		body: JSON.stringify(body), signal: AbortSignal.timeout(18_000) });
	const data = await response.json().catch(() => null);
	if (!response.ok || !data) throw new Error(data?.error || "O serviço de presença não respondeu. Tente novamente.");
	return data;
}

function connectSocket(session: string, current: () => Activity | null, report: (status: Status) => void, lost: () => void) {
	let socket: WebSocket | undefined;
	let stopped = false, ready = false, id = 0, delay = 1000;
	let user: DiscordUser | null = null;
	let reconnect: number | undefined, beat: number | undefined;
	let lastReplyAt: number | undefined;
	let lastError = "";
	function publish() {
		if (!ready || socket?.readyState !== WebSocket.OPEN) return;
		const activity = current();
		socket.send(JSON.stringify({ type: "activity", id: ++id, activity }));
		report({ connected: true, user, message: activity ? "Enviando atividade…" : "Retirando atividade…" });
	}
	function open() {
		if (stopped || socket) return;
		window.clearTimeout(reconnect);
		const url = new URL(endpoint, location.origin);
		url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
		const ws = new WebSocket(url);
		socket = ws;
		lastReplyAt = undefined;
		report({ connected: false, message: "Conectando ao Discord…" });
		ws.onopen = () => { if (ws === socket) ws.send(JSON.stringify({ type: "hello", session })); };
		ws.onmessage = ({ data }) => {
			if (ws !== socket) return;
			const message = JSON.parse(data);
			// Older deployments do not acknowledge beats; keep their close-based reconnect behavior.
			if (message.heartbeatAck === true || lastReplyAt !== undefined) lastReplyAt = Date.now();
			switch (message.state) {
				case "connecting":
					ready = false;
					report({ connected: false, message: "O servidor está conectando ao Discord…" });
					break;
				case "ready":
					ready = true;
					user = message.user;
					delay = 1000;
					lastError = "";
					publish();
					break;
				case "idle": case "accepted": case "rejected":
					if (message.id !== id || !ready) break;
					report({ connected: true, user, failed: message.state === "rejected", message: message.state === "idle"
						? "Sem atividade para exibir." : message.state === "accepted" ? "Atividade aceita pelo Discord." : "O Discord não aceitou esta atividade." });
					break;
				case "error": lastError = message.message; break;
			}
		};
		ws.onclose = ({ code }) => {
			if (ws !== socket) return;
			socket = undefined;
			ready = false;
			if (stopped) return;
			if (code === 4401) {
				stopped = true;
				lost();
				report({ connected: false, failed: true, message: lastError || "Sua autorização expirou. Conecte o Discord novamente." });
				return;
			}
			report({ connected: false, failed: true, message: lastError || "Conexão interrompida. Reconectando com a autorização salva…" });
			lastError = "";
			if (code === 4409) delay = 15000;
			reconnect = window.setTimeout(open, delay + Math.random() * 500);
			delay = Math.min(delay * 2, 30000);
		};
	}
	function hide() {
		window.clearTimeout(reconnect);
		ready = false;
		const previous = socket;
		socket = undefined;
		previous?.close(1000);
	}
	open();
	beat = window.setInterval(() => {
		if (socket?.readyState !== WebSocket.OPEN) return;
		if (lastReplyAt !== undefined && Date.now() - lastReplyAt > 100_000) {
			hide();
			open();
			return;
		}
		socket.send('{"type":"beat"}');
	}, 20000);
	window.addEventListener("pagehide", hide);
	window.addEventListener("pageshow", open);
	window.addEventListener("online", open);
	return { publish, retry: () => { if (ready) publish(); else { hide(); open(); } },
		stop() {
			stopped = true;
			hide();
			window.clearInterval(beat);
			window.removeEventListener("pagehide", hide);
			window.removeEventListener("pageshow", open);
			window.removeEventListener("online", open);
		} };
}

export function useWebDiscord(web: boolean, inspecting: boolean) {
	const [session, setSession] = useState(() => web ? localStorage.getItem(sessionKey) : null);
	const [health, setHealth] = useState<"checking" | "up" | "down">("checking");
	const [attempt, setAttempt] = useState(0);
	const [busy, setBusy] = useState(false);
	const [status, setStatus] = useState<Status>(offline);
	const connection = useRef<ReturnType<typeof connectSocket> | undefined>(undefined);
	const activity = useRef<Activity | null>(null);
	const busyRef = useRef(false);
	const publish = useCallback((song: Activity | null) => { activity.current = song; connection.current?.publish(); }, []);

	useEffect(() => {
		if (!web || (!inspecting && !session)) return;
		const abort = new AbortController();
		setHealth("checking");
		void fetch(`${endpoint}?health=${attempt}`, { credentials: "omit", cache: "no-store", signal: AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]) })
			.then(async r => r.ok && (await r.json()).available === true).then(ok => { if (!abort.signal.aborted) setHealth(ok ? "up" : "down"); })
			.catch(() => { if (!abort.signal.aborted) setHealth("down"); });
		return () => abort.abort();
	}, [web, inspecting, session, attempt]);

	useEffect(() => {
		if (!web) return;
		function sync(event: StorageEvent) { if (event.key === sessionKey) { setStatus(offline); setSession(event.newValue); } }
		window.addEventListener("storage", sync);
		return () => window.removeEventListener("storage", sync);
	}, [web]);

	useEffect(() => {
		if (!web || !session) return;
		const active = connectSocket(session, () => activity.current, setStatus, () => {
			if (localStorage.getItem(sessionKey) === session) localStorage.removeItem(sessionKey);
			setSession(null);
		});
		connection.current = active;
		return () => { active.stop(); connection.current = undefined; };
	}, [web, session]);

	useEffect(() => {
		if (!web || !location.hash.startsWith("#discord=")) return;
		const reply = new URLSearchParams(location.hash.slice(1));
		history.replaceState(history.state, "", location.pathname + location.search);
		const pending = sessionStorage.getItem(grantKey);
		const fail = (message: string) => setStatus({ connected: false, failed: true, message });
		let grant: { state: string; verifier: string } | null = null;
		try { grant = pending ? JSON.parse(pending) : null; } catch { sessionStorage.removeItem(grantKey); }
		if (!grant || grant.state !== reply.get("discord")) { fail("Autorize o Discord na mesma aba em que começou."); return; }
		sessionStorage.removeItem(grantKey);
		if (reply.has("expired")) { fail("O pedido de autorização expirou. Clique em Conectar Discord para tentar novamente."); return; }
		if (reply.has("cancel")) { fail("A autorização do Discord não foi concluída."); return; }
		setBusy(true);
		void post<{session: string}>({ action: "confirm", state: grant.state, verifier: grant.verifier, code: reply.get("code") })
			.then(next => { localStorage.setItem(sessionKey, next.session); setSession(next.session); })
			.catch(error => fail(error.message)).finally(() => setBusy(false));
	}, [web]);

	async function configure(enable: boolean) {
		if (busy || busyRef.current) return;
		busyRef.current = true;
		setBusy(true);
		try {
			if (!enable) {
				if (session) await post({ action: "disconnect" }, session);
				connection.current?.stop();
				localStorage.removeItem(sessionKey);
				setSession(null);
				setStatus(offline);
			} else {
				const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
				const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
				const grant = await post<{ url: string; state: string }>({ action: "connect", challenge });
				sessionStorage.setItem(grantKey, JSON.stringify({ state: grant.state, verifier }));
				location.assign(grant.url);
			}
		} catch (error) { setStatus({ connected: false, failed: true, message: error instanceof Error ? error.message : "Não foi possível conectar ao Discord." }); }
		finally { busyRef.current = false; setBusy(false); }
	}
	return { ...status, enabled: Boolean(session), busy, health, available: health === "up" || Boolean(session), publish, configure,
		retry: () => { if (connection.current) connection.current.retry(); else setAttempt(n => n + 1); } };
}
