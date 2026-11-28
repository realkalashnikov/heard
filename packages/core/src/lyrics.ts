export type LyricLine = {
	time: number;
	text: string;
	translation?: string;
	words?: { start: number; end: number; text: string }[];
};
export type LyricsResult = {
	provider: string;
	lines: LyricLine[];
	plain?: string;
};

export function parseLrc(text: string): LyricLine[] {
	return text
		.split(/\r?\n/)
		.flatMap((row) => {
			const text = row.replace(/\[\d+:\d+(?:\.\d+)?\]/g, "").trim();
			return text
				? Array.from(row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g), (m) => ({
						time: Number(m[1]) * 60 + Number(m[2]),
						text,
					}))
				: [];
		})
		.sort((a, b) => a.time - b.time);
}

export function bestLyrics(results: (LyricsResult | null)[]) {
	const found = results.filter((r): r is LyricsResult => Boolean(r));
	return (
		found.find((r) => r.lines.some((line) => line.words?.length)) ??
		found.find((r) => r.lines.length) ??
		found.find((r) => r.plain) ??
		null
	);
}
