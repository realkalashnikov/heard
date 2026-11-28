import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";

const STORE_PATH = resolve(process.cwd(), ".heard-profile.json");
const MAX_BODY = 512 * 1024; // 512 KB cap for preferences + favorites

type StoredProfile = {
	updatedAt: number;
	data: Record<string, unknown>;
};

function isLoopback(req: IncomingMessage): boolean {
	const addr = req.socket.remoteAddress ?? "";
	return (
		addr === "127.0.0.1" ||
		addr === "::1" ||
		addr === "::ffff:127.0.0.1" ||
		addr === ""
	);
}

function readStored(): StoredProfile {
	if (!existsSync(STORE_PATH)) return { updatedAt: 0, data: {} };
	try {
		const parsed = JSON.parse(readFileSync(STORE_PATH, "utf8")) as Partial<StoredProfile>;
		if (parsed && typeof parsed === "object" && parsed.data && typeof parsed.data === "object") {
			return {
				updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
				data: parsed.data as Record<string, unknown>,
			};
		}
	} catch {
		/* ignore malformed profile file */
	}
	return { updatedAt: 0, data: {} };
}

function writeStored(profile: StoredProfile) {
	const tmp = `${STORE_PATH}.tmp`;
	writeFileSync(tmp, JSON.stringify(profile, null, 2), "utf8");
	renameSync(tmp, STORE_PATH);
}

function readBody(req: IncomingMessage): Promise<string> {
	return new Promise((resolveBody, reject) => {
		const chunks: Buffer[] = [];
		let size = 0;
		req.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BODY) {
				reject(new Error("Payload muito grande."));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolveBody(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

// Local-only profile sync between browser (127.0.0.1) and Windows Tauri desktop app.
// ponytail: upgrade to Supabase Auth + Postgres row-level sync if cloud multi-device sync is requested later.
export async function profileHandler(req: IncomingMessage, res: ServerResponse) {
	res.setHeader("Content-Type", "application/json");
	if (!isLoopback(req)) {
		res.statusCode = 403;
		res.end(JSON.stringify({ error: "Sincronização local restrita a localhost." }));
		return;
	}
	if (req.method === "GET") {
		res.statusCode = 200;
		res.end(JSON.stringify(readStored()));
		return;
	}
	if (req.method === "POST") {
		try {
			const raw = await readBody(req);
			const body = JSON.parse(raw) as Partial<StoredProfile>;
			if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) {
				res.statusCode = 400;
				res.end(JSON.stringify({ error: "Perfil inválido." }));
				return;
			}
			const current = readStored();
			const next: StoredProfile = {
				updatedAt: Math.max(Date.now(), typeof body.updatedAt === "number" ? body.updatedAt : 0),
				data: { ...current.data, ...body.data },
			};
			writeStored(next);
			res.statusCode = 200;
			res.end(JSON.stringify(next));
		} catch (error) {
			res.statusCode = 400;
			res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Erro ao salvar perfil." }));
		}
		return;
	}
	res.statusCode = 405;
	res.end(JSON.stringify({ error: "Método não permitido." }));
}
