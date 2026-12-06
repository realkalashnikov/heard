import type { TrackFeatures } from "./automix";

export const HZ = 25;
export const EDGE_SECONDS = 40;
const LUFS_OFFSET = -0.691;
const ABSOLUTE_GATE = 10 ** ((-70 - LUFS_OFFSET) / 10);

export type PhraseMark = { at: number; strength: number };
export type EdgeAnalysis = {
	seconds: number;
	vocal: number[];
	weighted_power: number[];
	peak: number[];
	phrases: PhraseMark[];
};

// BS.1770 K-weighting shelf and RLB (highpass) at the decode sample rate.
function kWeight(sampleRate: number) {
	const shelf = Math.tan((Math.PI * 1681.97445) / sampleRate);
	const shelfQ = 0.70717524;
	const shelfDen = 1 + shelf / shelfQ + shelf * shelf;
	const vh = 10 ** (3.99984385 / 20);
	const vb = vh ** 0.49966677;
	const b0 = (vh + vb * shelf / shelfQ + shelf * shelf) / shelfDen;
	const b1 = (2 * (shelf * shelf - vh)) / shelfDen;
	const b2 = (vh - vb * shelf / shelfQ + shelf * shelf) / shelfDen;
	const a1 = (2 * (shelf * shelf - 1)) / shelfDen;
	const a2 = (1 - shelf / shelfQ + shelf * shelf) / shelfDen;
	const rlb = Math.tan((Math.PI * 38.13547) / sampleRate);
	const rlbQ = 0.500327;
	const rlbDen = 1 + rlb / rlbQ + rlb * rlb;
	const r1 = (2 * (rlb * rlb - 1)) / rlbDen;
	const r2 = (1 - rlb / rlbQ + rlb * rlb) / rlbDen;
	let s1 = 0;
	let s2 = 0;
	let h1 = 0;
	let h2 = 0;
	return (sample: number) => {
		const shelfOut = b0 * sample + s1;
		s1 = b1 * sample - a1 * shelfOut + s2;
		s2 = b2 * sample - a2 * shelfOut;
		const out = shelfOut + h1;
		h1 = -2 * shelfOut - r1 * out + h2;
		h2 = shelfOut - r2 * out;
		return out;
	};
}

export function sampleEdge(decoded: AudioBuffer, start: number, length: number): {
	wav: Float32Array;
	edge: EdgeAnalysis;
} {
	const sampleRate = decoded.sampleRate;
	const left = decoded.getChannelData(0);
	const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
	const weightLeft = kWeight(sampleRate);
	const weightRight = right ? kWeight(sampleRate) : null;
	const wav = new Float32Array(length);
	const hop = Math.round(sampleRate / HZ);
	const lowAlpha = 1 - Math.exp((-2 * Math.PI * 220) / sampleRate);
	const highAlpha = 1 - Math.exp((-2 * Math.PI * 3400) / sampleRate);
	const vocal: number[] = [];
	const weighted_power: number[] = [];
	const peak: number[] = [];
	let lLow = 0;
	let rLow = 0;
	let lHigh = 0;
	let rHigh = 0;
	for (let offset = 0; offset < length; offset += hop) {
		let power = 0;
		let maxSample = 0;
		let center = 0;
		let side = 0;
		let bass = 0;
		const end = Math.min(length, offset + hop);
		for (let i = offset; i < end; i++) {
			const l = left[start + i];
			const r = right?.[start + i] ?? l;
			wav[i] = (l + r) / 2;
			const kl = weightLeft(l);
			const kr = weightRight?.(r) ?? 0;
			power += kl * kl + kr * kr;
			maxSample = Math.max(maxSample, Math.abs(l), Math.abs(r));
			lLow += lowAlpha * (l - lLow);
			rLow += lowAlpha * (r - rLow);
			lHigh += highAlpha * (l - lHigh);
			rHigh += highAlpha * (r - rHigh);
			const lMid = lHigh - lLow;
			const rMid = rHigh - rLow;
			center += (lMid + rMid) ** 2;
			side += (lMid - rMid) ** 2;
			bass += lLow * lLow + rLow * rLow;
		}
		weighted_power.push(power / (end - offset));
		peak.push(maxSample);
		// Centered midrange is a vocal cue; a centered instrument can score too.
		vocal.push((right ? 1 : 0.65) * center / (center + 1.8 * side + bass + 0.001));
	}
	return {
		wav,
		edge: { seconds: length / sampleRate, vocal, weighted_power, peak, phrases: [] },
	};
}

function mean(values: number[], from: number, to: number): number {
	let sum = 0;
	for (let i = from; i < to; i++) sum += values[i];
	return sum / Math.max(1, to - from);
}

export function phraseMarks(features: TrackFeatures, vocal: number[]): PhraseMark[] {
	const { rms, low, high, onset, bpm, beat_conf } = features;
	const beat = (60 * HZ) / bpm;
	const marks = new Map<number, number>();
	const span = 2 * HZ;
	function novelty(at: number) {
		const before = Math.max(0, at - span);
		const after = Math.min(rms.length, at + span);
		return [rms, low, high, vocal].reduce((sum, band) => (
			sum + Math.abs(mean(band, before, at) - mean(band, at, after))
		), 0) / 4;
	}
	// Fit phase independently on overlapping 16 s windows. Fold salient beats
	// into a 4/4 bar and use changes in the spectral envelope as phrase evidence.
	if (beat_conf >= 0.18) {
		const stride = 8 * HZ;
		for (let start = 0; start + stride / 2 < rms.length; start += stride) {
			const end = Math.min(rms.length - 1, start + 2 * stride);
			let phase = 0;
			let best = 0;
			for (let offset = 0; offset < Math.round(beat); offset++) {
				let score = 0;
				for (let frame = start + offset; frame < end; frame += beat) {
					const at = Math.round(frame);
					score += Math.max(onset[at - 1] ?? 0, onset[at], onset[at + 1] ?? 0);
				}
				if (score > best) {
					best = score;
					phase = offset;
				}
			}
			const accents = [0, 0, 0, 0];
			const counts = [0, 0, 0, 0];
			const beats: { at: number; change: number }[] = [];
			for (let frame = start + phase; frame < end; frame += beat) {
				const at = Math.round(frame);
				const change = novelty(at);
				const index = beats.length % 4;
				accents[index] += onset[at] + 0.6 * low[at] + 2 * change;
				counts[index]++;
				beats.push({ at, change });
			}
			const bars = accents.map((value, index) => value / Math.max(1, counts[index]));
			const downbeat = bars.indexOf(Math.max(...bars));
			for (let i = downbeat; i < beats.length; i += 4) {
				const { at, change } = beats[i];
				const strength = Math.min(1, 0.28 * beat_conf + 0.35 * onset[at] + 2.6 * change);
				if (strength > 0.2) marks.set(at, Math.max(marks.get(at) ?? 0, strength));
			}
		}
	}
	for (let at = span; at + span < rms.length; at += HZ / 5) {
		const change = novelty(at);
		if (change > 0.17 && change >= novelty(at - HZ / 5) && change > novelty(at + HZ / 5)) {
			marks.set(at, Math.max(marks.get(at) ?? 0, Math.min(0.85, 2.8 * change)));
		}
	}
	return [...marks].map(([frame, strength]) => ({ at: frame / HZ, strength }));
}

export function measureLoudness(power: number[], start: number, end: number): number | null {
	const blocks: number[] = [];
	// 400 ms blocks at 75% overlap (alternating 80/120 ms on the 25 Hz grid).
	for (let i = 0; start + Math.round(i * 2.5) + 10 <= end; i++) {
		const frame = start + Math.round(i * 2.5);
		const energy = mean(power, frame, frame + 10);
		if (energy >= ABSOLUTE_GATE) blocks.push(energy);
	}
	if (!blocks.length) return null;
	const gate = mean(blocks, 0, blocks.length) * 0.1;
	const audible = blocks.filter((energy) => energy >= gate);
	return LUFS_OFFSET + 10 * Math.log10(mean(audible, 0, audible.length));
}

export function matchingGain(
	a: EdgeAnalysis | undefined,
	b: EdgeAnalysis | undefined,
	fromA: number,
	toA: number,
	fromB: number,
	toB: number,
): number {
	if (!a || !b) return 1;
	const loudnessA = measureLoudness(a.weighted_power, fromA, Math.min(toA, a.weighted_power.length));
	const loudnessB = measureLoudness(b.weighted_power, fromB, Math.min(toB, b.weighted_power.length));
	const gain = loudnessA !== null && loudnessB !== null
		? Math.max(0.65, Math.min(1.25, 10 ** ((loudnessA - loudnessB) / 20)))
		: 1;
	const peakB = Math.max(0.01, ...b.peak.slice(fromB, toB));
	return Math.min(gain, 0.89125 / peakB);
}
