import type { TrackFeatures } from "./automix";
import { HZ, measureLoudness } from "./automix-analysis";

export type MixReason = "end" | "silence" | "fade" | "tail" | "pulse" | "bass";

// A cue discards audio. Measure both original channels before normalization and
// leave two frames for the attack/decay and a possibly partial last frame.
export function edgeTiming(track: TrackFeatures, outgoing: boolean) {
	const edge = track.edge;
	const natural = { cue: 0, soft: 0, level: null };
	if (!edge || !edge.peak.length) return natural;
	const level = measureLoudness(edge.weighted_power, 0, edge.weighted_power.length);
	if (level === null || level < -55) return natural;
	const floor = Math.min(10 ** (-50 / 20), Math.max(...edge.peak) * 0.01);
	const index = (i: number) => outgoing ? edge.peak.length - 1 - i : i;
	let quiet = 0;
	while (quiet < edge.peak.length && edge.peak[index(quiet)] <= floor) quiet++;
	if (quiet === edge.peak.length) return natural;
	const trim = quiet >= 5 ? Math.min(quiet - 2, 6 * HZ) : 0;
	// The quieter part of a fade is still music: it can overlap, never be cut.
	const threshold = 10 ** ((Math.min(level - 13, -20) + 0.691) / 10);
	let soft = 0;
	while (soft < 3 * HZ && edge.weighted_power[index(trim + soft)] < threshold) soft++;
	return { cue: trim / HZ, soft: soft / HZ, level };
}

function phraseAt(track: TrackFeatures, at: number) {
	let strength = 0;
	for (const mark of track.edge?.phrases ?? []) {
		strength = Math.max(strength, mark.strength * (1 - Math.abs(at - mark.at) / 0.16));
	}
	return strength;
}

// Compare actual attacks at 40 ms resolution, not the model's 16 pooled bins.
// Changing overlap shifts A's start; it must never move B past its first note.
function rhythm(tail: TrackFeatures, head: TrackFeatures, end: number, start: number, frames: number, rate: number) {
	let matched = 0;
	let attacksA = 0;
	let attacksB = 0;
	let vocalFrames = 0;
	let bass = 0;
	for (let i = 0; i < frames; i++) {
		const a = end - frames + i;
		const b = start + Math.round(i * rate);
		const hitA = tail.onset[a] > 0.24;
		const hitB = head.onset[b] > 0.24;
		if (hitA) attacksA++;
		if (hitB) attacksB++;
		if (hitA && hitB) matched++;
		if (tail.rms[a] > 0.08 && head.rms[b] > 0.08 &&
			(tail.edge?.vocal[a] ?? 1) > 0.48 && (head.edge?.vocal[b] ?? 1) > 0.48) vocalFrames++;
		bass += tail.low[a] * head.low[b];
	}
	const lock = matched >= 3 ? matched / Math.max(attacksA, attacksB) : 0;
	return { lock, voices: vocalFrames / frames, bass: bass / frames };
}

export function transitionOptions(tail: TrackFeatures, head: TrackFeatures, harmony: number) {
	const a = edgeTiming(tail, true);
	const b = edgeTiming(head, false);
	const end = tail.rms.length - Math.round(a.cue * HZ);
	const start = Math.round(b.cue * HZ);
	const available = Math.min(end, head.rms.length - start) / HZ;
	const options: { seconds: number; score: number; bass: number; rate: number; reason: MixReason }[] = [];
	if (a.level === null || b.level === null || available < 3) return { cueOut: 0, cueIn: 0, options };
	const cueOut = a.cue;
	const cueIn = b.cue;
	// Follow an existing decay or fade-in. Don't bury an immediate attack under
	// a new fade, or fade a final syllable over a full-level intro.
	if (a.soft + b.soft >= 0.4 && a.soft >= 0.16 && b.soft >= 0.08) {
		const length = Math.round(Math.min(2.4, a.soft + b.soft, available / 3) * HZ);
		const { voices } = rhythm(tail, head, end, start, length, 1);
		if (voices <= 0.08) options.push({ seconds: length / HZ, score: 0.55, bass: 0, rate: 1, reason: "fade" });
	}
	// A full-level first attack needs unity gain from its first sample. Overlap
	// only an already decaying, low-peak tail, never a sustained ending.
	if (b.soft < 0.08 && a.soft >= 0.48 && tail.edge && head.edge && Math.abs(a.level - b.level) <= 8) {
		const peak = tail.edge.peak;
		let length = 0;
		while (length < Math.round(Math.min(1.8, a.soft, available / 3) * HZ) && peak[end - length - 1] <= 0.08) length++;
		if (length >= 10) {
			const first = Math.max(...peak.slice(end - length, end - length + 5));
			const last = Math.max(...peak.slice(end - 5, end));
			const { voices } = rhythm(tail, head, end, start, length, 1);
			if (last < first * 0.5 && voices <= 0.08) options.push({ seconds: length / HZ, score: 0.52, bass: 0, rate: 1, reason: 'tail' });
		}
	}
	const beat = 60 / tail.bpm;
	const ratio = tail.bpm / head.bpm;
	const rate = [ratio, ratio * 2, ratio / 2].reduce((x, y) => Math.abs(x - 1) <= Math.abs(y - 1) ? x : y);
	const tonal = (f: TrackFeatures) => Math.max(...f.chroma) - Math.min(...f.chroma) > 0.1;
	if (Math.min(tail.beat_conf, head.beat_conf) >= 0.35 && Math.abs(1 - rate) <= 0.03 &&
		harmony >= 0.72 && tonal(tail) && tonal(head) && Math.abs(a.level - b.level) <= 8) {
		const frames = new Set<number>();
		for (const count of [4, 8, 12]) {
			const bar = Math.round(count * beat * HZ);
			for (let shift = -4; shift <= 4; shift++) frames.add(bar + shift);
		}
		for (const length of frames) {
			const seconds = length / HZ;
			if (seconds < 1.4 || seconds > Math.min(7, available / 2)) continue;
			const { lock, voices, bass } = rhythm(tail, head, end, start, length, rate);
			if (lock < 0.5 || voices > 0.08) continue;
			const phrase = Math.max(phraseAt(tail, (end - length) / HZ), phraseAt(head, cueIn));
			if (seconds > 4.5 && phrase < 0.35) continue;
			const score = 0.48 * lock + 0.21 * phrase + 0.15 * harmony - voices - 0.02 * Math.abs(seconds - 8 * beat);
			options.push({ seconds, score, bass, rate, reason: "pulse" });
		}
	}
	return { cueOut, cueIn, options };
}
