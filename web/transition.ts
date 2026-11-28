import type { Entry } from "../packages/core/src/catalog";
import type { MixStyle } from "./automix";
import { localFile } from "./library";
import { backend } from "./music";

export type Transition = "gapless" | "crossfade" | "automix";

type FxGraph = {
	ctx: AudioContext;
	source: MediaElementAudioSourceNode;
	dryGain: GainNode;
	karaokeGain: GainNode;
	filter: BiquadFilterNode;
	gain: GainNode;
	echoSend: GainNode;
	delay: DelayNode;
	feedback: GainNode;
	reverbSend: GainNode;
	cleanupNodes: AudioNode[];
};

export type PreparedDeck = {
	audio: HTMLAudioElement;
	warmFx(): boolean;
	setGain(level: number): void;
	setVocalLevel(level: number): void;
	scheduleFade(
		direction: "in" | "out",
		peakGain: number,
		durationSec: number,
	): boolean;
	rampRate(
		fromRate: number,
		toRate: number,
		durationSec: number,
		preservePitch?: boolean,
	): void;
	applyMixEffect(
		role: "outgoing" | "incoming",
		style: MixStyle,
		duration: number,
		beatMs: number,
		peakGain?: number,
	): void;
	clearMixEffect(): void;
	close(): void;
};

type PitchAudio = HTMLAudioElement & {
	preservesPitch?: boolean;
	webkitPreservesPitch?: boolean;
	mozPreservesPitch?: boolean;
};

let sharedCtx: AudioContext | null = null;
let sharedReverb: AudioBuffer | null = null;

function getSharedContext(): AudioContext | null {
	if (typeof AudioContext === "undefined") return null;
	if (!sharedCtx || sharedCtx.state === "closed") {
		sharedCtx = new AudioContext();
		sharedReverb = null;
	}
	if (sharedCtx.state === "suspended") {
		void sharedCtx.resume().catch(() => {});
	}
	return sharedCtx;
}

function getSharedReverb(ctx: AudioContext): AudioBuffer {
	if (sharedReverb && sharedReverb.sampleRate === ctx.sampleRate) {
		return sharedReverb;
	}
	const seconds = 2.0;
	const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
	const impulse = ctx.createBuffer(2, len, ctx.sampleRate);
	const attack = Math.max(1, Math.floor(ctx.sampleRate * 0.015));
	for (let ch = 0; ch < 2; ch++) {
		const data = impulse.getChannelData(ch);
		let seed = ch === 0 ? 1337 : 7919;
		for (let i = 0; i < len; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const noise = (seed / 0xffffffff) * 2 - 1;
			const env =
				i < attack
					? i / attack
					: (1 - (i - attack) / Math.max(1, len - attack)) ** 2.9;
			data[i] = noise * env * 0.55;
		}
	}
	sharedReverb = impulse;
	return impulse;
}

function setPreservesPitch(audio: HTMLAudioElement, value: boolean) {
	const target = audio as PitchAudio;
	target.preservesPitch = value;
	target.webkitPreservesPitch = value;
	target.mozPreservesPitch = value;
}

function buildEqualPowerCurve(
	direction: "in" | "out",
	peak: number,
	steps = 64,
): Float32Array<ArrayBuffer> {
	const buf = new ArrayBuffer(steps * 4);
	const curve = new Float32Array(buf);
	for (let i = 0; i < steps; i++) {
		const u = i / (steps - 1);
		const env =
			direction === "in"
				? Math.sin((u * Math.PI) / 2)
				: Math.cos((u * Math.PI) / 2);
		curve[i] = Math.max(0, Math.min(1.5, peak * env));
	}
	return curve;
}

/** A prepared deck owns its local object URL and lightweight Web Audio FX + Karaoke chain. */
export function prepare(track: Entry): PreparedDeck {
	const audio = new Audio();
	audio.crossOrigin = "anonymous";
	audio.preload = "auto";
	setPreservesPitch(audio, true);
	let url = "";
	let disposed = false;
	let fx: FxGraph | null = null;
	let currentGain = 1;
	let currentVocal = 1;
	let rateRaf = 0;

	if (track.source === "youtube") {
		const aac =
			audio.canPlayType('audio/webm; codecs="opus"') !== "probably" &&
			audio.canPlayType('audio/mp4; codecs="mp4a.40.2"');
		audio.src = `${backend}/api/stream?id=${encodeURIComponent(track.id)}${aac ? "&codec=aac" : ""}`;
	} else {
		void localFile(track.id)
			.then((file) => {
				if (disposed) return;
				url = URL.createObjectURL(file);
				audio.src = url;
			})
			.catch(() => {
				if (!disposed) audio.dispatchEvent(new Event("error"));
			});
	}

	function stopRateRamp() {
		if (rateRaf) {
			cancelAnimationFrame(rateRaf);
			rateRaf = 0;
		}
	}

	function rampRate(
		fromRate: number,
		toRate: number,
		durationSec: number,
		preservePitch = true,
	) {
		stopRateRamp();
		const start = Math.max(0.25, Math.min(1.35, fromRate));
		const end = Math.max(0.25, Math.min(1.35, toRate));
		setPreservesPitch(audio, preservePitch);
		audio.playbackRate = start;
		if (durationSec <= 0.05 || Math.abs(start - end) < 0.002) {
			audio.playbackRate = end;
			return;
		}
		const t0 = performance.now();
		const totalMs = durationSec * 1000;
		const tick = () => {
			if (disposed) {
				stopRateRamp();
				return;
			}
			const u = Math.min(1, (performance.now() - t0) / totalMs);
			const eased = u * u * (3 - 2 * u);
			audio.playbackRate = start + (end - start) * eased;
			if (u < 1) rateRaf = requestAnimationFrame(tick);
			else rateRaf = 0;
		};
		rateRaf = requestAnimationFrame(tick);
	}

	function ensureFx(): FxGraph | null {
		if (disposed) return null;
		if (fx) {
			if (fx.ctx.state === "suspended") void fx.ctx.resume().catch(() => {});
			return fx;
		}
		const ctx = getSharedContext();
		if (!ctx) return null;
		try {
			const source = ctx.createMediaElementSource(audio);

			// Dry stereo path (100% unity when karaoke is off)
			const dryGain = ctx.createGain();
			dryGain.gain.value = currentVocal;

			// Native C++ Mid-Side vocal attenuation path (< 0.1% CPU):
			// Preserves stereo sub-bass (< 220 Hz) + stereo side instruments (L-R / R-L)
			const splitter = ctx.createChannelSplitter(2);
			const merger = ctx.createChannelMerger(2);

			const lowL = ctx.createBiquadFilter();
			lowL.type = "lowpass";
			lowL.frequency.value = 220;
			lowL.Q.value = 0.7;
			const lowR = ctx.createBiquadFilter();
			lowR.type = "lowpass";
			lowR.frequency.value = 220;
			lowR.Q.value = 0.7;

			const hiL = ctx.createBiquadFilter();
			hiL.type = "highpass";
			hiL.frequency.value = 220;
			hiL.Q.value = 0.7;
			const hiR = ctx.createBiquadFilter();
			hiR.type = "highpass";
			hiR.frequency.value = 220;
			hiR.Q.value = 0.7;

			const sidePosL = ctx.createGain();
			sidePosL.gain.value = 0.65;
			const sideNegR = ctx.createGain();
			sideNegR.gain.value = -0.65;

			const sidePosR = ctx.createGain();
			sidePosR.gain.value = 0.65;
			const sideNegL = ctx.createGain();
			sideNegL.gain.value = -0.65;

			// Subtle mid ghost so mono-heavy tracks keep natural fullness
			const ghostL = ctx.createGain();
			ghostL.gain.value = 0.08;
			const ghostR = ctx.createGain();
			ghostR.gain.value = 0.08;

			const karaokeGain = ctx.createGain();
			karaokeGain.gain.value = 1 - currentVocal;

			const voiceBus = ctx.createGain();

			source.connect(dryGain);
			dryGain.connect(voiceBus);

			source.connect(splitter);
			splitter.connect(lowL, 0);
			splitter.connect(lowR, 1);
			splitter.connect(hiL, 0);
			splitter.connect(hiR, 1);

			lowL.connect(merger, 0, 0);
			lowR.connect(merger, 0, 1);

			hiL.connect(sidePosL);
			hiR.connect(sideNegR);
			sidePosL.connect(merger, 0, 0);
			sideNegR.connect(merger, 0, 0);

			hiR.connect(sidePosR);
			hiL.connect(sideNegL);
			sidePosR.connect(merger, 0, 1);
			sideNegL.connect(merger, 0, 1);

			hiL.connect(ghostL);
			hiR.connect(ghostR);
			ghostL.connect(merger, 0, 0);
			ghostR.connect(merger, 0, 1);

			merger.connect(karaokeGain);
			karaokeGain.connect(voiceBus);

			// Transition FX chain
			const filter = ctx.createBiquadFilter();
			filter.type = "allpass";
			const gain = ctx.createGain();
			gain.gain.value = currentGain;

			const delay = ctx.createDelay(1.2);
			delay.delayTime.value = 0.5;
			const feedback = ctx.createGain();
			feedback.gain.value = 0;
			const echoTone = ctx.createBiquadFilter();
			echoTone.type = "lowpass";
			echoTone.frequency.value = 2400;
			const echoSend = ctx.createGain();
			echoSend.gain.value = 0;

			const convolver = ctx.createConvolver();
			convolver.buffer = getSharedReverb(ctx);
			const reverbTone = ctx.createBiquadFilter();
			reverbTone.type = "lowpass";
			reverbTone.frequency.value = 3200;
			const reverbSend = ctx.createGain();
			reverbSend.gain.value = 0;

			voiceBus.connect(filter);
			filter.connect(gain);
			gain.connect(ctx.destination);

			voiceBus.connect(echoSend);
			echoSend.connect(delay);
			delay.connect(echoTone);
			echoTone.connect(feedback);
			feedback.connect(delay);
			echoTone.connect(ctx.destination);

			voiceBus.connect(reverbSend);
			reverbSend.connect(convolver);
			convolver.connect(reverbTone);
			reverbTone.connect(ctx.destination);

			audio.volume = 1;
			fx = {
				ctx,
				source,
				dryGain,
				karaokeGain,
				filter,
				gain,
				echoSend,
				delay,
				feedback,
				reverbSend,
				cleanupNodes: [
					source,
					dryGain,
					splitter,
					merger,
					lowL,
					lowR,
					hiL,
					hiR,
					sidePosL,
					sideNegR,
					sidePosR,
					sideNegL,
					ghostL,
					ghostR,
					karaokeGain,
					voiceBus,
					filter,
					gain,
					echoSend,
					delay,
					echoTone,
					feedback,
					reverbSend,
					convolver,
					reverbTone,
				],
			};
			return fx;
		} catch {
			return null;
		}
	}

	return {
		audio,
		warmFx() {
			return Boolean(ensureFx());
		},
		setGain(level: number) {
			currentGain = Math.max(0, Math.min(1.35, level));
			if (fx) {
				const now = fx.ctx.currentTime;
				fx.gain.gain.cancelScheduledValues(now);
				fx.gain.gain.setTargetAtTime(currentGain, now, 0.02);
			} else {
				audio.volume = Math.max(0, Math.min(1, currentGain));
			}
		},
		setVocalLevel(level: number) {
			const clamped = Math.max(0, Math.min(1, level));
			currentVocal = clamped;
			if (clamped < 0.99 && !fx) {
				ensureFx();
			}
			if (fx) {
				const now = fx.ctx.currentTime;
				fx.dryGain.gain.setTargetAtTime(clamped, now, 0.025);
				fx.karaokeGain.gain.setTargetAtTime(1 - clamped, now, 0.025);
			}
		},
		scheduleFade(direction, peakGain, durationSec) {
			const peak = Math.max(0, Math.min(1.35, peakGain));
			const dur = Math.max(0.08, durationSec);
			const graph = ensureFx();
			if (!graph) return false;
			const now = graph.ctx.currentTime;
			const curve = buildEqualPowerCurve(direction, peak);
			currentGain = direction === "in" ? peak : 0;
			graph.gain.gain.cancelScheduledValues(now);
			graph.gain.gain.setValueAtTime(curve[0], now);
			graph.gain.gain.setValueCurveAtTime(curve, now, dur);
			return true;
		},
		rampRate,
		applyMixEffect(role, style, duration, beatMs, peakGain) {
			if (duration <= 0.2) return;
			if (style === "vinyl_brake" && role === "outgoing") {
				const brakeDur = Math.min(Math.max(0.55, duration * 0.45), 1.45);
				rampRate(1, 0.28, brakeDur, false);
			}
			const graph = ensureFx();
			if (!graph) return;
			const now = graph.ctx.currentTime;
			const end = now + duration;
			graph.filter.frequency.cancelScheduledValues(now);
			graph.echoSend.gain.cancelScheduledValues(now);
			graph.feedback.gain.cancelScheduledValues(now);
			graph.reverbSend.gain.cancelScheduledValues(now);
			graph.echoSend.gain.setValueAtTime(0, now);
			graph.feedback.gain.setValueAtTime(0, now);
			graph.reverbSend.gain.setValueAtTime(0, now);

			const sendScale = Math.max(
				0.2,
				Math.min(1, peakGain ?? (currentGain || 0.75)),
			);

			if (style === "clean") {
				// Subtle Apple Music-style warm glue so even clean mixes never sound dry
				if (role === "outgoing") {
					graph.filter.type = "lowpass";
					graph.filter.Q.setValueAtTime(0.6, now);
					graph.filter.frequency.setValueAtTime(18000, now);
					graph.filter.frequency.exponentialRampToValueAtTime(4800, end);
					graph.reverbSend.gain.setValueAtTime(0.14 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(0.02, end);
				} else {
					graph.filter.type = "allpass";
					graph.reverbSend.gain.setValueAtTime(0.08 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(0, now + duration * 0.45);
				}
			} else if (style === "lowpass_sweep") {
				graph.filter.type = "lowpass";
				graph.filter.Q.setValueAtTime(0.75, now);
				if (role === "outgoing") {
					graph.filter.frequency.setValueAtTime(16000, now);
					graph.filter.frequency.exponentialRampToValueAtTime(720, end);
					graph.reverbSend.gain.setValueAtTime(0.22 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(0.03, end);
				} else {
					graph.filter.frequency.setValueAtTime(1200, now);
					graph.filter.frequency.exponentialRampToValueAtTime(
						18000,
						now + duration * 0.65,
					);
				}
			} else if (style === "highpass_exit" && role === "outgoing") {
				graph.filter.type = "highpass";
				graph.filter.Q.setValueAtTime(0.7, now);
				graph.filter.frequency.setValueAtTime(28, now);
				graph.filter.frequency.exponentialRampToValueAtTime(
					920,
					now + duration * 0.85,
				);
				graph.reverbSend.gain.setValueAtTime(0.28 * sendScale, now);
				graph.reverbSend.gain.linearRampToValueAtTime(0.04, end);
			} else if (style === "bass_swap") {
				graph.filter.type = "highpass";
				graph.filter.Q.setValueAtTime(0.65, now);
				const holdUntil = now + duration * 0.45;
				const swapDone = now + duration * 0.65;
				if (role === "outgoing") {
					graph.filter.frequency.setValueAtTime(28, now);
					graph.filter.frequency.exponentialRampToValueAtTime(240, holdUntil);
					graph.reverbSend.gain.setValueAtTime(0.14 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(0.02, end);
				} else {
					graph.filter.frequency.setValueAtTime(240, now);
					graph.filter.frequency.setValueAtTime(240, holdUntil);
					graph.filter.frequency.exponentialRampToValueAtTime(24, swapDone);
				}
			} else if (style === "echo_out" && role === "outgoing") {
				graph.filter.type = "lowpass";
				graph.filter.frequency.setValueAtTime(14000, now);
				graph.filter.frequency.exponentialRampToValueAtTime(1600, end);
				graph.delay.delayTime.setValueAtTime(
					Math.max(0.24, Math.min(0.95, beatMs / 1000)),
					now,
				);
				graph.echoSend.gain.setValueAtTime(0.32 * sendScale, now);
				graph.echoSend.gain.linearRampToValueAtTime(0, end);
				graph.feedback.gain.setValueAtTime(0.38, now);
				graph.feedback.gain.linearRampToValueAtTime(0.04, end);
				graph.reverbSend.gain.setValueAtTime(0.18 * sendScale, now);
				graph.reverbSend.gain.linearRampToValueAtTime(0.02, end);
			} else if (style === "reverb_wash") {
				if (role === "outgoing") {
					graph.filter.type = "lowpass";
					graph.filter.frequency.setValueAtTime(15000, now);
					graph.filter.frequency.exponentialRampToValueAtTime(2600, end);
					graph.reverbSend.gain.setValueAtTime(0.46 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(0.04, end);
				} else {
					graph.filter.type = "allpass";
					graph.reverbSend.gain.setValueAtTime(0.18 * sendScale, now);
					graph.reverbSend.gain.linearRampToValueAtTime(
						0,
						now + duration * 0.5,
					);
				}
			} else if (style === "vinyl_brake" && role === "outgoing") {
				graph.filter.type = "lowpass";
				graph.filter.Q.setValueAtTime(1.0, now);
				graph.filter.frequency.setValueAtTime(16000, now);
				graph.filter.frequency.exponentialRampToValueAtTime(
					560,
					now + Math.min(duration * 0.5, 1.5),
				);
			}
		},
		clearMixEffect() {
			stopRateRamp();
			setPreservesPitch(audio, true);
			if (audio.playbackRate !== 1) audio.playbackRate = 1;
			if (!fx) return;
			const now = fx.ctx.currentTime;
			fx.filter.frequency.cancelScheduledValues(now);
			fx.filter.type = "allpass";
			fx.echoSend.gain.cancelScheduledValues(now);
			fx.feedback.gain.cancelScheduledValues(now);
			fx.reverbSend.gain.cancelScheduledValues(now);
			fx.echoSend.gain.setValueAtTime(0, now);
			fx.feedback.gain.setValueAtTime(0, now);
			fx.reverbSend.gain.setValueAtTime(0, now);
		},
		close() {
			if (disposed) return;
			disposed = true;
			stopRateRamp();
			audio.pause();
			audio.removeAttribute("src");
			audio.load();
			if (fx) {
				for (const node of fx.cleanupNodes) {
					try {
						node.disconnect();
					} catch {
						/* Ignore already disconnected nodes. */
					}
				}
				fx = null;
			}
			if (url) URL.revokeObjectURL(url);
		},
	};
}

/** Listen to a copy of the outgoing signal; the audible media element stays untouched. */
export function tailMeter(audio: HTMLAudioElement) {
	const source = audio as HTMLAudioElement & {
		captureStream?: () => MediaStream;
	};
	if (!source.captureStream || typeof AudioContext === "undefined") return null;
	const stream = source.captureStream();
	if (!stream.getAudioTracks().length) return null;
	const context = getSharedContext();
	if (!context) return null;
	const input = context.createMediaStreamSource(stream);
	const analyser = context.createAnalyser();
	input.connect(analyser);
	const samples = new Float32Array(analyser.fftSize);
	return {
		quiet() {
			if (context.state !== "running") return false;
			analyser.getFloatTimeDomainData(samples);
			return (
				samples.reduce((sum, value) => sum + value * value, 0) /
					samples.length <
				0.001
			);
		},
		close() {
			try {
				input.disconnect();
				analyser.disconnect();
			} catch {
				/* Ignore */
			}
		},
	};
}
