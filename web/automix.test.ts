import { expect, test } from "bun:test";
import {
	camelotCompatibility,
	DEFAULT_MODEL,
	extractTrackFeatures,
	forwardProbs,
	parseAutomixModel,
	planMixLocal,
	type TrackFeatures,
} from "./automix";
import { HZ } from "./automix-analysis";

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

test("normalized features alone cannot authorize a cut or a mix", () => {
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
	expect(plan).toMatchObject({ reason: "end", seconds: 0, cue_out: 0, cue_in: 0, bpm_match: false });
});

function beatTrack(bpm = 125, phase = 0) {
	const frames = 24 * HZ;
	const fill = (value: number) => Array<number>(frames).fill(value);
	const period = 60 * HZ / bpm;
	return {
		rms: fill(0.6), low: fill(0.52), mid: fill(0.3), high: fill(0.1),
		onset: fill(0).map((_, i) => Math.round((i - phase) / period) * period + phase - i).map(d => Math.abs(d) < 0.5 ? 1 : 0),
		chroma: [1, 0, 0.4, 0, 0.8, 0.3, 0, 0.9, 0, 0.2, 0, 0.3], bpm, beat_conf: 0.68,
		edge: { seconds: 24, weighted_power: fill(0.05), peak: fill(0.58), vocal: fill(0.1), phrases: [{ at: 20.16, strength: 0.84 }] },
	} satisfies TrackFeatures;
}

test("locks strong attacks on a phrase without discarding the intro; resists a model demanding vinyl", () => {
	const a = beatTrack();
	const b = beatTrack();
	const model = structuredClone(DEFAULT_MODEL);
	model.weights.head_b[6] = 100;
	model.weights.head_b[1] = 100;
	const plan = planMixLocal(a, b, model);
	expect(plan).toMatchObject({ reason: "bass", style: "bass_swap", cue_in: 0, cue_out: 0, seconds: 3.84, bpm_match: false });
	expect(plan.style_scores.length).toBe(7);
	expect(plan.seq.length).toBe(10);
	expect(plan.glob.length).toBe(12);
	const faster = planMixLocal(a, beatTrack(127), model);
	expect(faster.bpm_match).toBe(true);
	expect(faster.seconds).toBeGreaterThan(0);
	const shifted = planMixLocal(a, beatTrack(125, 2), model);
	expect(shifted.cue_in).toBe(0);
	expect(shifted.seconds).toBeCloseTo(3.92);
});

test("strong beats do not override vocal collisions, bad phase, weak tempo, a key clash or different dynamics", () => {
	const a = beatTrack();
	a.edge.vocal.fill(0.8);
	const duet = beatTrack();
	duet.edge.vocal.fill(0.72);
	const weak = beatTrack();
	weak.beat_conf = 0.12;
	const clash = beatTrack();
	clash.chroma = [0, 0.8, 0, 0.3, 0, 0.3, 1, 0, 0.4, 0, 0.8, 0.2];
	const quiet = beatTrack();
	quiet.edge.weighted_power.fill(0.0003);
	for (const b of [duet, weak, clash, quiet, beatTrack(125, 6), beatTrack(81)]) {
		const plan = planMixLocal(a, b);
		expect(plan).toMatchObject({ reason: "end", seconds: 0, cue_out: 0, cue_in: 0, bpm_match: false, gain_b: 1 });
	}
});

test('a strong intro can enter over a measured decay but not over sustained music or a vocal collision', () => {
	const a = beatTrack(108), b = beatTrack(80);
	a.edge.weighted_power.fill(0.0001, -20);
	for (let i = 1; i <= 20; i++) a.edge.peak[a.edge.peak.length-i] = i * 0.003;
	expect(planMixLocal(a,b)).toMatchObject({reason:'tail',seconds:0.8, gain_b:1, cue_in:0, cue_out:0, bpm_match:false});
	a.edge.vocal.fill(0.8); b.edge.vocal.fill(0.8);
	expect(planMixLocal(a,b).seconds).toBe(0);
	a.edge.vocal.fill(0.1); a.edge.peak.fill(0.06, -20);
	expect(planMixLocal(a,b).seconds).toBe(0);
});

test("a fading track with mismatched BPM yields a dry, short handoff; only contiguous silence is trimmed", () => {
	const a = beatTrack(108);
	const b = beatTrack(80);
	a.edge.peak.fill(0.001, -41);
	a.edge.weighted_power.fill(0.0001, -59);
	b.edge.peak.fill(0, 0, 2);
	b.edge.weighted_power.fill(0.0001, 0, 3);
	b.edge.phrases = [{ at: 8.08, strength: 1 }];
	const plan = planMixLocal(a, b);
	expect(plan).toMatchObject({ reason: "fade", style: "clean", cue_out: 1.56, cue_in: 0, bpm_match: false, gain_b: 1 });
	expect(plan.seconds).toBeCloseTo(0.92);
	b.edge.weighted_power.fill(0.05);
	b.edge.peak.fill(0.58);
	expect(planMixLocal(a, b)).toMatchObject({ seconds: 0, reason: "silence", cue_out: 1.56, cue_in: 0 });
	a.edge.peak[a.edge.peak.length - 3] = 0.02;
	expect(planMixLocal(a, b).cue_out).toBe(0);
	b.edge.peak.fill(0, 0, 22);
	b.edge.weighted_power.fill(0, 0, 22);
	a.edge.weighted_power.fill(0.05);
	expect(planMixLocal(a, b)).toMatchObject({ seconds: 0, reason: "silence", cue_out: 0, cue_in: 0.8 });
	b.edge.peak.fill(0);
	b.edge.weighted_power.fill(0);
	expect(planMixLocal(a, b)).toMatchObject({ seconds: 0, reason: "end", cue_out: 0, cue_in: 0 });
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
