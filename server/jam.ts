import { neon } from "@neondatabase/serverless";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Entry } from "../packages/core/src/catalog.js";

export type JamMember = {
	id: string;
	name: string;
	avatar?: string;
	lastSeen: number;
};

export type JamKaraokeScore = {
	memberId: string;
	name: string;
	avatar?: string;
	trackId: string;
	trackTitle: string;
	score: number;
	grade: string;
	combo: number;
	updatedAt: number;
};

export type JamRoom = {
	code: string;
	hostId: string;
	track: Entry | null;
	position: number;
	playing: boolean;
	updatedAt: number;
	members: JamMember[];
	queue: Entry[];
	scores: JamKaraokeScore[];
	createdAt: number;
};

const memRooms = new Map<string, JamRoom>();
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const MEMBER_TTL_MS = 45_000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

let schemaReady: Promise<void> | null = null;
let lastPruneMs = 0;

function dbUrl(): string | undefined {
	return (
		process.env.DATABASE_URL?.trim() ||
		process.env.POSTGRES_URL?.trim() ||
		undefined
	);
}

function getSql() {
	const url = dbUrl();
	return url ? neon(url) : null;
}

async function ensureSchema() {
	const sql = getSql();
	if (!sql) return null;
	schemaReady ??= sql`
		CREATE TABLE IF NOT EXISTS jam_rooms (
			code TEXT PRIMARY KEY,
			state JSONB NOT NULL,
			updated_at BIGINT NOT NULL
		)
	`
		.then(() => undefined)
		.catch((err) => {
			schemaReady = null;
			throw err;
		});
	await schemaReady;
	return sql;
}

function pruneRoomMembers(room: JamRoom, now: number): boolean {
	room.members = room.members.filter((m) => now - m.lastSeen < MEMBER_TTL_MS);
	if (
		room.members.length > 0 &&
		!room.members.some((m) => m.id === room.hostId)
	) {
		room.hostId = room.members[0].id;
	}
	return now - room.updatedAt > ROOM_TTL_MS && room.members.length === 0;
}

async function loadRoom(code: string, now: number): Promise<JamRoom | null> {
	const sql = await ensureSchema();
	if (!sql) {
		const room = memRooms.get(code);
		if (!room) return null;
		if (pruneRoomMembers(room, now)) {
			memRooms.delete(code);
			return null;
		}
		return room;
	}
	const rows = await sql`SELECT state FROM jam_rooms WHERE code = ${code} LIMIT 1`;
	const raw = rows[0]?.state as JamRoom | undefined;
	if (!raw) return null;
	if (pruneRoomMembers(raw, now)) {
		await sql`DELETE FROM jam_rooms WHERE code = ${code}`;
		return null;
	}
	return raw;
}

async function saveRoom(room: JamRoom): Promise<void> {
	const sql = await ensureSchema();
	if (!sql) {
		memRooms.set(room.code, room);
		return;
	}
	const payload = JSON.stringify(room);
	await sql`
		INSERT INTO jam_rooms (code, state, updated_at)
		VALUES (${room.code}, ${payload}::jsonb, ${room.updatedAt})
		ON CONFLICT (code) DO UPDATE
		SET state = EXCLUDED.state, updated_at = EXCLUDED.updated_at
	`;
	if (Date.now() - lastPruneMs > 10 * 60 * 1000) {
		lastPruneMs = Date.now();
		const cutoff = Date.now() - ROOM_TTL_MS;
		await sql`DELETE FROM jam_rooms WHERE updated_at < ${cutoff}`.catch(
			() => {},
		);
	}
}

async function deleteRoom(code: string): Promise<void> {
	const sql = await ensureSchema();
	if (!sql) {
		memRooms.delete(code);
		return;
	}
	await sql`DELETE FROM jam_rooms WHERE code = ${code}`;
}

async function makeCode(now: number): Promise<string> {
	for (let attempt = 0; attempt < 10; attempt++) {
		let out = "";
		for (let i = 0; i < 6; i++) {
			out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
		}
		const exists = await loadRoom(out, now);
		if (!exists) return out;
	}
	return crypto.randomUUID().slice(0, 6).toUpperCase();
}

function cleanText(value: unknown, max = 48): string {
	return typeof value === "string"
		? value.replace(/[\r\n\t]+/g, " ").trim().slice(0, max)
		: "";
}

function cleanAvatar(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.startsWith("https://") && trimmed.length <= 320
		? trimmed
		: undefined;
}

function cleanEntry(value: unknown): Entry | null {
	if (!value || typeof value !== "object") return null;
	const e = value as Partial<Entry>;
	if (
		typeof e.id !== "string" ||
		!e.id ||
		typeof e.title !== "string" ||
		!e.title ||
		(e.source !== "youtube" && e.source !== "local")
	) {
		return null;
	}
	return {
		id: e.id.slice(0, 128),
		kind: e.kind === "artist" || e.kind === "album" ? e.kind : "song",
		title: e.title.slice(0, 180),
		artist: typeof e.artist === "string" ? e.artist.slice(0, 180) : "",
		seconds:
			typeof e.seconds === "number" && Number.isFinite(e.seconds)
				? Math.max(0, Math.round(e.seconds))
				: 0,
		cover: typeof e.cover === "string" ? e.cover.slice(0, 400) : undefined,
		album: typeof e.album === "string" ? e.album.slice(0, 180) : undefined,
		source: e.source,
	};
}

function upsertMember(
	room: JamRoom,
	id: string,
	name: string,
	avatar?: string,
	now = Date.now(),
) {
	const existing = room.members.find((m) => m.id === id);
	if (existing) {
		if (name) existing.name = name;
		if (avatar) existing.avatar = avatar;
		existing.lastSeen = now;
	} else if (room.members.length < 32) {
		room.members.push({
			id,
			name: name || "Ouvinte",
			avatar,
			lastSeen: now,
		});
	}
}

function setCors(req: IncomingMessage, res: ServerResponse) {
	const origin = req.headers.origin;
	res.setHeader("Access-Control-Allow-Origin", origin || "*");
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
	res.setHeader("Access-Control-Allow-Headers", "Content-Type");
	res.setHeader("Cache-Control", "no-store");
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		let body = "";
		req.on("data", (chunk: Buffer) => {
			body += chunk.toString("utf8");
			if (body.length > 64 * 1024) reject(new Error("Payload muito grande."));
		});
		req.on("end", () => {
			try {
				const parsed = JSON.parse(body || "{}");
				resolve(
					parsed && typeof parsed === "object"
						? (parsed as Record<string, unknown>)
						: {},
				);
			} catch {
				reject(new Error("JSON inválido."));
			}
		});
		req.on("error", reject);
	});
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
	res.statusCode = status;
	res.setHeader("Content-Type", "application/json; charset=utf-8");
	res.end(JSON.stringify(data));
}

export async function jamHandler(req: IncomingMessage, res: ServerResponse) {
	setCors(req, res);
	if (req.method === "OPTIONS") {
		res.statusCode = 204;
		res.end();
		return;
	}

	const now = Date.now();
	const url = new URL(req.url ?? "/", "http://localhost");

	if (req.method === "GET") {
		if (url.searchParams.get("health") === "1") {
			const hasDb = Boolean(dbUrl());
			if (hasDb) await ensureSchema();
			return sendJson(res, 200, {
				ok: true,
				storage: hasDb ? "neon" : "memory",
			});
		}
		const code = cleanText(url.searchParams.get("code"), 12).toUpperCase();
		const memberId = cleanText(url.searchParams.get("memberId"), 64);
		const name = cleanText(url.searchParams.get("name"), 40);
		const avatar = cleanAvatar(url.searchParams.get("avatar"));
		const room = await loadRoom(code, now);
		if (!room) {
			return sendJson(res, 404, { error: "Sala não encontrada." });
		}
		if (memberId) {
			upsertMember(room, memberId, name, avatar, now);
			await saveRoom(room);
		}
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (req.method !== "POST") {
		return sendJson(res, 405, { error: "Método não suportado." });
	}

	let body: Record<string, unknown>;
	try {
		body = await readJson(req);
	} catch (err) {
		return sendJson(res, 400, {
			error: err instanceof Error ? err.message : "Requisição inválida.",
		});
	}

	const action = cleanText(body.action, 24);
	const memberId = cleanText(body.memberId, 64);
	const name = cleanText(body.name, 40) || "Ouvinte";
	const avatar = cleanAvatar(body.avatar);
	if (!memberId) {
		return sendJson(res, 400, { error: "Identificador de membro ausente." });
	}

	if (action === "create") {
		const code = await makeCode(now);
		const track = cleanEntry(body.track);
		const room: JamRoom = {
			code,
			hostId: memberId,
			track,
			position:
				typeof body.position === "number" && Number.isFinite(body.position)
					? Math.max(0, body.position)
					: 0,
			playing: Boolean(body.playing),
			updatedAt: now,
			members: [{ id: memberId, name, avatar, lastSeen: now }],
			queue: [],
			scores: [],
			createdAt: now,
		};
		await saveRoom(room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	const code = cleanText(body.code, 12).toUpperCase();
	const room = await loadRoom(code, now);
	if (!room) {
		return sendJson(res, 404, { error: "Sala não encontrada." });
	}

	if (action === "join") {
		upsertMember(room, memberId, name, avatar, now);
		await saveRoom(room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (action === "leave") {
		room.members = room.members.filter((m) => m.id !== memberId);
		if (room.hostId === memberId && room.members.length > 0) {
			room.hostId = room.members[0].id;
		}
		if (room.members.length === 0) await deleteRoom(code);
		else await saveRoom(room);
		return sendJson(res, 200, { ok: true });
	}

	upsertMember(room, memberId, name, avatar, now);

	if (action === "sync") {
		if (room.hostId !== memberId) {
			await saveRoom(room);
			return sendJson(res, 200, { room, serverTime: now });
		}
		if (body.track !== undefined) {
			room.track = cleanEntry(body.track);
		}
		if (typeof body.position === "number" && Number.isFinite(body.position)) {
			room.position = Math.max(0, body.position);
		}
		if (typeof body.playing === "boolean") {
			room.playing = body.playing;
		}
		if (Array.isArray(body.queue)) {
			room.queue = body.queue
				.map(cleanEntry)
				.filter((x): x is Entry => x !== null)
				.slice(0, 25);
		}
		room.updatedAt = now;
		await saveRoom(room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (action === "enqueue") {
		const entry = cleanEntry(body.track);
		if (!entry) return sendJson(res, 400, { error: "Faixa inválida." });
		if (!room.queue.some((item) => item.id === entry.id)) {
			room.queue = [...room.queue, entry].slice(0, 25);
			room.updatedAt = now;
		}
		await saveRoom(room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (action === "score") {
		const trackId = cleanText(body.trackId, 128);
		const trackTitle = cleanText(body.trackTitle, 120);
		const score =
			typeof body.score === "number" && Number.isFinite(body.score)
				? Math.max(0, Math.min(10_000, Math.round(body.score)))
				: 0;
		const combo =
			typeof body.combo === "number" && Number.isFinite(body.combo)
				? Math.max(0, Math.min(999, Math.round(body.combo)))
				: 0;
		const grade = cleanText(body.grade, 4) || "C";
		if (!trackId) return sendJson(res, 400, { error: "Faixa ausente." });

		const existing = room.scores.find(
			(s) => s.memberId === memberId && s.trackId === trackId,
		);
		if (existing) {
			if (score >= existing.score) {
				existing.score = score;
				existing.grade = grade;
				existing.combo = Math.max(existing.combo, combo);
				existing.updatedAt = now;
			}
			existing.name = name;
			if (avatar) existing.avatar = avatar;
		} else {
			room.scores.push({
				memberId,
				name,
				avatar,
				trackId,
				trackTitle: trackTitle || "Faixa",
				score,
				grade,
				combo,
				updatedAt: now,
			});
		}
		room.scores.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
		room.scores = room.scores.slice(0, 30);
		await saveRoom(room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	return sendJson(res, 400, { error: "Ação desconhecida." });
}
