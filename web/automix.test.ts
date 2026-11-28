import { expect, test } from "bun:test";
import {
	camelotCompatibility,
	DEFAULT_MODEL,
	extractTrackFeatures,
	forwardProbs,
	MIX_STYLES,
	parseAutomixModel,
	planMixLocal,
} from "./automix";

test("automix-v3 TS forwardProbs matches Colab PyTorch T4 parity vector", () => {
	const parsed = parseAutomixModel(DEFAULT_MODEL);
	expect(parsed).not.toBeNull();
	const expected = parsed?.meta?.parity_sigmoid ?? [];
	expect(expected.length).toBe(9);

	const seq: number[][] = Array.from({ length: 10 }, (_, r) =>
		Array.from({ length: 16 }, (_, c) => {
			const idx = r * 16 + c;
			return 0.05 + (0.9 * idx) / 159;
		}),
	);
	const glob = Array.from({ length: 12 }, (_, i) => 0.1 + (0.8 * i) / 11);

	const got = forwardProbs(DEFAULT_MODEL.weights, seq, glob);
	for (let i = 0; i < 9; i++) {
		expect(Math.abs(got[i] - expected[i])).toBeLessThan(1e-4);
	}
});

test("extractTrackFeatures and planMixLocal produce bounded multi-style plans", () => {
	const sr = 22050;
	const len = sr * 8;
	const wavA = new Float32Array(len);
	const wavB = new Float32Array(len);
	for (let i = 0; i < len; i++) {
		const t = i / sr;
		const beat = Math.sin(2 * Math.PI * 2 * t) > 0.7 ? 1 : 0.2;
		wavA[i] = 0.4 * Math.sin(2 * Math.PI * 110 * t) * beat;
		wavB[i] = 0.4 * Math.sin(2 * Math.PI * 165 * t) * beat;
	}
	const featA = extractTrackFeatures(wavA, sr, "tail");
	const featB = extractTrackFeatures(wavB, sr, "head");
	expect(featA.chroma.length).toBe(12);
	expect(featA.bpm).toBeGreaterThanOrEqual(65);
	expect(featA.bpm).toBeLessThanOrEqual(185);

	const plan = planMixLocal(featA, featB);
	expect(MIX_STYLES).toContain(plan.style);
	expect(plan.seconds).toBeGreaterThanOrEqual(2.5);
	expect(plan.seconds).toBeLessThanOrEqual(10);
	expect(plan.style_scores.length).toBe(7);
	expect(plan.seq.length).toBe(10);
	expect(plan.glob.length).toBe(12);
});

test("camelotCompatibility rewards identical/relative/fifth keys and penalizes tritone clash", () => {
	const cMaj = [1, 0, 0.4, 0, 0.8, 0.3, 0, 0.9, 0, 0.2, 0, 0.3];
	const aMin = [0.6, 0, 0.3, 0, 0.8, 0.2, 0, 0.4, 0, 1, 0, 0.3];
	const gMaj = [0.4, 0, 0.8, 0, 0.2, 0, 0.3, 1, 0, 0.3, 0, 0.8];
	const fsMaj = [0, 0.8, 0, 0.3, 0, 0.3, 1, 0, 0.4, 0, 0.8, 0.2];
	expect(camelotCompatibility(cMaj, cMaj)).toBe(1);
	expect(camelotCompatibility(cMaj, aMin)).toBe(1);
	expect(camelotCompatibility(cMaj, gMaj)).toBeGreaterThanOrEqual(0.9);
	expect(camelotCompatibility(cMaj, fsMaj)).toBeLessThan(0.3);
});
