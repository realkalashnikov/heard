/** Detect a frozen clock from continuous observations. Pass null while progress isn't expected. */
export function watchMediaClock() {
	let previousPosition: number | null = null;
	let previousTime = 0;
	let stationarySince = 0;
	return (position: number | null, now: number) => {
		const continuous = now - previousTime <= 1500;
		previousTime = now;
		if (position === null || position !== previousPosition || !continuous) {
			previousPosition = position;
			stationarySince = now;
			return false;
		}
		// Fire once per stall. Time spent asleep or in a throttled tab is not a series of samples.
		if (now - stationarySince < 3000) return false;
		stationarySince = Infinity;
		return true;
	};
}
