import type { Entry } from "../packages/core/src/catalog";
import { backend } from "./music";

export type Account = { user: string; session: string };
export type Scrobble = {
	id: string;
	user: string;
	track: string;
	artist: string;
	album?: string;
	duration: number;
	timestamp: number;
};
export async function fm<T>(
	data: Record<string, unknown>,
	account?: Account,
): Promise<T> {
	const response = await fetch(`${backend}/api/lastfm`, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			...(account ? { Authorization: `Bearer ${account.session}` } : {}),
		},
		body: JSON.stringify(data),
		signal: AbortSignal.timeout(18000),
	});
	const result = await response.json();
	if (!response.ok) throw new Error(result.error || "Last.fm indisponível.");
	return result as T;
}
export function songFields(entry: Entry, duration = entry.seconds) {
	return {
		track: entry.title,
		artist: entry.artist,
		album: entry.album,
		duration,
	};
}

let connection: Promise<IDBDatabase> | undefined;
async function store() {
	connection ??= new Promise<IDBDatabase>((resolve, reject) => {
		const open = indexedDB.open("heard-scrobbles", 1);
		open.onupgradeneeded = () =>
			open.result
				.createObjectStore("queue", { keyPath: "id" })
				.createIndex("byUser", "user");
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error);
	}).catch((error) => {
		connection = undefined;
		throw error;
	});
	return connection;
}
async function edit(work: (store: IDBObjectStore) => void) {
	const db = await store();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction("queue", "readwrite");
		work(tx.objectStore("queue"));
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error);
		tx.onerror = () => reject(tx.error);
	});
}
export function enqueue(row: Scrobble) {
	return edit((s) => s.put(row));
}
async function pending(user: string) {
	const db = await store();
	return new Promise<Scrobble[]>((resolve, reject) => {
		const req = db
			.transaction("queue")
			.objectStore("queue")
			.index("byUser")
			.getAll(user);
		req.onsuccess = () =>
			resolve(
				(req.result as Scrobble[]).sort((a, b) => a.timestamp - b.timestamp),
			);
		req.onerror = () => reject(req.error);
	});
}
const working = new Set<string>();
export async function flush(account: Account) {
	if (working.has(account.user)) return;
	working.add(account.user);
	async function run() {
		let rows = await pending(account.user);
		let ignored = 0;
		while (rows.length) {
			const batch = rows.slice(0, 50);
			const result = await fm<{ accepted: number; ignored: number }>(
				{ action: "scrobble", rows: batch },
				account,
			);
			if (result.accepted + result.ignored !== batch.length)
				throw new Error("O Last.fm não confirmou o lote.");
			ignored += result.ignored;
			await edit((s) => {
				for (const row of batch) s.delete(row.id);
			});
			rows = rows.slice(batch.length);
		}
		return ignored;
	}
	try {
		return navigator.locks
			? await navigator.locks.request(`heard:scrobbles:${account.user}`, run)
			: await run();
	} finally {
		working.delete(account.user);
	}
}
