import { invoke, isTauri } from "@tauri-apps/api/core";
import defaultModelJson from "../packages/core/src/automix-v3-weights.json";
import type { Entry } from "../packages/core/src/catalog";
import { MIX_STYLES, type MixStyle, type Recipe } from "../packages/core/src/mix-learning";
import { contribute, globalHead, globalRelease, modelBase, pairFingerprint } from "./mix-community";
import { bpmMatchRate } from "./transition";
import { analysisAudio } from "./analysis-audio";
import {
	type EdgeAnalysis,
	EDGE_SECONDS,
	HZ,
	matchingGain,
	phraseMarks,
	sampleEdge,
} from "./automix-analysis";
import { type MixReason, transitionOptions } from "./automix-plan";
import { type Taste, tasteBias } from '../packages/core/src/mix-taste';
import { linkedFileId, localRecording, readPreference, remember } from "./library";
import { licensedStreamUrl, streamUrl } from "./music";

export const MODEL_VERSION = "automix-v3";
const BINS = 16;
export const MAX_MIX_CUE = 14;
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

export { MIX_STYLES, type MixStyle };

export const MIX_STYLE_LABELS: Record<MixStyle, string> = {
	clean: "Transição limpa",
	bass_swap: "Troca de graves",
	lowpass_sweep: "Filtro suave (LP)",
	highpass_exit: "Saída aguda (HP)",
	echo_out: "Eco ritmado",
	reverb_wash: "Cauda ambiente",
	vinyl_brake: "Freio de vinil",
};

export type TrackFeatures = {
	rms: number[];
	low: number[];
	mid: number[];
	high: number[];
	onset: number[];
	chroma: number[];
	bpm: number;
	beat_conf: number;
	edge?: EdgeAnalysis;
};

export type TrackProfile = {
	local: boolean;
	head: TrackFeatures;
	tail: TrackFeatures;
	headWave: number[];
	tailWave: number[];
	edgeSeconds: number;
	duration: number;
};

export type ModelMeta = {
	dataset?: string;
	tracks?: number;
	train_candidates?: number;
	val_candidates?: number;
	val_loss?: number;
	val_top1_style?: number;
	val_top2_style?: number;
	val_cue_top2?: number;
	parity_sigmoid?: number[];
};

export type ModelWeights = {
	conv1_w: number[][][];
	conv1_b: number[];
	conv2_w: number[][][];
	conv2_b: number[];
	fc1_w: number[][];
	fc1_b: number[];
	ln1_w: number[];
	ln1_b: number[];
	fc2_w: number[][];
	fc2_b: number[];
	head_w: number[][];
	head_b: number[];
};

export type AutomixModel = {
	version: typeof MODEL_VERSION;
	styles: string[];
	meta?: ModelMeta;
	weights: ModelWeights;
};

export type MixPlan = {
	seconds: number;
	cue_out: number;
	cue_in: number;
	style: MixStyle;
	bpm_a: number;
	bpm_b: number;
	beat_ms: number;
	bpm_match: boolean;
	gain_b: number;
	confidence: number;
	style_scores: number[];
	seq: number[][];
	glob: number[];
};

export type AdaptivePlan = MixPlan & { reason: MixReason };
export type HeardMix = AdaptivePlan & { group: number; pair?: string };

export type MixVote = {
	passage?: string;
	style: MixStyle;
	seq: number[][];
	glob: number[];
	rating: 0 | 1;
	bpm_match: boolean;
	group: number;
	source?: "auto" | "studio";
	recipe?: Recipe;
};

export const DEFAULT_MODEL = defaultModelJson as unknown as AutomixModel;
export const nativeMix = isTauri();

let modelKey = '';
let votesKey = '';
let learning = false;
let trainingRevision = 0;

export function selectMixProfile(owner: string | undefined, learn: boolean) {
	modelKey = owner ? `${MODEL_VERSION}-model:${owner}` : '';
	votesKey = owner ? `${MODEL_VERSION}-votes:${owner}` : '';
	learning = Boolean(owner && learn);
	trainingRevision++;
}
const profiles = new Map<string, TrackProfile>();
const inFlight = new Map<string, Promise<TrackProfile | null>>();

function yieldMain(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function isFiniteArr(v: unknown, len: number): v is number[] {
	return (
		Array.isArray(v) &&
		v.length === len &&
		v.every((n) => typeof n === "number" && Number.isFinite(n))
	);
}

function isFiniteMat(v: unknown, r: number, c: number): v is number[][] {
	return Array.isArray(v) && v.length === r && v.every((row) => isFiniteArr(row, c));
}

function isFiniteTensor3(
	v: unknown,
	d0: number,
	d1: number,
	d2: number,
): v is number[][][] {
	return (
		Array.isArray(v) &&
		v.length === d0 &&
		v.every((mat) => isFiniteMat(mat, d1, d2))
	);
}

export function parseAutomixModel(raw: unknown): AutomixModel | null {
	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	if (obj.version !== MODEL_VERSION) return null;
	const w = obj.weights as Record<string, unknown> | undefined;
	if (!w || typeof w !== "object") return null;
	if (
		!isFiniteTensor3(w.conv1_w, 24, 10, 3) ||
		!isFiniteArr(w.conv1_b, 24) ||
		!isFiniteTensor3(w.conv2_w, 32, 24, 3) ||
		!isFiniteArr(w.conv2_b, 32) ||
		!isFiniteMat(w.fc1_w, 64, 76) ||
		!isFiniteArr(w.fc1_b, 64) ||
		!isFiniteArr(w.ln1_w, 64) ||
		!isFiniteArr(w.ln1_b, 64) ||
		!isFiniteMat(w.fc2_w, 64, 64) ||
		!isFiniteArr(w.fc2_b, 64) ||
		!isFiniteMat(w.head_w, 9, 64) ||
		!isFiniteArr(w.head_b, 9)
	) {
		return null;
	}
	return {
		version: MODEL_VERSION,
		styles: Array.isArray(obj.styles)
			? obj.styles.map(String)
			: [...MIX_STYLES],
		meta:
			obj.meta && typeof obj.meta === "object"
				? (obj.meta as ModelMeta)
				: undefined,
		weights: {
			conv1_w: w.conv1_w,
			conv1_b: w.conv1_b,
			conv2_w: w.conv2_w,
			conv2_b: w.conv2_b,
			fc1_w: w.fc1_w,
			fc1_b: w.fc1_b,
			ln1_w: w.ln1_w,
			ln1_b: w.ln1_b,
			fc2_w: w.fc2_w,
			fc2_b: w.fc2_b,
			head_w: w.head_w,
			head_b: w.head_b,
		},
	};
}

function clamp(v: number, lo: number, hi: number) {
	return Math.max(lo, Math.min(hi, v));
}

function sigmoid(x: number) {
	return 1 / (1 + Math.exp(-clamp(x, -20, 20)));
}

function geluTanh(x: number) {
	return 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));
}

function normalizeLoudness(input: Float32Array, targetRms = 0.14): Float32Array {
	let sumSq = 0;
	for (let i = 0; i < input.length; i++) {
		sumSq += input[i] * input[i];
	}
	const rms = Math.sqrt(sumSq / Math.max(1, input.length) + 1e-10);
	const out = new Float32Array(input.length);
	if (rms < 1e-5) return out;
	const gain = clamp(targetRms / rms, 0.15, 6);
	for (let i = 0; i < input.length; i++) {
		out[i] = clamp(input[i] * gain, -1, 1);
	}
	return out;
}

function extractChroma(slice: Float32Array, sr: number): number[] {
	const decim = Math.max(1, Math.floor(sr / 5512));
	const srD = sr / decim;
	const n = Math.floor(slice.length / decim);
	const chroma = new Array<number>(12).fill(0);
	if (n < 32) {
		chroma[0] = 1;
		return chroma;
	}
	for (let midi = 48; midi < 84; midi++) {
		const freq = 440 * 2 ** ((midi - 69) / 12);
		const w = (2 * Math.PI * freq) / srD;
		const coeff = 2 * Math.cos(w);
		const cosW = Math.cos(w);
		const sinW = Math.sin(w);
		let s1 = 0;
		let s2 = 0;
		for (let i = 0; i < n; i++) {
			const s0 = slice[i * decim] + coeff * s1 - s2;
			s2 = s1;
			s1 = s0;
		}
		const re = s1 - s2 * cosW;
		const im = s2 * sinW;
		const mag = Math.sqrt(re * re + im * im + 1e-12) / n;
		chroma[midi % 12] += mag;
	}
	let normSq = 0;
	for (let i = 0; i < 12; i++) normSq += chroma[i] * chroma[i];
	const norm = Math.sqrt(normSq) + 1e-8;
	return chroma.map((v) => v / norm);
}

export function extractTrackFeatures(
	wav: Float32Array,
	sr: number,
	chromaEnd: "head" | "tail" = "head",
): TrackFeatures {
	const hop = Math.max(1, Math.round(sr / HZ));
	const nFrames = Math.max(25, Math.floor(wav.length / hop));
	const totalSamples = nFrames * hop;

	const aLow = 1 - Math.exp((-2 * Math.PI * 200) / sr);
	const aMid = 1 - Math.exp((-2 * Math.PI * 2800) / sr);
	const rms = new Array<number>(nFrames);
	const low = new Array<number>(nFrames);
	const mid = new Array<number>(nFrames);
	const high = new Array<number>(nFrames);

	let lpLow = 0;
	let lpMid = 0;
	let peak = 1e-6;

	for (let f = 0; f < nFrames; f++) {
		let sRms = 0;
		let sLow = 0;
		let sMid = 0;
		let sHigh = 0;
		const base = f * hop;
		for (let j = 0; j < hop; j++) {
			const idx = base + j;
			const x = idx < wav.length && idx < totalSamples ? wav[idx] : 0;
			lpLow += aLow * (x - lpLow);
			lpMid += aMid * (x - lpMid);
			const m = lpMid - lpLow;
			const h = x - lpMid;
			sRms += x * x;
			sLow += lpLow * lpLow;
			sMid += m * m;
			sHigh += h * h;
		}
		const r = Math.sqrt(sRms / hop + 1e-12);
		rms[f] = r;
		low[f] = Math.sqrt(sLow / hop + 1e-12);
		mid[f] = Math.sqrt(sMid / hop + 1e-12);
		high[f] = Math.sqrt(sHigh / hop + 1e-12);
		if (r > peak) peak = r;
	}

	const onset = new Array<number>(nFrames);
	let onsetPeak = 1e-6;
	for (let f = 0; f < nFrames; f++) {
		rms[f] = clamp(rms[f] / peak, 0, 1);
		low[f] = clamp(low[f] / peak, 0, 1);
		mid[f] = clamp(mid[f] / peak, 0, 1);
		high[f] = clamp(high[f] / peak, 0, 1);
		const prev = f > 0 ? f - 1 : 0;
		const dr = Math.max(0, rms[f] - rms[prev]);
		const dl = Math.max(0, low[f] - low[prev]);
		const dh = Math.max(0, high[f] - high[prev]);
		const val = dr + 0.7 * dl + 0.5 * dh;
		onset[f] = val;
		if (val > onsetPeak) onsetPeak = val;
	}

	let meanOnset = 0;
	for (let f = 0; f < nFrames; f++) {
		onset[f] = clamp(onset[f] / onsetPeak, 0, 1);
		meanOnset += onset[f];
	}
	meanOnset /= nFrames;

	let z = 1e-8;
	const centered = new Float32Array(nFrames);
	for (let f = 0; f < nFrames; f++) {
		const d = onset[f] - meanOnset;
		centered[f] = d;
		z += d * d;
	}

	let bestLag = 12.5;
	let bestCorr = 0;
	const corrs = new Map<number, number>();
	for (let lag = 9; lag < 23; lag++) {
		if (lag >= nFrames - 4) break;
		let dot = 0;
		for (let i = 0; i < nFrames - lag; i++) {
			dot += centered[i] * centered[i + lag];
		}
		const val = dot / z;
		corrs.set(lag, val);
		if (val > bestCorr) {
			bestCorr = val;
			bestLag = lag;
		}
	}
	const ilag = Math.trunc(bestLag);
	const y0 = corrs.get(ilag - 1);
	const y1 = corrs.get(ilag);
	const y2 = corrs.get(ilag + 1);
	if (y0 !== undefined && y1 !== undefined && y2 !== undefined) {
		const denom = y0 - 2 * y1 + y2;
		if (Math.abs(denom) > 1e-6) {
			bestLag = ilag + clamp((0.5 * (y0 - y2)) / denom, -0.5, 0.5);
		}
	}

	const bpm = clamp(1500 / Math.max(bestLag, 1), 65, 185);
	const beatConf = clamp(bestCorr, 0, 1);

	const chromaLen = Math.min(wav.length, Math.floor(6 * sr));
	const chromaSlice =
		chromaEnd === "tail"
			? wav.subarray(Math.max(0, wav.length - chromaLen))
			: wav.subarray(0, chromaLen);
	const chroma = extractChroma(chromaSlice, sr);

	return { rms, low, mid, high, onset, chroma, bpm, beat_conf: beatConf };
}

function extractWaveform(wav: Float32Array, bars = 180): number[] {
	if (!wav.length) return new Array<number>(bars).fill(0);
	const out = new Array<number>(bars);
	let peak = 1e-4;
	for (let i = 0; i < bars; i++) {
		const start = Math.floor(i * wav.length / bars);
		const end = Math.max(start + 1, Math.floor((i + 1) * wav.length / bars));
		let sum = 0;
		for (let j = start; j < end; j++) sum += wav[j] * wav[j];
		const val = Math.sqrt(sum / Math.max(1, end - start));
		out[i] = val;
		if (val > peak) peak = val;
	}
	return out.map((v) => clamp(v / peak, 0.04, 1));
}

function resampleSlice(arr: number[], startF: number, endF: number): number[] {
	const out = new Array<number>(BINS).fill(0);
	if (!arr.length) return out;
	const n = arr.length;
	const s = clamp(startF, 0, n - 1);
	const e = clamp(endF, s + 1, n);
	const len = e - s;
	if (len === BINS) {
		for (let i = 0; i < BINS; i++) out[i] = arr[s + i];
		return out;
	}
	if (len === 1) {
		out.fill(arr[s]);
		return out;
	}
	const last = len - 1;
	for (let i = 0; i < BINS; i++) {
		const pos = (i * last) / (BINS - 1);
		const lo = Math.min(last, Math.floor(pos));
		const hi = Math.min(last, lo + 1);
		const frac = pos - lo;
		out[i] = arr[s + lo] * (1 - frac) + arr[s + hi] * frac;
	}
	return out;
}

function candidateFrames(
	featA: TrackFeatures,
	featB: TrackFeatures,
	cueOutEnd: number,
	cueIn: number,
	overlap: number,
) {
	const na = featA.rms.length;
	const nb = featB.rms.length;
	const ovF = Math.max(4, Math.round(overlap * HZ));
	const coF = Math.max(0, Math.round(cueOutEnd * HZ));
	const ciF = Math.max(0, Math.round(cueIn * HZ));

	const aEnd = Math.min(na, Math.max(ovF, na - coF));
	const aStart = Math.max(0, aEnd - ovF);
	const bStart = Math.min(Math.max(0, nb - ovF), ciF);
	const bEnd = Math.min(nb, bStart + ovF);
	return { aStart, aEnd, bStart, bEnd };
}

export function candidateGain(
	tail: TrackFeatures, head: TrackFeatures, cueOut: number, cueIn: number, seconds: number,
) {
	const { aStart, aEnd, bStart, bEnd } = candidateFrames(tail, head, cueOut, cueIn, seconds);
	return matchingGain(tail.edge, head.edge, aStart, aEnd, bStart, bEnd);
}

export function buildCandidateInputs(
	featA: TrackFeatures,
	featB: TrackFeatures,
	cueOutEnd: number,
	cueIn: number,
	overlap: number,
): { seq: number[][]; glob: number[] } {
	const { aStart, aEnd, bStart, bEnd } = candidateFrames(featA, featB, cueOutEnd, cueIn, overlap);

	const seqA = [
		resampleSlice(featA.rms, aStart, aEnd),
		resampleSlice(featA.low, aStart, aEnd),
		resampleSlice(featA.mid, aStart, aEnd),
		resampleSlice(featA.high, aStart, aEnd),
		resampleSlice(featA.onset, aStart, aEnd),
	];
	const seqB = [
		resampleSlice(featB.rms, bStart, bEnd),
		resampleSlice(featB.low, bStart, bEnd),
		resampleSlice(featB.mid, bStart, bEnd),
		resampleSlice(featB.high, bStart, bEnd),
		resampleSlice(featB.onset, bStart, bEnd),
	];
	const seq = [...seqA, ...seqB];

	const bpmA = clamp(featA.bpm, 65, 185);
	const bpmB = clamp(featB.bpm, 65, 185);
	const bpmGap = clamp(
		Math.min(
			Math.abs(bpmA - bpmB),
			Math.abs(bpmA - 2 * bpmB),
			Math.abs(2 * bpmA - bpmB),
		) / Math.max(bpmA, bpmB, 1),
		0,
		1,
	);

	let oDot = 0;
	let oNa = 0;
	let oNb = 0;
	for (let i = 0; i < BINS; i++) {
		const a = seqA[4][i];
		const b = seqB[4][i];
		oDot += a * b;
		oNa += a * a;
		oNb += b * b;
	}
	const onsetAlign = clamp(oDot / (Math.sqrt(oNa) * Math.sqrt(oNb) + 1e-6), 0, 1);

	let chromaSame = 0;
	let dot7 = 0;
	let dot5 = 0;
	for (let i = 0; i < 12; i++) {
		const ca = featA.chroma[i] ?? 0;
		chromaSame += ca * (featB.chroma[i] ?? 0);
		dot7 += ca * (featB.chroma[(i + 5) % 12] ?? 0);
		dot5 += ca * (featB.chroma[(i + 7) % 12] ?? 0);
	}
	chromaSame = clamp(chromaSame, 0, 1);
	const chromaFifth = clamp(Math.max(dot7, dot5), 0, 1);

	let bassClash = 0;
	let midClash = 0;
	let highDiff = 0;
	for (let i = 0; i < BINS; i++) {
		bassClash += seqA[1][i] * seqB[1][i];
		midClash += seqA[2][i] * seqB[2][i];
		highDiff += Math.abs(seqA[3][i] - seqB[3][i]);
	}
	bassClash = clamp(bassClash / BINS, 0, 1);
	midClash = clamp(midClash / BINS, 0, 1);
	highDiff = clamp(highDiff / BINS, 0, 1);

	const startRms =
		(seqA[0][0] + seqA[0][1] + seqA[0][2] + seqA[0][3]) * 0.25;
	const endRms =
		(seqA[0][12] + seqA[0][13] + seqA[0][14] + seqA[0][15]) * 0.25;
	const tailDecay = clamp(startRms - endRms, -1, 1) * 0.5 + 0.5;

	const glob = [
		clamp(bpmA / 180, 0, 1.5),
		clamp(bpmB / 180, 0, 1.5),
		bpmGap,
		clamp(Math.min(featA.beat_conf, featB.beat_conf), 0, 1),
		onsetAlign,
		chromaSame,
		chromaFifth,
		bassClash,
		midClash,
		highDiff,
		tailDecay,
		clamp(overlap / 12, 0, 1),
	];

	return { seq, glob };
}

export function forwardProbs(
	w: ModelWeights,
	seq: number[][],
	glob: number[],
): number[] {
	// Conv1d(10 -> 24, k=3, pad=1) + GELU(tanh)
	const c1: Float32Array[] = Array.from({ length: 24 }, () => new Float32Array(BINS));
	for (let oc = 0; oc < 24; oc++) {
		const bias = w.conv1_b[oc];
		const kernels = w.conv1_w[oc];
		const outRow = c1[oc];
		for (let t = 0; t < BINS; t++) {
			let sum = bias;
			for (let ic = 0; ic < 10; ic++) {
				const k = kernels[ic];
				const row = seq[ic];
				if (t > 0) sum += k[0] * row[t - 1];
				sum += k[1] * row[t];
				if (t + 1 < BINS) sum += k[2] * row[t + 1];
			}
			outRow[t] = geluTanh(sum);
		}
	}

	// Conv1d(24 -> 32, k=3, pad=1) + GELU(tanh) + avg/max global pool
	const h0 = new Float32Array(76);
	for (let oc = 0; oc < 32; oc++) {
		const bias = w.conv2_b[oc];
		const kernels = w.conv2_w[oc];
		let avgAcc = 0;
		let maxVal = Number.NEGATIVE_INFINITY;
		for (let t = 0; t < BINS; t++) {
			let sum = bias;
			for (let ic = 0; ic < 24; ic++) {
				const k = kernels[ic];
				const row = c1[ic];
				if (t > 0) sum += k[0] * row[t - 1];
				sum += k[1] * row[t];
				if (t + 1 < BINS) sum += k[2] * row[t + 1];
			}
			const act = geluTanh(sum);
			avgAcc += act;
			if (act > maxVal) maxVal = act;
		}
		h0[oc] = avgAcc / BINS;
		h0[32 + oc] = maxVal;
	}
	for (let i = 0; i < 12; i++) h0[64 + i] = glob[i];

	// Linear(76 -> 64) + LayerNorm(64, eps=1e-5) + GELU(tanh)
	const z1 = new Float32Array(64);
	let mean = 0;
	for (let i = 0; i < 64; i++) {
		const row = w.fc1_w[i];
		let sum = w.fc1_b[i];
		for (let j = 0; j < 76; j++) sum += row[j] * h0[j];
		z1[i] = sum;
		mean += sum;
	}
	mean /= 64;
	let variance = 0;
	for (let i = 0; i < 64; i++) {
		const d = z1[i] - mean;
		variance += d * d;
	}
	const invStd = 1 / Math.sqrt(variance / 64 + 1e-5);
	const h1 = new Float32Array(64);
	for (let i = 0; i < 64; i++) {
		h1[i] = geluTanh((z1[i] - mean) * invStd * w.ln1_w[i] + w.ln1_b[i]);
	}

	// Residual Linear(64 -> 64) + GELU(tanh)
	const h2 = new Float32Array(64);
	for (let i = 0; i < 64; i++) {
		const row = w.fc2_w[i];
		let sum = w.fc2_b[i];
		for (let j = 0; j < 64; j++) sum += row[j] * h1[j];
		h2[i] = h1[i] + geluTanh(sum);
	}

	// Output head(64 -> 9) + sigmoid
	const probs = new Array<number>(9);
	for (let o = 0; o < 9; o++) {
		const row = w.head_w[o];
		let logit = w.head_b[o];
		for (let j = 0; j < 64; j++) logit += row[j] * h2[j];
		probs[o] = sigmoid(logit);
	}
	return probs;
}

function detectTrailingQuietSec(rms: number[]): number {
	let quietFrames = 0;
	for (let i = rms.length - 1; i >= 0; i--) {
		if (rms[i] < 0.14) quietFrames++;
		else break;
	}
	return clamp(Math.round((quietFrames / HZ) * 2) / 2, 0, 7);
}

function detectLeadingQuietSec(rms: number[]): number {
	let quietFrames = 0;
	for (let i = 0; i < rms.length; i++) {
		if (rms[i] < 0.12) quietFrames++;
		else break;
	}
	return clamp(Math.round((quietFrames / HZ) * 2) / 2, 0, 5);
}

// Krumhansl-Schmuckler major/minor templates for Camelot harmonic key estimation
const KS_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const FIFTHS_INDEX = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];

function detectCamelotKey(chroma: number[]): { pos: number; minor: boolean } {
	let bestCorr = Number.NEGATIVE_INFINITY;
	let bestRoot = 0;
	let bestMinor = false;
	for (let root = 0; root < 12; root++) {
		let maj = 0;
		let min = 0;
		for (let i = 0; i < 12; i++) {
			const c = chroma[(root + i) % 12] ?? 0;
			maj += c * KS_MAJOR[i];
			min += c * KS_MINOR[i];
		}
		if (maj > bestCorr) {
			bestCorr = maj;
			bestRoot = root;
			bestMinor = false;
		}
		if (min > bestCorr) {
			bestCorr = min;
			bestRoot = root;
			bestMinor = true;
		}
	}
	// Relative minor shares the same Camelot wheel position as its relative major (+3 semitones)
	const majorEquiv = bestMinor ? (bestRoot + 3) % 12 : bestRoot;
	return { pos: FIFTHS_INDEX[majorEquiv], minor: bestMinor };
}

export function camelotCompatibility(chromaA: number[], chromaB: number[]): number {
	const a = detectCamelotKey(chromaA);
	const b = detectCamelotKey(chromaB);
	const rawDist = Math.abs(a.pos - b.pos);
	const dist = Math.min(rawDist, 12 - rawDist);
	if (dist === 0) return 1.0; // Same key or relative major/minor
	if (dist === 1 && a.minor === b.minor) return 0.92; // Adjacent Camelot fifth
	if (dist === 1) return 0.72;
	if (dist === 2 && a.minor === b.minor) return 0.52;
	return 0.18; // Tonal clash — prefer echo/reverb/filter transition
}

function cueOptions(track: TrackFeatures, overlap: number, outgoing: boolean) {
	const duration = track.edge?.seconds ?? track.rms.length / HZ;
	const limit = Math.max(0, Math.min(MAX_MIX_CUE, duration - overlap));
	const quiet = outgoing ? detectTrailingQuietSec(track.rms) : detectLeadingQuietSec(track.rms);
	const offset = outgoing ? 2 : 1.5;
	const options = [0, offset, 2 * offset].map((step) => ({
		cue: Math.min(limit, quiet + step),
		strength: 0,
	}));
	const phrases = (track.edge?.phrases ?? [])
		.map(({ at, strength }) => ({ cue: outgoing ? duration - overlap - at : at, strength }))
		.filter(({ cue }) => cue >= 0 && cue <= limit)
		.sort((a, b) => b.strength - a.strength);
	if (phrases[0]) options.push(phrases[0]);
	return options;
}

/** Frozen 04f9a90 planner, only for the studio's blind comparison. */
export function referenceMix(
	tail: TrackFeatures,
	head: TrackFeatures,
	model?: AutomixModel | null,
): MixPlan {
	const active = model ?? currentModel() ?? DEFAULT_MODEL;
	const bpmA = clamp(tail.bpm, 65, 185);
	const bpmB = clamp(head.bpm, 65, 185);
	const beatSec = clamp(60 / bpmA, 0.32, 0.95);
	const harmonicCompat = camelotCompatibility(tail.chroma, head.chroma);

	const available = Math.min(tail.rms.length, head.rms.length) / HZ;
	const overlapOpts = [8, 12, 16].map((beats) => Math.round(beatSec * beats * 100) / 100)
		.filter((seconds) => seconds >= 2.5 && seconds <= Math.min(10, available));
	overlapOpts.push(Math.min(7, available));

	let bestScore = Number.NEGATIVE_INFINITY;
	let bestStyle: MixStyle = "clean";
	let bestCueOut = 0;
	let bestCueIn = 0;
	let bestOverlap = 6;
	let bestProbs = new Array<number>(9).fill(0.5);
	let bestSeq: number[][] = [];
	let bestGlob: number[] = [];

	for (const overlap of overlapOpts) {
		for (const { cue: cueOut, strength: phraseA } of cueOptions(tail, overlap, true)) {
			for (const { cue: cueIn, strength: phraseB } of cueOptions(head, overlap, false)) {
				const { seq, glob } = buildCandidateInputs(
					tail,
					head,
					cueOut,
					cueIn,
					overlap,
				);
				const probs = forwardProbs(active.weights, seq, glob);
				const bpmGap = glob[2] ?? 0;
				const onsetAlign = glob[4] ?? 0;
				const bassClash = glob[7] ?? 0;
				const { aStart, aEnd, bStart, bEnd } = candidateFrames(tail, head, cueOut, cueIn, overlap);
				const vocalA = tail.edge && resampleSlice(tail.edge.vocal, aStart, aEnd);
				const vocalB = head.edge && resampleSlice(head.edge.vocal, bStart, bEnd);
				const vocalClash = vocalA && vocalB
					? vocalA.reduce((sum, vocal, index) => sum + vocal * vocalB[index], 0) / BINS
					: glob[8];

				// Musical intelligence layer: Camelot harmony + vocal-band clash avoidance + rhythmic lock
				const adjusted = probs.slice(0, 7);
				if (harmonicCompat >= 0.85) {
					adjusted[0] += 0.07; // clean
					if (bassClash > 0.22) adjusted[1] += 0.1; // bass_swap
				} else if (harmonicCompat <= 0.25) {
					adjusted[0] -= 0.12; // avoid clashing clean crossfade
					adjusted[4] += 0.09; // echo_out
					adjusted[5] += 0.08; // reverb_wash
					adjusted[2] += 0.06; // lowpass_sweep
				}
				if (vocalClash > 0.36) {
					adjusted[0] -= 0.1;
					adjusted[1] -= 0.05;
					adjusted[4] += 0.08; // echo_out clears outgoing vocals
					adjusted[3] += 0.07; // highpass_exit
				}
				if (onsetAlign > 0.55 && bpmGap <= 0.085) {
					adjusted[1] += 0.07; // bass_swap shines when beats align
				}

				let topIdx = 0;
				let topProb = adjusted[0];
				for (let i = 1; i < 7; i++) {
					if (adjusted[i] > topProb) {
						topProb = adjusted[i];
						topIdx = i;
					}
				}
				const combined =
					0.56 * clamp(topProb, 0, 1) +
					0.29 * probs[7] +
					0.06 * harmonicCompat -
					0.13 * vocalClash * (overlap / 10) +
					0.1 * (0.6 * phraseA + 0.4 * phraseB);
				if (combined > bestScore) {
					bestScore = combined;
					bestStyle = MIX_STYLES[topIdx];
					bestCueOut = cueOut;
					bestCueIn = cueIn;
					bestOverlap = overlap;
					bestProbs = [...adjusted.map((v) => clamp(v, 0, 1)), probs[7], probs[8]];
					bestSeq = seq;
					bestGlob = glob;
				}
			}
		}
	}

	const bpmGap = bestGlob[2] ?? 0;
	return {
		seconds: bestOverlap,
		cue_out: bestCueOut,
		cue_in: bestCueIn,
		style: bestStyle,
		bpm_a: bpmA,
		bpm_b: bpmB,
		beat_ms: clamp(60_000 / bpmA, 320, 950),
		bpm_match: bestProbs[8] >= 0.5 && bpmGap <= 0.095 && Math.min(tail.beat_conf, head.beat_conf) >= 0.18,
		gain_b: candidateGain(tail, head, bestCueOut, bestCueIn, bestOverlap),
		confidence: clamp(bestScore, 0, 1),
		style_scores: bestProbs.slice(0, 7),
		seq: bestSeq,
		glob: bestGlob,
	};
}

export function planMixLocal(tail: TrackFeatures, head: TrackFeatures, model?: AutomixModel | null, taste?: { rows: Taste[]; group: number }): AdaptivePlan {
	const weights = (model ?? activeModel()).weights;
	const harmony = camelotCompatibility(tail.chroma, head.chroma);
	const { cueOut, cueIn, options } = transitionOptions(tail, head, harmony);
	const timing = { cue_out: cueOut, cue_in: cueIn, bpm_a: tail.bpm, bpm_b: head.bpm, beat_ms: 60_000 / tail.bpm };
	let best: AdaptivePlan | undefined;
	let bestRank = -Infinity;
	for (const { seconds, reason, bass, rate, score } of options) {
		const inputs = buildCandidateInputs(tail, head, cueOut, cueIn, seconds);
		const probs = forwardProbs(weights, inputs.seq, inputs.glob);
		// Model scores rank musically viable options, never authorize a cut or an effect.
		const swap = bass >= 0.16 && probs[1] >= 0.5;
		const confidence = clamp(score + 0.08 * probs[7] + 0.08 * probs[swap ? 1 : 0], 0, 1);
		const rank = confidence + (taste ? tasteBias(taste.rows, taste.group, seconds, swap) : 0);
		if (bestRank >= rank) continue;
		bestRank = rank;
		best = {
			...timing, ...inputs, seconds, confidence, style_scores: probs.slice(0, 7),
			style: swap ? "bass_swap" : "clean", reason: swap ? "bass" : reason,
			bpm_match: Math.abs(rate - 1) >= 0.002,
			gain_b: reason === "fade" || reason === 'tail' ? 1 : Math.min(1.08, candidateGain(tail, head, cueOut, cueIn, seconds)),
		};
	}
	if (best) return best;
	// No overlap means no synthetic training example for a crossfade.
	return {
		...timing, reason: cueOut || cueIn ? "silence" : "end", seconds: 0, style: "clean",
		bpm_match: false, gain_b: 1, confidence: 0, style_scores: [], seq: [], glob: [],
	};
}

function profileKey(entry: Entry) {
	const fileId = entry.source === 'local' ? entry.id : linkedFileId(entry.id);
	return fileId ? `local:${fileId}` : `${entry.licensedAudio ? 'licensed' : entry.source}:${entry.id}`;
}

export function cachedMood(entry: Entry) {
	const profile = profiles.get(profileKey(entry));
	if (!profile) return;
	return { bpm: profile.head.bpm, ...detectCamelotKey(profile.head.chroma) };
}

export async function analyzeEntry(entry: Entry): Promise<TrackProfile | null> {
	const fileId = entry.source === 'local' ? entry.id : linkedFileId(entry.id);
	const key = profileKey(entry);
	const cached = profiles.get(key);
	if (cached) {
		profiles.delete(key);
		profiles.set(key, cached);
		return cached;
	}
	const existing = inFlight.get(key);
	if (existing) return existing;
	if (typeof OfflineAudioContext === "undefined") return null;

	const job = (async (): Promise<TrackProfile | null> => {
		let rawBuf: ArrayBuffer;
		if (fileId) {
			const recording = await localRecording(fileId);
			if (!recording || recording.entry.audioFormat === 'ec3-joc') return null;
			const file = recording.file;
			if (file.size > 28 * 1024 * 1024) return null;
			rawBuf = await file.arrayBuffer();
		} else {
			const bytes = await analysisAudio(entry.licensedAudio ? licensedStreamUrl(entry.id) : streamUrl(entry.id));
			if (!bytes && entry.licensedAudio) return null;
			const complete = bytes ?? await analysisAudio(streamUrl(entry.id, 'aac'));
			if (!complete) return null;
			rawBuf = complete;
		}

		const ctx = new OfflineAudioContext(1, 1, 22050);
		const decoded = await ctx.decodeAudioData(rawBuf).catch(() => null);
		if (!decoded || !Number.isFinite(decoded.duration)) return null;
		// Remote metadata is rounded to seconds. A linked file can be a different edition.
		if (!fileId && entry.seconds > 0 && Math.abs(decoded.duration - entry.seconds) > 2) return null;
		const sr = decoded.sampleRate;
		const totalLen = decoded.length;
		const sliceLen = Math.min(totalLen, Math.floor(EDGE_SECONDS * sr));
		if (sliceLen < sr * 3) return null;

		const analyzeEdge = (start: number, side: "head" | "tail") => {
			const { wav, edge } = sampleEdge(decoded, start, sliceLen);
			const normalized = normalizeLoudness(wav);
			const features = extractTrackFeatures(normalized, sr, side);
			edge.phrases = phraseMarks(features, edge.vocal);
			return { features: { ...features, edge }, wave: extractWaveform(normalized) };
		};
		await yieldMain();
		const head = analyzeEdge(0, "head");

		await yieldMain();
		const tail = analyzeEdge(totalLen - sliceLen, "tail");

		const profile: TrackProfile = {
			local: Boolean(fileId),
			head: head.features,
			tail: tail.features,
			headWave: head.wave,
			tailWave: tail.wave,
			edgeSeconds: sliceLen / sr,
			duration: decoded.duration,
		};

		if (profiles.size >= 24) {
			const oldest = profiles.keys().next().value;
			if (oldest) profiles.delete(oldest);
		}
		profiles.set(key, profile);
		return profile;
	})().finally(() => {
		inFlight.delete(key);
	});

	inFlight.set(key, job);
	return job;
}

let localCache: { raw: string; model: AutomixModel | null } | undefined;
let communityCache: AutomixModel | undefined;

export function currentModel(): AutomixModel | null {
	if (!modelKey) return null;
	const base = readPreference<string | null>(`${modelKey}-base`, null);
	if (base && !learning) return null;
	if (base && base !== modelBase()) return null;
	try {
		const raw = localStorage.getItem(`heard:${modelKey}`);
		if (!raw) return null;
		if (localCache?.raw !== raw) localCache = { raw, model: parseAutomixModel(JSON.parse(raw)) };
		return localCache.model;
	} catch { return null; }
}

export function activeModel(): AutomixModel {
	const local = currentModel();
	if (local) return local;
	const head = globalHead();
	if (!head) return DEFAULT_MODEL;
	if (communityCache?.weights.head_w === head.head_w) return communityCache;
	communityCache = {
		...DEFAULT_MODEL,
		weights: { ...DEFAULT_MODEL.weights, head_w: head.head_w, head_b: head.head_b },
		meta: head.dataset === "gtzan" ? DEFAULT_MODEL.meta : { dataset: head.dataset, train_candidates: head.train, val_candidates: head.validation, val_loss: head.loss, parity_sigmoid: head.parity },
	};
	return communityCache;
}

export function checkMixParity(head: NonNullable<ReturnType<typeof globalHead>>) {
	const seq = Array.from({ length: 10 }, (_, r) => Array.from({ length: 16 }, (_, c) => 0.05 + 0.9 * (r * 16 + c) / 159));
	const glob = Array.from({ length: 12 }, (_, i) => 0.1 + 0.8 * i / 11);
	const values = forwardProbs({ ...DEFAULT_MODEL.weights, head_w: head.head_w, head_b: head.head_b }, seq, glob);
	return values.every((p, i) => Math.abs(p - head.parity[i]) < 0.0001);
}

export function automixStats() {
	const votes = readPreference<MixVote[]>(votesKey, []);
	const custom = currentModel() !== null;
	const model = activeModel();
	const studioCount = votes.filter((v) => v.source === "studio").length;
	return {
		version: MODEL_VERSION,
		votes: votes.length,
		studioCount,
		custom,
		trainedLocally: custom && Boolean(readPreference(`${modelKey}-base`, null)),
		release: globalRelease(),
		meta: model.meta,
	};
}

export function pairGroupHash(aId: string, bId: string): number {
	let group = 0;
	for (const c of `${aId}:${bId}`) {
		group = (Math.imul(31, group) + c.charCodeAt(0)) >>> 0;
	}
	return group;
}

export function recordingGroup(a: Entry, b: Entry) {
	return pairGroupHash(profileKey(a), profileKey(b));
}

export async function planMix(a: Entry, b: Entry, rows: Taste[] = []): Promise<HeardMix | null> {
	const outgoing = await analyzeEntry(a);
	if (!outgoing) return null;
	const incoming = await analyzeEntry(b);
	if (!incoming) return null;
	// The same policy runs in the browser and in the Tauri webview. Native builds
	// still train the model head in Rust; a legacy IPC plan cannot bypass our gates.
	const group = recordingGroup(a, b);
	const plan = planMixLocal(outgoing.tail, incoming.head, undefined, { rows, group });
	// The current collective schema only describes a two-sided fade.
	const pair = plan.seconds && plan.reason !== 'tail' ? await pairFingerprint(outgoing, incoming) : undefined;
	return { ...plan, group, pair };
}

export async function recordMixVote(vote: MixVote, pair?: string): Promise<boolean> {
	if (pair) contribute(vote, pair);
	if (!learning) return false;
	const previous = readPreference<MixVote[]>(votesKey, []);
	const rows = [...previous.filter(v => !vote.passage || v.passage !== vote.passage), vote].slice(-1024);
	remember(votesKey, rows);
	const revision = ++trainingRevision;
	if (!nativeMix || rows.length < 12) return false;
	const base = modelBase();
	const updated = await invoke<AutomixModel | null>("mix_train", {
		rows,
		current: activeModel(),
	});
	if (updated && revision === trainingRevision && base === modelBase()) {
		remember(`${modelKey}-base`, base);
		remember(modelKey, updated);
		return true;
	}
	return false;
}

export async function voteMix(mix: HeardMix, rating: 0 | 1, passage: string, edit: boolean) {
	return recordMixVote({
		passage,
		style: mix.style,
		seq: mix.seq,
		glob: mix.glob,
		rating,
		bpm_match: mix.bpm_match,
		group: mix.group,
		source: "auto",
		recipe: { cueOut: mix.cue_out, cueIn: mix.cue_in, seconds: mix.seconds, gainB: mix.gain_b, rate: mix.bpm_match ? bpmMatchRate(mix.bpm_a, mix.bpm_b) : 1, tweaks: {} },
	}, edit ? undefined : mix.pair);
}

function downloadJson(filename: string, data: unknown) {
	const url = URL.createObjectURL(
		new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	link.click();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportWeights() {
	downloadJson(`heard-${MODEL_VERSION}-weights.json`, activeModel());
	return true;
}

export function exportVotesDataset() {
	const votes = readPreference<MixVote[]>(votesKey, []);
	if (!votes.length) return false;
	// Compatible directly with notebooks/train_automix_colab.ipynb studio_dataset_path!
	downloadJson(`heard-${MODEL_VERSION}-studio-dataset.json`, {
		version: MODEL_VERSION,
		samples: votes.map(({ style, seq, glob, rating, bpm_match, source, recipe }) => ({
			style,
			seq,
			glob,
			rating,
			bpm_match,
			source: source ?? "auto",
			recipe,
		})),
	});
	return true;
}

export function importWeights(jsonText: string) {
	try {
		const parsed = parseAutomixModel(JSON.parse(jsonText));
		if (!parsed) return false;
		if (!modelKey) return false;
		trainingRevision++;
		localStorage.removeItem(`heard:${modelKey}-base`);
		remember(modelKey, parsed);
		return true;
	} catch {
		return false;
	}
}

export function resetWeights() {
	trainingRevision++;
	localStorage.removeItem(`heard:${modelKey}`);
	localStorage.removeItem(`heard:${modelKey}-base`);
}
