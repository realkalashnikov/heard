import type { Entry } from "../packages/core/src/catalog";
import type { Recipe } from "../packages/core/src/mix-learning";
import type { MixStyle } from "./automix";
import { isAtmosFile, spatialOutput, type SpatialOutput } from "./atmos";
import { linkedFileId, localRecording } from "./library";
import { licensedStreamUrl, streamUrl } from "./music";

export type Transition = "gapless" | "crossfade" | "automix";

type FxGraph = {
	ctx: AudioContext;
	source: MediaElementAudioSourceNode;
	analyser: AnalyserNode;
	processedAnalyser: AnalyserNode;
	dryGain: GainNode;
	karaokeGain: GainNode;
	filter: BiquadFilterNode;
	bass: BiquadFilterNode;
	filtered: GainNode;
	reference: GainNode;
	wet: GainNode;
	gain: GainNode;
	output: GainNode;
	echoSend: GainNode;
	delay: DelayNode;
	feedback: GainNode;
	reverbSend: GainNode;
	cleanupNodes: AudioNode[];
};

export type MixTweaks = Recipe["tweaks"];

export type PreparedDeck = {
	audio: HTMLAudioElement;
	readonly source: "stream" | "licensed" | "file";
	readonly effectsRunning: boolean;
	readonly atmos: boolean;
	readonly spatial: SpatialOutput;
	readOutputRms(): number | null;
	refreshOutput(): void;
	warmFx(allowSuspended?: boolean): boolean;
	sharedTime(): number | null;
	setGain(level: number): void;
	setOutputLevel(level: number): void;
	glideGain(level: number, timeConstantSec?: number): void;
	setVocalLevel(level: number): void;
	scheduleFade(
		direction: "in" | "out",
		peakGain: number,
		durationSec: number,
		startTime?: number,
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
		startTime?: number,
		reference?: boolean,
	): void;
	clearMixEffect(keepRate?: boolean): void;
	setMixMonitor(bypass: boolean): void;
	matchMixMonitor(): void;
	setMixTweaks(role: "outgoing" | "incoming", tweaks: MixTweaks, start: number, duration: number, beatMs: number): void;
	close(): void;
};

type PitchAudio = HTMLAudioElement & {
	preservesPitch?: boolean;
	webkitPreservesPitch?: boolean;
	mozPreservesPitch?: boolean;
};

let sharedCtx: AudioContext | null = null;
let sharedReverb: AudioBuffer | null = null;
let resuming: { context: AudioContext; activated: boolean; ready: Promise<void> } | null = null;

function getSharedContext(): AudioContext | null {
	if (typeof AudioContext === "undefined") return null;
	if (!sharedCtx || sharedCtx.state === "closed") {
		sharedCtx = new AudioContext();
		sharedReverb = null;
	}
	const activated = navigator.userActivation?.isActive ?? false;
	if (sharedCtx.state === "suspended" && (resuming?.context !== sharedCtx || (activated && !resuming.activated))) {
		const context = sharedCtx;
		const ready = context.resume().catch(() => {});
		const attempt = { context, activated, ready };
		resuming = attempt;
		void ready.then(() => {
			if (resuming === attempt) resuming = null;
		});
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

export function buildEqualPowerCurve(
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

export function bpmMatchRate(bpmA: number, bpmB: number) {
	if (!bpmA || !bpmB) return 1;
	const ratio = bpmA / bpmB;
	const rate = [ratio, ratio * 2, ratio / 2].reduce((best, next) =>
		Math.abs(next - 1) < Math.abs(best - 1) ? next : best,
	);
	return Math.max(0.92, Math.min(1.08, rate));
}

export function bufferedSeconds(audio: HTMLAudioElement) {
	const position = audio.currentTime;
	const ranges = audio.buffered;
	for (let i = 0; i < ranges.length; i++) {
		const end = ranges.end(i);
		if (ranges.start(i) <= position + 0.05 && end >= position) {
			return end - position;
		}
	}
	return 0;
}

/** Called once the incoming media element can advance at its prebuffered cue. */
export function scheduleTransition(
	a: PreparedDeck,
	b: PreparedDeck,
	{ seconds, gainB, style, beatMs, rate = 1, returnToTempo = true, tweaks, reference = false, preserveAttack = false }: {
		preserveAttack?: boolean;
		seconds: number;
		gainB: number;
		style?: MixStyle;
		beatMs: number;
		rate?: number;
		returnToTempo?: boolean;
		tweaks?: MixTweaks;
		reference?: boolean;
	},
) {
	const audioTime = a.sharedTime();
	const clock = audioTime !== null && b.sharedTime() !== null;
	const start = clock ? audioTime + 0.02 : performance.now() / 1000;
	const duration = Math.max(0.08, seconds);
	const scheduled = clock && a.scheduleFade("out", 1, duration, start)
		&& (preserveAttack || b.scheduleFade("in", gainB, duration, start));
	if (!scheduled) {
		a.setGain(1);
		b.setGain(preserveAttack ? 1 : 0);
	} else if (style && (style !== "clean" || reference)) {
		a.applyMixEffect("outgoing", style, duration, beatMs, 1, start, reference);
		b.applyMixEffect("incoming", style, duration, beatMs, gainB, start, reference);
	}
	const wallStart = performance.now() / 1000;
	let lastElapsed = 0;
	function elapsed() {
		if (!scheduled) return performance.now() / 1000 - wallStart;
		const now = a.sharedTime();
		if (now !== null) lastElapsed = Math.max(lastElapsed, now - start);
		return lastElapsed;
	}
	function updateTweaks(next: MixTweaks) {
		if (!scheduled || elapsed() >= duration || !Object.keys(next).length) return;
		a.setMixTweaks("outgoing", next, start, duration, beatMs);
		b.setMixTweaks("incoming", next, start, duration, beatMs);
	}
	if (tweaks) updateTweaks(tweaks);
	let handedOff = false;
	let nextMeter = 0;
	const tailSeconds = reference || (style && style !== "clean" && style !== "bass_swap") || tweaks ? 2.15 : 0.04;
	return {
		duration,
		elapsed,
		updateTweaks,
		update() {
			const time = elapsed();
			if (tweaks && !handedOff && time >= nextMeter) {
				a.matchMixMonitor();
				b.matchMixMonitor();
				nextMeter = time + 0.12;
			}
			if (!handedOff) {
				if (!scheduled) {
					const phase = Math.min(1, time / duration) * Math.PI / 2;
					a.setGain(Math.cos(phase));
					if (!preserveAttack) b.setGain(gainB * Math.sin(phase));
				}
				if (time >= duration) {
					handedOff = true;
					a.audio.pause();
					b.clearMixEffect(true);
					if (rate !== 1 && returnToTempo) b.rampRate(rate, 1, 1.4);
				}
			}
			return { handedOff, finished: time >= duration + tailSeconds };
		},
	};
}

function hold(param: AudioParam, when: number) {
	if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(when);
	else {
		const current = param.value;
		param.cancelScheduledValues(0);
		param.setValueAtTime(current, when);
	}
}

/** A prepared deck owns its local object URL and lightweight Web Audio FX + Karaoke chain. */
export function prepare(track: Entry, { directOutput = false } = {}): PreparedDeck {
	const audio = new Audio();
	audio.crossOrigin = "anonymous";
	audio.preload = "auto";
	setPreservesPitch(audio, true);
	let url = "";
	let disposed = false;
	let fx: FxGraph | null = null;
	let currentGain = 1;
	let outputLevel = 1;
	let currentVocal = 1;
	let rateTimer = 0;

	const fileId = track.source === 'local' ? track.id : linkedFileId(track.id);
	const licensed = !fileId && track.licensedAudio;
	let resolvingMedia = Boolean(fileId || licensed === 'stereo+atmos');
	let atmos = false;
	let output: SpatialOutput = 'unknown';
	let outputCheck = 0;
	const controller = new AbortController();
	async function refreshOutput() {
		const version = ++outputCheck;
		const result = await spatialOutput(navigator.mediaCapabilities);
		if (!disposed && version === outputCheck) {
			output = result;
			audio.dispatchEvent(new Event('heardoutputchange'));
		}
	}
	async function loadLicensed() {
		if (licensed === 'stereo+atmos') {
			await refreshOutput();
			if (disposed) return;
			if (output === 'supported') {
				const spatialUrl = licensedStreamUrl(track.id, true);
				try {
					const head = await fetch(spatialUrl, { method: 'HEAD', credentials: 'omit', cache: 'no-store',
						signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
					atmos = head.ok && head.headers.get('X-Heard-Audio-Format') === 'ec3-joc';
				} catch { /* Use the publisher's stereo edition if its spatial edition cannot be verified. */ }
			}
		}
		if (disposed) return;
		resolvingMedia = false;
		audio.src = licensedStreamUrl(track.id, atmos);
	}
	if (licensed) {
		void loadLicensed();
	} else if (!fileId) {
		const aac =
			audio.canPlayType('audio/webm; codecs="opus"') !== "probably" &&
			Boolean(audio.canPlayType('audio/mp4; codecs="mp4a.40.2"'));
		audio.src = streamUrl(track.id, aac ? "aac" : "opus");
	} else {
		void localRecording(fileId)
			.then(async (recording) => {
				if (disposed) return;
				if (!recording) throw new Error("Arquivo ausente na biblioteca.");
				atmos = recording.formatChecked ? recording.entry.audioFormat === 'ec3-joc' : await isAtmosFile(recording.file);
				if (disposed) return;
				resolvingMedia = false;
				if (atmos) void refreshOutput();
				url = URL.createObjectURL(recording.file);
				audio.src = url;
			})
			.catch(() => {
				if (!disposed) audio.dispatchEvent(new Event("error"));
			});
	}

	function stopRateRamp() {
		if (rateTimer) {
			clearTimeout(rateTimer);
			rateTimer = 0;
		}
	}

	function rampRate(
		fromRate: number,
		toRate: number,
		durationSec: number,
		preservePitch = true,
	) {
		stopRateRamp();
		if (atmos) return;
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
			if (u < 1) rateTimer = window.setTimeout(tick, 24);
			else rateTimer = 0;
		};
		rateTimer = window.setTimeout(tick, 24);
	}

	function ensureFx(allowSuspended = true): FxGraph | null {
		// Connecting to Web Audio decodes to PCM and loses the Atmos object metadata.
		if (disposed || directOutput || resolvingMedia || atmos) return null;
		if (fx) {
			if (fx.ctx.state === "suspended") getSharedContext();
			return fx;
		}
		const ctx = getSharedContext();
		if (!ctx) return null;
		// A browser may allow the media element to play while Web Audio is still suspended.
		if (!allowSuspended && ctx.state !== "running") return null;
		try {
			const source = ctx.createMediaElementSource(audio);

			// Dry stereo path (100% unity when karaoke is off)
			const dryGain = ctx.createGain();
			dryGain.gain.value = currentVocal;

			// Mid-Side vocal attenuation in the Web Audio graph:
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
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 1024;
			voiceBus.connect(analyser);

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

			// The reference and processed signals share the same fade and output level.
			const filter = ctx.createBiquadFilter();
			filter.type = "allpass";
			const bass = ctx.createBiquadFilter();
			bass.type = "lowshelf";
			bass.frequency.value = 180;
			const processedAnalyser = ctx.createAnalyser();
			processedAnalyser.fftSize = 1024;
			const filtered = ctx.createGain();
			filtered.gain.value = 0;
			const reference = ctx.createGain();
			const wet = ctx.createGain();
			wet.gain.value = 0;
			const gain = ctx.createGain();
			gain.gain.value = currentGain;
			const output = ctx.createGain();
			output.gain.value = outputLevel;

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
			filter.connect(bass).connect(filtered).connect(gain);
			bass.connect(processedAnalyser);
			voiceBus.connect(reference).connect(gain);
			gain.connect(output).connect(ctx.destination);
			wet.connect(output);

			voiceBus.connect(echoSend);
			echoSend.connect(delay);
			delay.connect(echoTone);
			echoTone.connect(feedback);
			feedback.connect(delay);
			echoTone.connect(wet);

			voiceBus.connect(reverbSend);
			reverbSend.connect(convolver);
			convolver.connect(reverbTone);
			reverbTone.connect(wet);

			audio.volume = 1;
			fx = {
				ctx,
				source,
				analyser,
				processedAnalyser,
				dryGain,
				karaokeGain,
				filter,
				bass,
				filtered,
				reference,
				wet,
				gain,
				output,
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
					analyser,
					processedAnalyser,
					filter,
					bass,
					filtered,
					reference,
					wet,
					gain,
					output,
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

	const meterSamples = new Float32Array(1024);
	let outputMeter: AnalyserNode | undefined;
	let monitoringMix = false;
	let monitorBypass = false;
	let referenceLevel = 1;
	let processedLevel = 1;
	const referenceSamples = new Float32Array(1024);
	const processedSamples = new Float32Array(1024);
	let vocalResume: Promise<void> | undefined;
	function updateMonitor() {
		if (!fx) return;
		const now = fx.ctx.currentTime;
		const processed = monitoringMix && !monitorBypass;
		for (const [param, level] of [
			[fx.filtered.gain, processed ? processedLevel : 0],
			[fx.reference.gain, processed ? 0 : monitoringMix ? referenceLevel : 1],
			[fx.wet.gain, processed ? 1 : 0],
		] as const) {
			hold(param, now);
			param.setTargetAtTime(level, now, 0.015);
		}
	}

	return {
		audio,
		source: fileId ? 'file' : licensed ? 'licensed' : 'stream',
		get effectsRunning() { return fx?.ctx.state === 'running'; },
		get atmos() { return atmos; },
		get spatial() { return output; },
		// The playback check observes the existing output after volume and effects.
		// Never route a direct/Atmos element through Web Audio just to measure it.
		readOutputRms() {
			if (!fx || fx.ctx.state !== 'running') return null;
			if (!outputMeter) {
				outputMeter = fx.ctx.createAnalyser();
				outputMeter.fftSize = meterSamples.length;
				fx.output.connect(outputMeter);
				fx.cleanupNodes.push(outputMeter);
			}
			outputMeter.getFloatTimeDomainData(meterSamples);
			return Math.sqrt(meterSamples.reduce((sum, x) => sum + x * x, 0) / meterSamples.length);
		},
		refreshOutput() { if (atmos) void refreshOutput(); },
		warmFx(allowSuspended) {
			return Boolean(ensureFx(allowSuspended));
		},
		sharedTime() {
			const graph = ensureFx(false);
			return graph?.ctx.state === "running" ? graph.ctx.currentTime : null;
		},
		setGain(level: number) {
			currentGain = Math.max(0, Math.min(1.35, level));
			if (fx) {
				const now = fx.ctx.currentTime;
				hold(fx.gain.gain, now);
				fx.gain.gain.setTargetAtTime(currentGain, now, 0.02);
			} else {
				audio.volume = Math.min(1, currentGain * outputLevel);
			}
		},
		setOutputLevel(level) {
			outputLevel = Math.max(0, Math.min(1, level));
			if (fx) {
				const now = fx.ctx.currentTime;
				hold(fx.output.gain, now);
				fx.output.gain.setTargetAtTime(outputLevel, now, 0.015);
			} else {
				audio.volume = Math.min(1, currentGain * outputLevel);
			}
		},
		glideGain(level: number, timeConstantSec = 1.5) {
			currentGain = Math.max(0, Math.min(1.35, level));
			if (fx) {
				const now = fx.ctx.currentTime;
				hold(fx.gain.gain, now);
				fx.gain.gain.setTargetAtTime(
					currentGain,
					now,
					Math.max(0.05, timeConstantSec),
				);
			} else {
				audio.volume = Math.min(1, currentGain * outputLevel);
			}
		},
		setVocalLevel(level: number) {
			const clamped = Math.max(0, Math.min(1, level));
			currentVocal = clamped;
			if (atmos || resolvingMedia) return;
			const graph = clamped < 1 ? ensureFx(false) : fx;
			if (graph) {
				const now = graph.ctx.currentTime;
				graph.dryGain.gain.setTargetAtTime(clamped, now, 0.025);
				graph.karaokeGain.gain.setTargetAtTime(1 - clamped, now, 0.025);
			} else if (clamped < 1 && resuming && vocalResume !== resuming.ready) {
				const { context, ready } = resuming;
				vocalResume = ready;
				// Attach after resume; connecting a playing element to a suspended graph silences it.
				void ready.then(() => {
					if (!fx && currentVocal < 1 && context.state === "running") ensureFx(false);
				});
			}
		},
		scheduleFade(direction, peakGain, durationSec, startTime) {
			const peak = Math.max(0, Math.min(1.35, peakGain));
			const dur = Math.max(0.08, durationSec);
			const graph = ensureFx();
			if (!graph) return false;
			const now = graph.ctx.currentTime;
			const t0 = Math.max(now + 0.004, startTime ?? now + 0.004);
			const heldGain = graph.gain.gain.value;
			const curve = buildEqualPowerCurve(direction, peak);
			currentGain = direction === "in" ? peak : 0;
			hold(graph.gain.gain, now);
			graph.gain.gain.setValueAtTime(
				direction === "in" ? 0 : heldGain,
				now,
			);
			graph.gain.gain.setValueCurveAtTime(curve, t0, dur);
			return true;
		},
		rampRate,
		applyMixEffect(role, style, duration, beatMs, peakGain, startTime, reference) {
			if (duration <= 0.2) return;
			if (style === "vinyl_brake" && role === "outgoing") {
				const brakeDur = Math.min(Math.max(0.55, duration * 0.45), 1.45);
				rampRate(1, 0.28, brakeDur, false);
			}
			const graph = ensureFx();
			if (!graph) return;
			monitoringMix = true;
			updateMonitor();
			graph.filter.type = "allpass";
			const now = graph.ctx.currentTime;
			const t0 = Math.max(now + 0.004, startTime ?? now + 0.004);
			const end = t0 + duration;
			graph.filter.frequency.cancelScheduledValues(now);
			graph.filter.Q.cancelScheduledValues(now);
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

			if (reference && style === "clean") {
				// Keep the old coloration only for the blind reference.
				if (role === "outgoing") {
					graph.filter.type = "lowpass";
					graph.filter.Q.setValueAtTime(0.6, t0);
					graph.filter.frequency.setValueAtTime(18000, t0);
					graph.filter.frequency.exponentialRampToValueAtTime(4800, end);
					graph.reverbSend.gain.setValueAtTime(0.14 * sendScale, t0);
					graph.reverbSend.gain.linearRampToValueAtTime(0, end);
				} else {
					graph.filter.type = "allpass";
					graph.reverbSend.gain.setValueAtTime(0.08 * sendScale, t0);
					graph.reverbSend.gain.linearRampToValueAtTime(0, t0 + duration * 0.45);
				}
			} else if (style === "lowpass_sweep") {
				graph.filter.type = "lowpass";
				graph.filter.Q.setValueAtTime(0.75, t0);
				if (role === "outgoing") {
					graph.filter.frequency.setValueAtTime(16000, t0);
					graph.filter.frequency.exponentialRampToValueAtTime(720, end);
					graph.reverbSend.gain.setValueAtTime(0.22 * sendScale, t0);
					graph.reverbSend.gain.linearRampToValueAtTime(0, end);
				} else {
					graph.filter.frequency.setValueAtTime(1200, t0);
					graph.filter.frequency.exponentialRampToValueAtTime(
						18000,
						t0 + duration * 0.65,
					);
				}
			} else if (style === "highpass_exit" && role === "outgoing") {
				graph.filter.type = "highpass";
				graph.filter.Q.setValueAtTime(0.7, t0);
				graph.filter.frequency.setValueAtTime(28, t0);
				graph.filter.frequency.exponentialRampToValueAtTime(
					920,
					t0 + duration * 0.85,
				);
				graph.reverbSend.gain.setValueAtTime(0.28 * sendScale, t0);
				graph.reverbSend.gain.linearRampToValueAtTime(0, end);
			} else if (style === "bass_swap") {
				const holdUntil = t0 + duration * 0.45;
				const swapDone = t0 + duration * (reference ? 0.65 : 0.55);
				if (role === "outgoing") {
					graph.bass.gain.setValueAtTime(0, reference ? t0 : holdUntil);
					graph.bass.gain.linearRampToValueAtTime(reference ? -18 : -12, reference ? holdUntil : swapDone);
					if (reference) {
						graph.reverbSend.gain.setValueAtTime(0.14 * sendScale, t0);
						graph.reverbSend.gain.linearRampToValueAtTime(0, end);
					}
				} else {
					graph.bass.gain.setValueAtTime(reference ? -18 : -12, t0);
					graph.bass.gain.setValueAtTime(reference ? -18 : -12, holdUntil);
					graph.bass.gain.linearRampToValueAtTime(0, swapDone);
				}
			} else if (style === "echo_out" && role === "outgoing") {
				graph.filter.type = "lowpass";
				graph.filter.Q.setValueAtTime(0.7, t0);
				graph.filter.frequency.setValueAtTime(14000, t0);
				graph.filter.frequency.exponentialRampToValueAtTime(1600, end);
				graph.delay.delayTime.setValueAtTime(
					Math.max(0.24, Math.min(0.95, beatMs / 1000)),
					t0,
				);
				graph.echoSend.gain.setValueAtTime(0.32 * sendScale, t0);
				graph.echoSend.gain.linearRampToValueAtTime(
					0,
					t0 + duration * 0.96,
				);
				graph.feedback.gain.setValueAtTime(0.4, t0);
				graph.feedback.gain.linearRampToValueAtTime(0, end + 0.9);
				graph.reverbSend.gain.setValueAtTime(0.18 * sendScale, t0);
				graph.reverbSend.gain.linearRampToValueAtTime(0, end);
			} else if (style === "reverb_wash") {
				if (role === "outgoing") {
					graph.filter.type = "lowpass";
					graph.filter.Q.setValueAtTime(0.65, t0);
					graph.filter.frequency.setValueAtTime(15000, t0);
					graph.filter.frequency.exponentialRampToValueAtTime(2600, end);
					graph.reverbSend.gain.setValueAtTime(0.46 * sendScale, t0);
					graph.reverbSend.gain.linearRampToValueAtTime(0, end);
				} else {
					graph.filter.type = "allpass";
					graph.reverbSend.gain.setValueAtTime(0.18 * sendScale, t0);
					graph.reverbSend.gain.linearRampToValueAtTime(
						0,
						t0 + duration * 0.5,
					);
				}
			} else if (style === "vinyl_brake" && role === "outgoing") {
				graph.filter.type = "lowpass";
				graph.filter.Q.setValueAtTime(1.0, t0);
				graph.filter.frequency.setValueAtTime(16000, t0);
				graph.filter.frequency.exponentialRampToValueAtTime(
					560,
					t0 + Math.min(duration * 0.5, 1.5),
				);
			}
		},
		setMixMonitor(bypass) {
			monitorBypass = bypass;
			updateMonitor();
		},
		matchMixMonitor() {
			if (!fx || !monitoringMix) return;
			fx.analyser.getFloatTimeDomainData(referenceSamples);
			fx.processedAnalyser.getFloatTimeDomainData(processedSamples);
			let referencePower = 0;
			let processedPower = 0;
			for (let i = 0; i < referenceSamples.length; i++) {
				referencePower += referenceSamples[i] ** 2;
				processedPower += processedSamples[i] ** 2;
			}
			if (referencePower < 0.02) return;
			const ratio = Math.sqrt(processedPower / referencePower);
			referenceLevel += (Math.max(0.25, Math.min(1, ratio)) - referenceLevel) * 0.22;
			processedLevel += (Math.max(0.25, Math.min(1, 1 / ratio)) - processedLevel) * 0.22;
			const param = monitorBypass ? fx.reference.gain : fx.filtered.gain;
			param.setTargetAtTime(monitorBypass ? referenceLevel : processedLevel, fx.ctx.currentTime, 0.05);
		},
		setMixTweaks(role, tweaks, start, duration, beatMs) {
			if (!fx) return;
			const now = fx.ctx.currentTime;
			const at = Math.max(now + 0.004, start);
			const end = start + duration;
			if (at >= end) return;
			monitoringMix = true;
			updateMonitor();
			const incoming = role === "incoming";
			const bassEnd = start + duration * 0.6;
			const bassTarget = tweaks.bassSwap ? -18 : 0;
			const filter = fx.filter;
			if (tweaks.filterHz !== undefined) filter.type = tweaks.filterHz < 18000 ? "lowpass" : "allpass";
			for (const [param, value] of [
				[filter.frequency, tweaks.filterHz],
				[filter.Q, tweaks.resonance],
				[fx.delay.delayTime, tweaks.echoBeats === undefined ? undefined : Math.min(1.15, beatMs / 1000 * tweaks.echoBeats)],
			] as const) {
				if (value === undefined) continue;
				hold(param, now);
				param.setTargetAtTime(value, at, 0.025);
			}
			if (tweaks.bassSwap !== undefined) {
				const param = fx.bass.gain;
				hold(param, now);
				if (tweaks.bassSwap && bassEnd > at) {
					if (at === start) param.setValueAtTime(incoming ? bassTarget : 0, at);
					param.linearRampToValueAtTime(incoming ? 0 : bassTarget, bassEnd);
				} else param.setTargetAtTime(incoming ? 0 : bassTarget, at, 0.025);
			}
			for (const [param, level] of [
				[fx.echoSend.gain, tweaks.echo === undefined ? undefined : incoming ? 0 : tweaks.echo],
				[fx.feedback.gain, tweaks.echo === undefined ? undefined : incoming || tweaks.echo === 0 ? 0 : 0.35],
				[fx.reverbSend.gain, tweaks.reverb === undefined ? undefined : tweaks.reverb * (incoming ? 0.5 : 1)],
			] as const) {
				if (level === undefined) continue;
				hold(param, now);
				const settled = Math.min(at + 0.06, end);
				param.linearRampToValueAtTime(level, settled);
				param.linearRampToValueAtTime(0, end);
			}
		},
		clearMixEffect(keepRate = false) {
			if (!keepRate) {
				stopRateRamp();
				setPreservesPitch(audio, true);
				if (audio.playbackRate !== 1) audio.playbackRate = 1;
			}
			if (!fx) return;
			const now = fx.ctx.currentTime;
			monitoringMix = false;
			referenceLevel = 1;
			processedLevel = 1;
			updateMonitor();
			hold(fx.bass.gain, now);
			fx.bass.gain.setTargetAtTime(0, now, 0.02);
			fx.filter.frequency.cancelScheduledValues(now);
			fx.filter.Q.cancelScheduledValues(now);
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
			controller.abort();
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
