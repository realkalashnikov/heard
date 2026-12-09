import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { Activity } from "../../packages/discord/src/presence.js";
import { allowedOrigin, discordToken, PresenceError } from "./auth.js";
import { activityLine, startWorker } from "./runtime.js";
import { claimSession, heartbeatExpiry } from "./sessions.js";

type Lease = Awaited<ReturnType<typeof claimSession>>;

function serve(socket: WebSocket, origin: string) {
	let lease: Lease | undefined;
	let worker: ReturnType<typeof startWorker> | undefined;
	let authenticating = false, closed = false, sdkReady = false;
	let lastSeen = Date.now(), activityId = 0, activeLine = "clear\t0";
	let lastMaintenance = 0, refreshRequested = false;
	let maintenance: Promise<void> | undefined;
	const notify = (state: string, extra = {}) => {
		if (!closed && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ state, ...extra }));
	};
	function end(code: number, message: string) {
		if (!closed) socket.close(code, message);
		cleanup();
	}
	function cleanup() {
		if (closed) return;
		closed = true;
		clearInterval(clock);
		worker?.stop();
		const owned = lease;
		// If Discord has rotated the refresh token, finish saving it before relinquishing ownership.
		void Promise.resolve(maintenance).finally(() => owned?.release()).catch(() => {});
	}
	function fail(error: unknown) {
		if (closed) return;
		const status = error instanceof PresenceError ? error.status : 503;
		notify("error", { message: error instanceof PresenceError ? error.message : "A conexão de presença foi interrompida." });
		end(status === 401 ? 4401 : status === 409 ? 4409 : 1011, "Sessão de presença encerrada");
	}
	async function maintain(owned: Lease, initial: boolean) {
		if (!initial) await owned.renew();
		if (closed) return;
		let changed = false;
		if (refreshRequested || owned.tokens.expires - Date.now() < 60_000) {
			refreshRequested = false;
			try {
				const tokens = await discordToken(new URLSearchParams({ grant_type: "refresh_token", refresh_token: owned.tokens.refresh }), owned.tokens);
				if (!await owned.save(tokens)) throw new PresenceError(401, "Esta sessão foi encerrada.");
				owned.tokens = tokens;
				changed = true;
			} catch (error) {
				if (error instanceof PresenceError && error.status === 401) await owned.revoke();
				throw error;
			}
		}
		if (!closed && (initial || changed)) worker?.send(`token\t${owned.tokens.access}`);
	}
	function schedule(initial = false) {
		if (!lease || closed || maintenance) return;
		lastMaintenance = Date.now();
		maintenance = maintain(lease, initial).catch(fail).finally(() => { maintenance = undefined; });
	}
	function fromSdk(line: string) {
		if (closed) return;
		const [event, value, username] = line.split("\t");
		switch (event) {
			case "ready":
				sdkReady = true;
				notify("ready", { user: { display_name: value || username || "Discord", username: username || "" } });
				worker?.send(activeLine);
				break;
			case "refresh": refreshRequested = true; schedule(); break;
			case "connecting": sdkReady = false; notify("connecting"); break;
			case "closed": case "token-error": end(1011, "Discord desconectado"); break;
			case "accepted": case "rejected": case "idle":
				if (sdkReady && value === String(activityId)) notify(event, { id: activityId });
		}
	}
	async function authenticate(session: string) {
		const owned = await claimSession(origin, session);
		if (closed) { await owned.release(); return; }
		lease = owned;
		worker = startWorker(fromSdk, () => end(1011, "O cliente Discord foi encerrado"));
		notify("connecting", { heartbeatAck: true });
		schedule(true);
	}
	const clock = setInterval(() => {
		if (Date.now() - lastSeen > (lease ? heartbeatExpiry : 8000)) { end(1001, "Aba inativa"); return; }
		if (lease && (refreshRequested || Date.now() - lastMaintenance >= 30_000)) schedule();
	}, 2000);
	clock.unref();
	let windowStart = Date.now(), received = 0;
	socket.on("message", (data, binary) => {
		if (closed) return;
		if (Date.now() - windowStart >= 1000) { received = 0; windowStart = Date.now(); }
		if (binary || ++received > 12) { end(1008, "Limite de mensagens"); return; }
		try {
			const message = JSON.parse(data.toString());
			if (!authenticating && message.type === "hello") {
				authenticating = true;
				void authenticate(message.session).catch(fail);
			} else if (lease && message.type === "beat") {
				lastSeen = Date.now();
				notify("alive");
			} else if (lease && message.type === "activity" && Number.isSafeInteger(message.id) && message.id > activityId &&
				(message.activity === null || message.activity && typeof message.activity === "object")) {
				activeLine = activityLine(message.activity as Activity | null, message.id);
				activityId = message.id;
				lastSeen = Date.now();
				if (sdkReady) worker?.send(activeLine);
			} else end(1008, "Mensagem inválida");
		} catch { end(1008, "Mensagem inválida"); }
	});
	socket.once("close", cleanup);
	socket.once("error", cleanup);
}

export function attachPresence(server: Server) {
	const wss = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
	server.on("upgrade", (request, socket, head) => {
		if (request.url?.split("?")[0] !== "/api/discord") return;
		const origin = request.headers.origin || "";
		if (!allowedOrigin(origin) || wss.clients.size >= 32) { socket.destroy(); return; }
		wss.handleUpgrade(request, socket, head, ws => serve(ws, origin));
	});
	server.once("close", () => { for (const peer of wss.clients) peer.terminate(); wss.close(); });
}
