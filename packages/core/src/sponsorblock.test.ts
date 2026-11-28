import { expect, test } from "bun:test";
import { nextSponsorSkip, parseSponsorSegments } from "./sponsorblock";

test("accepts configured sponsor categories, clamps bounds, and orders them", () => {
	const payload = [
		{ segment: [40, 50], category: "sponsor", actionType: "skip" },
		{ segment: [2, 8], category: "selfpromo", actionType: "skip" },
		{ segment: [10, 20], category: "music_offtopic", actionType: "skip" },
		{ segment: [22, 27], category: "intro", actionType: "skip" },
		{ segment: [1, 7], category: "sponsor", actionType: "mute" },
		{ segment: [-1, 3], category: "sponsor", actionType: "skip" },
		{ segment: [59, 64], category: "sponsor", actionType: "skip" },
	];
	const result = parseSponsorSegments(payload, 60, [
		"sponsor",
		"selfpromo",
		"music_offtopic",
	]);
	expect(result.map(({ start, end, category }) => [start, end, category])).toEqual([
		[2, 8, "selfpromo"],
		[10, 20, "music_offtopic"],
		[40, 50, "sponsor"],
		[59, 60, "sponsor"],
	]);
	expect(parseSponsorSegments(payload, 0)).toEqual([]);
	expect(parseSponsorSegments({}, 60)).toEqual([]);
	expect(parseSponsorSegments([], Number.NaN)).toEqual([]);
});

test("nextSponsorSkip finds unskipped active segment", () => {
	const segments = [
		{ start: 5, end: 12, category: "music_offtopic" },
		{ start: 30, end: 40, category: "sponsor" },
	];
	const skipped = new Set<number>();
	expect(nextSponsorSkip(segments, 4.9, skipped)).toBeUndefined();
	expect(nextSponsorSkip(segments, 6.2, skipped)).toEqual({
		index: 0,
		segment: segments[0],
	});
	skipped.add(0);
	expect(nextSponsorSkip(segments, 6.2, skipped)).toBeUndefined();
	expect(nextSponsorSkip(segments, 35, skipped)?.index).toBe(1);
});
