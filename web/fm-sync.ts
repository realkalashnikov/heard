import { useSyncExternalStore } from "react";
import { type Account, fm } from "./scrobbles";

// A fixed upper timestamp keeps pagination stable while new scrobbles arrive.
export type Ledger = {
	from: number;
	to: number;
	nextPage: number;
	pages: number;
	days: Record<string, number>;
	hours: number[];
	weekdays: number[];
};

export type HistorySyncSnapshot = {
	user: string;
	ledger: Ledger;
	running: boolean;
	error: string;
};

const fresh = (): Ledger => ({
	from: 0,
	to: Math.floor(Date.now() / 1000) - 1,
	nextPage: 1,
	pages: 1,
	days: {},
	hours: Array(24).fill(0),
	weekdays: Array(7).fill(0),
});

const keyFor = (user: string) => `heard:history-v1:${user.toLowerCase()}`;

export function dateKey(date: Date) {
	return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function readLedger(user: string): Ledger {
	try {
		const raw = JSON.parse(localStorage.getItem(keyFor(user)) ?? "null");
		if (!raw || typeof raw !== "object") return fresh();
		return {
			...fresh(),
			...raw,
			hours:
				Array.isArray(raw.hours) && raw.hours.length === 24
					? raw.hours
					: Array(24).fill(0),
			weekdays:
				Array.isArray(raw.weekdays) && raw.weekdays.length === 7
					? raw.weekdays
					: Array(7).fill(0),
		};
	} catch {
		return fresh();
	}
}

const listeners = new Set<() => void>();
const snapshots = new Map<string, HistorySyncSnapshot>();
const activeJobs = new Map<string, { cancelled: boolean }>();

function emit() {
	for (const fn of listeners) fn();
}

function getSnapshot(user: string): HistorySyncSnapshot {
	const id = user.toLowerCase();
	let snap = snapshots.get(id);
	if (!snap) {
		snap = {
			user: id,
			ledger: readLedger(user),
			running: false,
			error: "",
		};
		snapshots.set(id, snap);
	}
	return snap;
}

function setSnapshot(user: string, next: Partial<HistorySyncSnapshot>) {
	const id = user.toLowerCase();
	const prev = getSnapshot(user);
	snapshots.set(id, { ...prev, ...next });
	emit();
}

export function pauseHistorySync(user: string) {
	const id = user.toLowerCase();
	const job = activeJobs.get(id);
	if (job) {
		job.cancelled = true;
		activeJobs.delete(id);
	}
	setSnapshot(user, { running: false });
}

/**
 * Runs paginated Last.fm history import in background across all app views.
 * If already caught up and `force` is false, skips redundant fetches when synced within the last 10 minutes.
 */
export async function startHistorySync(
	account: Account,
	opts: { force?: boolean } = {},
) {
	const id = account.user.toLowerCase();
	if (activeJobs.has(id)) return;

	let cursor = readLedger(account.user);
	const nowSec = Math.floor(Date.now() / 1000) - 1;
	const alreadyCaughtUp = cursor.nextPage > cursor.pages;
	if (alreadyCaughtUp) {
		if (!opts.force && nowSec - cursor.to < 600) {
			setSnapshot(account.user, { ledger: cursor, running: false, error: "" });
			return;
		}
		cursor = {
			...cursor,
			from: cursor.to + 1,
			to: nowSec,
			nextPage: 1,
			pages: 1,
		};
	}

	const job = { cancelled: false };
	activeJobs.set(id, job);
	setSnapshot(account.user, { ledger: cursor, running: true, error: "" });

	try {
		while (
			!job.cancelled &&
			cursor.from <= cursor.to &&
			cursor.nextPage <= cursor.pages
		) {
			const { data } = await fm<{
				data: {
					recenttracks?: {
						track?:
							| { date?: { uts: string } }
							| { date?: { uts: string } }[];
						"@attr"?: { totalPages?: string };
					};
				};
			}>(
				{
					action: "read",
					method: "user.getRecentTracks",
					limit: 200,
					page: cursor.nextPage,
					to: cursor.to,
					...(cursor.from ? { from: cursor.from } : {}),
				},
				account,
			);
			if (job.cancelled) return;
			const raw = data.recenttracks?.track;
			const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
			const days = { ...cursor.days };
			const hours = [...cursor.hours];
			const weekdays = [...cursor.weekdays];
			for (const row of rows) {
				const time = Number(row.date?.uts);
				if (!Number.isFinite(time) || time < cursor.from || time > cursor.to)
					continue;
				const date = new Date(time * 1000);
				const day = dateKey(date);
				days[day] = (days[day] ?? 0) + 1;
				hours[date.getHours()] = (hours[date.getHours()] ?? 0) + 1;
				weekdays[date.getDay()] = (weekdays[date.getDay()] ?? 0) + 1;
			}
			const pages = Number(data.recenttracks?.["@attr"]?.totalPages ?? 0);
			cursor = {
				...cursor,
				days,
				hours,
				weekdays,
				nextPage: cursor.nextPage + 1,
				pages,
			};
			localStorage.setItem(keyFor(account.user), JSON.stringify(cursor));
			setSnapshot(account.user, { ledger: cursor });
			if (cursor.nextPage <= cursor.pages) {
				await new Promise((resolve) => setTimeout(resolve, 400));
			}
		}
	} catch (e) {
		if (!job.cancelled) {
			setSnapshot(account.user, {
				error:
					e instanceof Error
						? e.message
						: "Não foi possível importar o histórico.",
			});
		}
	} finally {
		if (activeJobs.get(id) === job) activeJobs.delete(id);
		setSnapshot(account.user, { running: false });
	}
}

export function useHistorySync(account: Account) {
	return useSyncExternalStore(
		(cb) => {
			listeners.add(cb);
			return () => listeners.delete(cb);
		},
		() => getSnapshot(account.user),
	);
}
