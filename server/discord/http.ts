import type { IncomingMessage, ServerResponse } from "node:http";
import { allowedOrigin, callback, encryptionKey, exchange, PresenceError, readGrant, returnPage, startAuthorization } from "./auth.js";
import { sdkAvailable } from "./runtime.js";
import { createSession, forgetSession } from "./sessions.js";

async function available() {
	try { encryptionKey(); } catch { return false; }
	return Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL) && await sdkAvailable();
}

export async function discordHandler(req: IncomingMessage, res: ServerResponse) {
	res.setHeader("Cache-Control", "no-store");
	res.setHeader("Referrer-Policy", "no-referrer");
	res.setHeader("X-Content-Type-Options", "nosniff");
	res.setHeader("Vary", "Origin");
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	const origin = req.headers.origin || "";
	try {
		const query = new URL(req.url || "/", callback()).searchParams;
		if (req.method === "GET" && query.has("state")) {
			// Return only to the frontend that created this grant. No Discord tokens in redirects.
			const state = query.get("state") || "";
			const target = new URL(returnPage(readGrant(state).origin));
			const hash = new URLSearchParams({ discord: state });
			if (query.has("error")) hash.set("cancel", "1"); else hash.set("code", query.get("code") || "");
			target.hash = hash.toString();
			res.writeHead(303, { Location: target.href }).end();
			return;
		}
		if (origin && !allowedOrigin(origin)) throw new PresenceError(403, "Origem do player desconhecida.");
		if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
		if (req.method === "OPTIONS") {
			res.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization" }).end();
			return;
		}
		if (req.method === "GET") { res.end(JSON.stringify({ available: await available() })); return; }
		if (req.method !== "POST") throw new PresenceError(405, "Método inválido.");
		if (!allowedOrigin(origin) || !req.headers["content-type"]?.startsWith("application/json")) throw new PresenceError(403, "Pedido inválido.");
		let body = "";
		for await (const chunk of req) {
			body += chunk.toString();
			if (body.length > 6000) throw new PresenceError(413, "Pedido muito grande.");
		}
		let input: Record<string, unknown>;
		try { input = JSON.parse(body); } catch { throw new PresenceError(400, "Pedido inválido."); }
		if (!input || typeof input !== "object") throw new PresenceError(400, "Pedido inválido.");
		if (input.action === "disconnect") {
			await forgetSession(origin, (req.headers.authorization || "").replace(/^Bearer /, ""));
			res.end("{}");
			return;
		}
		if (!await available()) throw new PresenceError(503, "O serviço de presença ainda não está pronto neste servidor.");
		if (input.action === "connect") { res.end(JSON.stringify(startAuthorization(origin, String(input.challenge || "")))); return; }
		if (input.action === "confirm") {
			const tokens = await exchange(origin, String(input.state || ""), String(input.verifier || ""), String(input.code || ""));
			res.end(JSON.stringify(await createSession(origin, tokens)));
			return;
		}
		throw new PresenceError(400, "Pedido desconhecido.");
	} catch (error) {
		res.writeHead(error instanceof PresenceError ? error.status : 503).end(JSON.stringify({
			error: error instanceof PresenceError ? error.message : "O serviço de presença não respondeu. Tente novamente.",
		}));
	}
}
