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

// ponytail: in-memory Map fits localhost/LAN and single-instance hosts; swap to Supabase Realtime or Redis for multi-region serverless scale.
const rooms = new Map<string, JamRoom>();
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const MEMBER_TTL_MS = 45_000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode(): string {
	for (let attempt = 0; attempt < 20; attempt++) {
		let out = "";
		for (let i = 0; i < 6; i++) {
			out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
		}
		if (!rooms.has(out)) return out;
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

function pruneRooms(now = Date.now()) {
	for (const [code, room] of rooms) {
		room.members = room.members.filter((m) => now - m.lastSeen < MEMBER_TTL_MS);
		if (
			room.members.length > 0 &&
			!room.members.some((m) => m.id === room.hostId)
		) {
			room.hostId = room.members[0].id;
		}
		if (now - room.updatedAt > ROOM_TTL_MS && room.members.length === 0) {
			rooms.delete(code);
		}
	}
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
	pruneRooms(now);
	const url = new URL(req.url ?? "/", "http://localhost");

	if (req.method === "GET") {
		const code = cleanText(url.searchParams.get("code"), 12).toUpperCase();
		const memberId = cleanText(url.searchParams.get("memberId"), 64);
		const name = cleanText(url.searchParams.get("name"), 40);
		const avatar = cleanAvatar(url.searchParams.get("avatar"));
		const room = rooms.get(code);
		if (!room) {
			return sendJson(res, 404, { error: "Sala não encontrada." });
		}
		if (memberId) upsertMember(room, memberId, name, avatar, now);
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
		const code = makeCode();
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
		rooms.set(code, room);
		return sendJson(res, 200, { room, serverTime: now });
	}

	const code = cleanText(body.code, 12).toUpperCase();
	const room = rooms.get(code);
	if (!room) {
		return sendJson(res, 404, { error: "Sala não encontrada." });
	}

	if (action === "join") {
		upsertMember(room, memberId, name, avatar, now);
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (action === "leave") {
		room.members = room.members.filter((m) => m.id !== memberId);
		if (room.hostId === memberId && room.members.length > 0) {
			room.hostId = room.members[0].id;
		}
		if (room.members.length === 0) rooms.delete(code);
		return sendJson(res, 200, { ok: true });
	}

	upsertMember(room, memberId, name, avatar, now);

	if (action === "sync") {
		if (room.hostId !== memberId) {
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
		return sendJson(res, 200, { room, serverTime: now });
	}

	if (action === "enqueue") {
		const entry = cleanEntry(body.track);
		if (!entry) return sendJson(res, 400, { error: "Faixa inválida." });
		if (!room.queue.some((item) => item.id === entry.id)) {
			room.queue = [...room.queue, entry].slice(0, 25);
			room.updatedAt = now;
		}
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
		return sendJson(res, 200, { room, serverTime: now });
	}

	return sendJson(res, 400, { error: "Ação desconhecida." });
}
