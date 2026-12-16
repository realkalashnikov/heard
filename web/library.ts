import type { Entry } from "../packages/core/src/catalog";
import { isAtmosFile } from "./atmos";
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

type Recording = { entry: Entry; file: File; artwork?: Blob; formatChecked?: boolean };
export type ImportedPlaylist = { id: string; title: string; entries: Entry[]; importedAt: number };
let connection: Promise<IDBDatabase> | undefined;
function database() {
	connection ??= new Promise<IDBDatabase>((resolve, reject) => {
		const open = indexedDB.open("heard-library", 2);
		let blocked = false;
		open.onupgradeneeded = ({ oldVersion }) => {
			if (oldVersion < 1) open.result.createObjectStore("recordings", { keyPath: "entry.id" });
			open.result.createObjectStore("playlists", { keyPath: "id" });
		};
		open.onblocked = () => {
			blocked = true;
			reject(new Error("Feche as outras abas do Heard e tente novamente."));
		};
		open.onsuccess = () => {
			const db = open.result;
			if (blocked) {
				db.close();
				return;
			}
			db.onversionchange = db.onclose = () => {
				db.close();
				connection = undefined;
			};
			resolve(db);
		};
		open.onerror = () => reject(open.error);
	}).catch((error) => {
		connection = undefined;
		throw error;
	});
	return connection;
}

export async function importedPlaylists(): Promise<ImportedPlaylist[]> {
	const db = await database();
	return new Promise((resolve, reject) => {
		const request = db.transaction("playlists").objectStore("playlists").getAll();
		request.onsuccess = () => resolve(request.result.sort((a, b) => b.importedAt - a.importedAt));
		request.onerror = () => reject(request.error);
	});
}

export async function writePlaylist(playlist: ImportedPlaylist | string) {
	const db = await database();
	return new Promise<void>((resolve, reject) => {
		const tx = db.transaction("playlists", "readwrite");
		const store = tx.objectStore("playlists");
		if (typeof playlist === "string") store.delete(playlist);
		else {
			const existing = store.get(playlist.id);
			existing.onsuccess = () => {
				if (existing.result?.entries.length > playlist.entries.length) {
					reject(new Error('A Biblioteca já tem uma versão mais completa desta playlist. Ela foi mantida.'));
					return;
				}
				const entries = playlist.entries.map(entry => entry.source === 'local' ? { ...entry, cover: undefined } : entry);
				store.put({ ...playlist, entries });
			};
		}
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
	});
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
export async function localRecording(id: string): Promise<Recording | undefined> {
	const db = await database();
	return new Promise((resolve, reject) => {
		const req = db.transaction("recordings").objectStore("recordings").get(id);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}
export async function localFile(id: string): Promise<File> {
	const recording = await localRecording(id);
	if (!recording) throw new Error("Arquivo ausente na biblioteca.");
	return recording.file;
}

function bindingKey(id: string) { return `heard:catalog-file:${id}`; }

export function linkedFileId(id: string): string | null {
	try { return localStorage.getItem(bindingKey(id)); } catch { return null; }
}

export function unlinkFile(id: string) { localStorage.removeItem(bindingKey(id)); }

/** Link only after the file is committed; replacing a link doesn't delete the previous recording. */
export async function importFile(file: File, forTrack?: Entry): Promise<Entry> {
	const { parseBlob } = await import("music-metadata");
	const [metadata, atmos] = await Promise.all([
		parseBlob(file, { duration: true }).catch(() => undefined),
		isAtmosFile(file),
	]);
	if (!atmos && !metadata?.format.codec && !file.type.startsWith("audio/"))
		throw new Error("Formato de áudio não reconhecido.");
	if (forTrack && (forTrack.source !== 'youtube' || forTrack.kind !== 'song' || !/^[\w-]{11}$/.test(forTrack.id))) {
		throw new Error("Escolha uma gravação do catálogo.");
	}
	const duration = metadata?.format.duration;
	if (forTrack?.seconds && (!duration || Math.abs(duration - forTrack.seconds) > 3)) {
		throw new Error("A duração não corresponde à faixa. Escolha a mesma gravação completa.");
	}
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
		title: forTrack?.title || tags?.title || file.name.replace(/\.[^.]+$/, ""),
		artist: forTrack?.artist || tags?.artist || "",
		artists: forTrack?.artists ?? (forTrack?.artist ? undefined : tags?.artists?.map(name => ({ name }))),
		artistId: forTrack?.artistId,
		album: forTrack?.album || tags?.album,
		albumId: forTrack?.albumId,
		seconds: Math.round(duration ?? 0),
		audioFormat: atmos ? 'ec3-joc' : undefined,
	};
	const db = await database();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction("recordings", "readwrite");
		tx.objectStore("recordings").add({ entry, file, artwork, formatChecked: true });
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
		tx.onerror = () => reject(tx.error);
	});
	if (forTrack) localStorage.setItem(bindingKey(forTrack.id), entry.id);
	return withCover({ entry, file, artwork });
}
