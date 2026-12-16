import { expect, test } from "bun:test";
import { hasVideoChoice } from "./youtube-fallback";

test("a video choice lasts through local midnight only in the tab that granted it", () => {
	const evening = new Date(2026, 11, 31, 23, 59).toDateString();
	const morning = new Date(2027, 0, 1, 0, 1).toDateString();
	expect(hasVideoChoice(null, null, evening)).toBe(false);
	expect(hasVideoChoice(null, evening, evening)).toBe(true);
	expect(hasVideoChoice(null, evening, morning)).toBe(false);
	expect(hasVideoChoice(evening, evening, morning)).toBe(true);
	expect(hasVideoChoice(evening, null, morning)).toBe(true);
	expect(hasVideoChoice(evening, "off", morning)).toBe(false);
	expect(hasVideoChoice("invalid", "invalid", morning)).toBe(false);
});
