export const SPONSOR_CATEGORIES = [
	"sponsor",
	"selfpromo",
	"music_offtopic",
	"intro",
	"outro",
	"interaction",
	"preview",
] as const;

export type SponsorCategory = (typeof SPONSOR_CATEGORIES)[number];

export const DEFAULT_SPONSOR_CATEGORIES: SponsorCategory[] = [
	"sponsor",
	"selfpromo",
	"music_offtopic",
	"intro",
	"outro",
];

export const SPONSOR_CATEGORY_LABELS: Record<SponsorCategory, string> = {
	sponsor: "Patrocinadores",
	selfpromo: "Autopromoção",
	music_offtopic: "Trechos não musicais",
	intro: "Introdução",
	outro: "Encerramento",
	interaction: "Lembretes",
	preview: "Prévias",
};

export type SponsorSegment = { start: number; end: number; category: string };

export function parseSponsorSegments(
	value: unknown,
	duration: number,
	categories: readonly string[] = DEFAULT_SPONSOR_CATEGORIES,
): SponsorSegment[] {
	if (!Array.isArray(value) || !Number.isFinite(duration) || duration <= 0)
		return [];
	const allowed = new Set(categories);
	const segments = value.flatMap((item): SponsorSegment[] => {
		if (!item || typeof item !== "object") return [];
		const row = item as {
			segment?: unknown;
			category?: unknown;
			actionType?: unknown;
		};
		const category = String(row.category ?? "");
		if (
			!allowed.has(category) ||
			row.actionType !== "skip" ||
			!Array.isArray(row.segment) ||
			row.segment.length !== 2
		)
			return [];
		const [start, end] = row.segment;
		if (
			typeof start !== "number" ||
			typeof end !== "number" ||
			!Number.isFinite(start) ||
			!Number.isFinite(end) ||
			start < 0 ||
			end <= start ||
			start >= duration ||
			end > duration + 5
		)
			return [];
		return [{ start, end: Math.min(end, duration), category }];
	});
	return segments.sort((a, b) => a.start - b.start);
}

export function nextSponsorSkip(
	segments: readonly SponsorSegment[],
	position: number,
	skipped: ReadonlySet<number>,
): { index: number; segment: SponsorSegment } | undefined {
	const index = segments.findIndex(
		(segment, i) =>
			!skipped.has(i) &&
			position >= segment.start &&
			position < segment.end - 0.15,
	);
	return index >= 0 ? { index, segment: segments[index] } : undefined;
}
