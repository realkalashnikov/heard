import { invoke, isTauri } from "@tauri-apps/api/core";
import defaultModelJson from "../packages/core/src/automix-v3-weights.json";
import type { Entry } from "../packages/core/src/catalog";
import { localFile, readPreference, remember } from "./library";
import { streamUrl } from "./music";

export const MODEL_VERSION = "automix-v3";
const HZ = 25;
const BINS = 16;
const SLICE_SECONDS = 16;
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);

export type MixStyle =
	| "clean"
	| "bass_swap"
	| "lowpass_sweep"
	| "highpass_exit"
	| "echo_out"
	| "reverb_wash"
	| "vinyl_brake";

export const MIX_STYLES: readonly MixStyle[] = [
	"clean",
	"bass_swap",
	"lowpass_sweep",
	"highpass_exit",
	"echo_out",
	"reverb_wash",
	"vinyl_brake",
] as const;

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
};

export type TrackProfile = {
	head: TrackFeatures;
	tail: TrackFeatures;
	headWave: number[];
	tailWave: number[];
	headRms: number;
	tailRms: number;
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
	gain_b?: number;
	confidence: number;
	style_scores: number[];
	seq: number[][];
	glob: number[];
};

export type HeardMix = MixPlan & { group: number };

export type MixVote = {
	style: MixStyle;
	seq: number[][];
	glob: number[];
	rating: 0 | 1;
	bpm_match: boolean;
	group: number;
	source?: "auto" | "studio";
};

export const DEFAULT_MODEL = defaultModelJson as unknown as AutomixModel;
export const nativeMix = isTauri();

const MODEL_KEY = `${MODEL_VERSION}-model`;
const VOTES_KEY = `${MODEL_VERSION}-votes`;
const profiles = new Map<string, TrackProfile>();
const inFlight = new Map<string, Promise<TrackProfile | null>>();

function yieldMain(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function sliceMonoAndRms(
	decoded: AudioBuffer,
	start: number,
	len: number,
): { wav: Float32Array; rms: number } {
	const ch0 = decoded.getChannelData(0);
	const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
	const wav = new Float32Array(len);
	let sumSq = 0;
	for (let i = 0; i < len; i++) {
		const idx = start + i;
		const s = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
		wav[i] = s;
		sumSq += s * s;
	}
	return { wav, rms: Math.sqrt(sumSq / Math.max(1, len) + 1e-10) };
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
	const step = Math.max(1, Math.floor(wav.length / bars));
	const out = new Array<number>(bars);
	let peak = 1e-4;
	for (let i = 0; i < bars; i++) {
		const start = Math.min(wav.length - 1, i * step);
		const end = Math.min(wav.length, start + step);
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

export function buildCandidateInputs(
	featA: TrackFeatures,
	featB: TrackFeatures,
	cueOutEnd: number,
	cueIn: number,
	overlap: number,
): { seq: number[][]; glob: number[] } {
	const na = featA.rms.length;
	const nb = featB.rms.length;
	const ovF = Math.max(4, Math.round(overlap * HZ));
	const coF = Math.max(0, Math.round(cueOutEnd * HZ));
	const ciF = Math.max(0, Math.round(cueIn * HZ));

	const aEnd = Math.min(na, Math.max(ovF, na - coF));
	const aStart = Math.max(0, aEnd - ovF);
	const bStart = Math.min(Math.max(0, nb - ovF), ciF);
	const bEnd = Math.min(nb, bStart + ovF);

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

export function detectTrailingQuietSec(rms: number[]): number {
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

function snapCueToOnset(
	onset: number[],
	baseSec: number,
	fromTail: boolean,
	beatSec: number,
	maxSec: number,
): number {
	if (onset.length < HZ) return baseSec;
	const halfBeatF = Math.max(2, Math.round(beatSec * 0.45 * HZ));
	const centerF = fromTail
		? Math.max(0, onset.length - 1 - Math.round(baseSec * HZ))
		: Math.min(onset.length - 1, Math.round(baseSec * HZ));
	const lo = Math.max(0, centerF - halfBeatF);
	const hi = Math.min(onset.length - 1, centerF + halfBeatF);
	let bestF = centerF;
	let bestVal = onset[centerF] ?? 0;
	for (let f = lo; f <= hi; f++) {
		if ((onset[f] ?? 0) > bestVal) {
			bestVal = onset[f] ?? 0;
			bestF = f;
		}
	}
	const snapped = fromTail ? (onset.length - 1 - bestF) / HZ : bestF / HZ;
	return clamp(Math.round(snapped * 20) / 20, 0, maxSec);
}

export function planMixLocal(
	tail: TrackFeatures,
	head: TrackFeatures,
	model?: AutomixModel | null,
): MixPlan {
	const active = model ?? currentModel() ?? DEFAULT_MODEL;
	const quietOut = detectTrailingQuietSec(tail.rms);
	const quietIn = detectLeadingQuietSec(head.rms);
	const bpmA = clamp(tail.bpm, 65, 185);
	const bpmB = clamp(head.bpm, 65, 185);
	const beatSec = clamp(60 / bpmA, 0.32, 0.95);
	const harmonicCompat = camelotCompatibility(tail.chroma, head.chroma);

	const cueOutOpts = Array.from(new Set([quietOut, quietOut + 2, quietOut + 4]));
	const cueInOpts = Array.from(new Set([quietIn, quietIn + 1.5, quietIn + 3]));
	// Beat-quantized overlap candidates (8, 12, 16 beats clamped to 4.5..10s) alongside standard anchors
	const overlapOpts = Array.from(
		new Set([
			clamp(Math.round(beatSec * 8 * 10) / 10, 4.5, 9),
			clamp(Math.round(beatSec * 12 * 10) / 10, 5.5, 9.5),
			clamp(Math.round(beatSec * 16 * 10) / 10, 6.5, 10),
			7,
		]),
	);

	let bestScore = Number.NEGATIVE_INFINITY;
	let bestStyle: MixStyle = "clean";
	let bestCueOut = 0;
	let bestCueIn = 0;
	let bestOverlap = 6;
	let bestProbs = new Array<number>(9).fill(0.5);
	let bestSeq: number[][] = [];
	let bestGlob: number[] = [];

	for (const cueOut of cueOutOpts) {
		for (const cueIn of cueInOpts) {
			for (const overlap of overlapOpts) {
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
				const midClash = glob[8] ?? 0;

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
				if (midClash > 0.36) {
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
				const vocalPenalty = midClash > 0.38 && overlap > 7.5 ? 0.06 : 0;
				const combined =
					0.62 * clamp(topProb, 0, 1) +
					0.32 * probs[7] +
					0.06 * harmonicCompat -
					vocalPenalty;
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

	// Phase-lock cues to nearest strong onset transient when rhythm confidence is clear
	const lockedCueOut =
		tail.beat_conf >= 0.22
			? snapCueToOnset(tail.onset, bestCueOut, true, beatSec, 7)
			: bestCueOut;
	const lockedCueIn =
		head.beat_conf >= 0.22
			? snapCueToOnset(head.onset, bestCueIn, false, beatSec, 5)
			: bestCueIn;

	const bpmGap = bestGlob[2] ?? 0;
	return {
		seconds: Math.round(bestOverlap * 10) / 10,
		cue_out: lockedCueOut,
		cue_in: lockedCueIn,
		style: bestStyle,
		bpm_a: bpmA,
		bpm_b: bpmB,
		beat_ms: clamp(60_000 / bpmA, 320, 950),
		bpm_match: bestProbs[8] >= 0.5 && bpmGap <= 0.095,
		confidence: clamp(bestScore, 0, 1),
		style_scores: bestProbs.slice(0, 7),
		seq: bestSeq,
		glob: bestGlob,
	};
}

export async function analyzeEntry(entry: Entry): Promise<TrackProfile | null> {
	const cached = profiles.get(entry.id);
	if (cached) return cached;
	const existing = inFlight.get(entry.id);
	if (existing) return existing;
	if (typeof OfflineAudioContext === "undefined") return null;

	const job = (async (): Promise<TrackProfile | null> => {
		let rawBuf: ArrayBuffer;
		if (entry.source === "local") {
			const file = await localFile(entry.id);
			if (file.size > 28 * 1024 * 1024) return null;
			rawBuf = await file.arrayBuffer();
		} else {
			const controller = new AbortController();
			const timer = window.setTimeout(() => controller.abort(), 12_000);
			try {
				const res = await fetch(streamUrl(entry.id, "opus"), {
					signal: controller.signal,
				});
				if (!res.ok) return null;
				const len = Number(res.headers.get("content-length") || "0");
				if (len > 22 * 1024 * 1024) return null;
				rawBuf = await res.arrayBuffer();
			} catch {
				return null;
			} finally {
				window.clearTimeout(timer);
			}
		}

		const ctx = new OfflineAudioContext(1, 1, 22050);
		const decoded = await ctx.decodeAudioData(rawBuf);
		const sr = decoded.sampleRate;
		const totalLen = decoded.length;
		const sliceLen = Math.min(totalLen, Math.floor(SLICE_SECONDS * sr));
		if (sliceLen < sr * 3) return null;

		await yieldMain();
		const headRaw = sliceMonoAndRms(decoded, 0, sliceLen);
		const headNorm = normalizeLoudness(headRaw.wav);
		const head = extractTrackFeatures(headNorm, sr, "head");
		const headWave = extractWaveform(headNorm);

		await yieldMain();
		const tailStart = Math.max(0, totalLen - sliceLen);
		const tailRaw = sliceMonoAndRms(decoded, tailStart, sliceLen);
		const tailNorm = normalizeLoudness(tailRaw.wav);
		const tail = extractTrackFeatures(tailNorm, sr, "tail");
		const tailWave = extractWaveform(tailNorm);

		const profile: TrackProfile = {
			head,
			tail,
			headWave,
			tailWave,
			headRms: headRaw.rms,
			tailRms: tailRaw.rms,
			duration: decoded.duration,
		};

		if (profiles.size >= 24) {
			const oldest = profiles.keys().next().value;
			if (oldest) profiles.delete(oldest);
		}
		profiles.set(entry.id, profile);
		return profile;
	})().finally(() => {
		inFlight.delete(entry.id);
	});

	inFlight.set(entry.id, job);
	return job;
}

export function currentModel(): AutomixModel | null {
	return parseAutomixModel(readPreference<unknown>(MODEL_KEY, null));
}

export function activeModel(): AutomixModel {
	return currentModel() ?? DEFAULT_MODEL;
}

export function automixStats() {
	const votes = readPreference<MixVote[]>(VOTES_KEY, []);
	const custom = currentModel() !== null;
	const model = activeModel();
	const studioCount = votes.filter((v) => v.source === "studio").length;
	return {
		version: MODEL_VERSION,
		votes: votes.length,
		studioCount,
		custom,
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

export async function planMix(a: Entry, b: Entry): Promise<HeardMix | null> {
	const outgoing = await analyzeEntry(a);
	if (!outgoing) return null;
	const incoming = await analyzeEntry(b);
	if (!incoming) return null;
	const model = currentModel();
	const plan = nativeMix
		? await invoke<MixPlan>("mix_plan", {
				tail: outgoing.tail,
				head: incoming.head,
				model,
			})
		: planMixLocal(outgoing.tail, incoming.head, model);
	const gainB = clamp(
		outgoing.tailRms / Math.max(incoming.headRms, 0.015),
		0.78,
		1.25,
	);
	return { ...plan, gain_b: gainB, group: pairGroupHash(a.id, b.id) };
}

export async function recordMixVote(vote: MixVote): Promise<boolean> {
	const rows = [...readPreference<MixVote[]>(VOTES_KEY, []), vote].slice(-1024);
	remember(VOTES_KEY, rows);
	if (!nativeMix || rows.length < 12) return false;
	const updated = await invoke<AutomixModel | null>("mix_train", {
		rows,
		current: currentModel(),
	});
	if (updated) {
		remember(MODEL_KEY, updated);
		return true;
	}
	return false;
}

export async function voteMix(mix: HeardMix, rating: 0 | 1) {
	return recordMixVote({
		style: mix.style,
		seq: mix.seq,
		glob: mix.glob,
		rating,
		bpm_match: mix.bpm_match,
		group: mix.group,
		source: "auto",
	});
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
	const votes = readPreference<MixVote[]>(VOTES_KEY, []);
	if (!votes.length) return false;
	// Compatible directly with notebooks/train_automix_colab.ipynb studio_dataset_path!
	downloadJson(`heard-${MODEL_VERSION}-studio-dataset.json`, {
		version: MODEL_VERSION,
		samples: votes.map(({ style, seq, glob, rating, bpm_match, source }) => ({
			style,
			seq,
			glob,
			rating,
			bpm_match,
			source: source ?? "auto",
		})),
	});
	return true;
}

export function importWeights(jsonText: string) {
	try {
		const parsed = parseAutomixModel(JSON.parse(jsonText));
		if (!parsed) return false;
		remember(MODEL_KEY, parsed);
		return true;
	} catch {
		return false;
	}
}

export function resetWeights() {
	localStorage.removeItem(`heard:${MODEL_KEY}`);
}
