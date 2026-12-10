import { expect, test } from "bun:test";
import { watchMediaClock } from "./media-clock";

test("a fully buffered stationary clock fires once, at zero or at a seek position", () => {
	const stalled = watchMediaClock();
	for (const [start, position] of [[0, 0], [5000, 51.25]]) {
		const detected = [];
		for (let elapsed = 0; elapsed <= 4500; elapsed += 250) {
			if (stalled(position, start + elapsed)) detected.push(elapsed);
		}
		expect(detected).toEqual([3000]);
	}
});

test("progress, pauses, buffering and timer interruptions reset the observation window", () => {
	const stalled = watchMediaClock();
	const observations: [number | null, number][] = [
		[4, 0], [4, 1000], [4, 2000], [4.1, 3000], [4.1, 4000], [4.1, 5000],
		[null, 6000], [4.1, 7000], [4.1, 8000], [4.1, 9000], [4.1, 18000], [4.1, 19000],
	];
	expect(observations.some(([position, now]) => stalled(position, now))).toBe(false);
});
