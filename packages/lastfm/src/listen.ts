export function qualifies(duration: number, listened: number) {
	return (
		Number.isFinite(duration) &&
		duration > 30 &&
		listened >= Math.min(duration / 2, 240)
	);
}

export type Sample = { time: number; position: number; playing: boolean };
export function heardSince(previous: Sample | undefined, sample: Sample) {
	if (!previous?.playing) return 0;
	const wall = Math.max(0, (sample.time - previous.time) / 1000);
	const media = sample.position - previous.position;
	// Count only continuous forward playback. Seeking cannot complete a scrobble.
	return media > 0 && Math.abs(wall - media) <= 1.2 ? Math.min(wall, media) : 0;
}
