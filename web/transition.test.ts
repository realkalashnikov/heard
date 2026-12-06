import { expect, test } from "bun:test";
import { buildEqualPowerCurve } from "./transition";

test("equal-power fade curves stay complementary and meet their endpoints", () => {
	const fadeIn = buildEqualPowerCurve("in", 0.8);
	const fadeOut = buildEqualPowerCurve("out", 0.8);

	expect(fadeIn[0]).toBe(0);
	expect(fadeIn.at(-1)).toBeCloseTo(0.8, 5);
	expect(fadeOut[0]).toBeCloseTo(0.8, 5);
	expect(fadeOut.at(-1)).toBeCloseTo(0, 5);
	for (let i = 0; i < fadeIn.length; i++) {
		expect(fadeIn[i] ** 2 + fadeOut[i] ** 2).toBeCloseTo(0.8 ** 2, 5);
	}
});
