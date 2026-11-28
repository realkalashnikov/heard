import type { Entry } from "../packages/core/src/catalog";
import { scheduleProfilePush, SYNC_KEYS } from "./sync";

const SYNC_SET = new Set<string>(SYNC_KEYS);

export function readPreference<T>(key: string, fallback: T): T {
	try {
		return (
			JSON.parse(localStorage.getItem(`heard:${key}`) ?? "null") ?? fallback
		);
	} catch {
		return fallback;
	}
}
export type PlayRecord = {
	entry: Entry;
	plays: number;
	lastAt: number;
};

export function readRecentPlays(): PlayRecord[] {
	const raw = readPreference<PlayRecord[]>("recent-plays", []);
	return Array.isArray(raw) ? raw.filter((r) => r?.entry?.id) : [];
}

export function recordListen(entry: Entry): PlayRecord[] {
	if (entry.kind !== "song") return readRecentPlays();
	const current = readRecentPlays();
	const existing = current.find((r) => r.entry.id === entry.id);
	const next: PlayRecord[] = [
		{
			entry,
			plays: (existing?.plays ?? 0) + 1,
			lastAt: Date.now(),
		},
		...current.filter((r) => r.entry.id !== entry.id),
	].slice(0, 30);
	remember("recent-plays", next);
	return next;
}

export function remember(key: string, value: unknown) {
	try {
		localStorage.setItem(`heard:${key}`, JSON.stringify(value));
		if (SYNC_SET.has(key)) scheduleProfilePush();
	} catch {
		/* private browsing */
	}
}

type Recording = { entry: Entry; file: File; artwork?: Blob };
let connection: Promise<IDBDatabase> | undefined;
function database() {
	connection ??= new Promise<IDBDatabase>((resolve, reject) => {
		const open = indexedDB.open("heard-library", 1);
		open.onupgradeneeded = () =>
			open.result.createObjectStore("recordings", { keyPath: "entry.id" });
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	}).catch((error) => {
		connection = undefined;
		throw error;
	});
	return connection;
}
const covers = new Map<string, string>();
function withCover({ entry, artwork }: Recording) {
	if (artwork && !covers.has(entry.id))
		covers.set(entry.id, URL.createObjectURL(artwork));
	return { ...entry, cover: covers.get(entry.id) };
}
export async function localLibrary(): Promise<Entry[]> {
	const db = await database();
	return new Promise((resolve, reject) => {
		const rows = db
			.transaction("recordings")
			.objectStore("recordings")
			.openCursor();
		const entries: Entry[] = [];
		rows.onsuccess = () => {
			if (!rows.result) return resolve(entries);
			entries.push(withCover(rows.result.value));
			rows.result.continue();
		};
		rows.onerror = () => reject(rows.error);
	});
}
export async function localFile(id: string): Promise<File> {
	const db = await database();
	return new Promise((resolve, reject) => {
		const req = db.transaction("recordings").objectStore("recordings").get(id);
		req.onsuccess = () =>
			req.result
				? resolve(req.result.file)
				: reject(new Error("Arquivo ausente na biblioteca."));
		req.onerror = () => reject(req.error);
	});
}
export async function importFile(file: File): Promise<Entry> {
	const { parseBlob } = await import("music-metadata");
	const metadata = await parseBlob(file, { duration: true }).catch(
		() => undefined,
	);
	if (!metadata && !file.type.startsWith("audio/"))
		throw new Error("Formato de áudio não reconhecido.");
	const tags = metadata?.common;
	const image = tags?.picture?.find((x) =>
		["image/jpeg", "image/png", "image/webp"].includes(x.format),
	);
	const artwork = image
		? new Blob([new Uint8Array(image.data)], { type: image.format })
		: undefined;
	const entry: Entry = {
		kind: "song",
		source: "local",
		id: crypto.randomUUID(),
		title: tags?.title || file.name.replace(/\.[^.]+$/, ""),
		artist: tags?.artist ?? "",
		album: tags?.album,
		seconds: Math.round(metadata?.format.duration ?? 0),
	};
	const db = await database();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction("recordings", "readwrite");
		tx.objectStore("recordings").add({ entry, file, artwork });
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
		tx.onerror = () => reject(tx.error);
	});
	return withCover({ entry, file, artwork });
}
