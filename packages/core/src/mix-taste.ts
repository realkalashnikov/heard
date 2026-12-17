export type Taste = { id: string; group: number; seconds: number; bass: boolean; rating?: 0 | 1; saved: boolean; updated: number };

export function isTaste(value: unknown): value is Taste {
	if (!value || typeof value !== 'object') return false;
	const t = value as Taste;
	return Object.keys(t).every(k => ['id','group','seconds','bass','rating','saved','updated'].includes(k)) &&
		typeof t.id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(t.id) &&
		Number.isSafeInteger(t.group) && t.group >= 0 && t.group <= 0xffffffff &&
		Number.isFinite(t.seconds) && t.seconds > 0 && t.seconds <= 60 &&
		typeof t.bass === 'boolean' && typeof t.saved === 'boolean' &&
		(t.rating === undefined || t.rating === 0 || t.rating === 1) &&
		Number.isSafeInteger(t.updated) && t.updated > 0 && t.updated <= Date.now() + 300000;
}

export function tasteBias(rows: Taste[], group: number, seconds: number, bass: boolean) {
	let sum = 0, count = 0;
	for (const row of rows) {
		if (row.rating === undefined && !row.saved) continue;
		const similarity = Math.max(0, 1 - Math.abs(seconds - row.seconds) / Math.max(seconds, row.seconds));
		const match = similarity * (row.bass === bass ? 1 : .5);
		if (row.group === group && row.saved) return .15 * match;
		const weight = row.group === group ? 5 : 1;
		sum += weight * match * (row.rating === 0 ? -1 : 1);
		count += weight;
	}
	return .08 * sum / (count + 4);
}
