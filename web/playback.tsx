import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import type { Entry } from "../packages/core/src/catalog";
import type { Taste } from '../packages/core/src/mix-taste';
import {
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
	type SponsorSegment,
	nextSponsorSkip,
	parseSponsorSegments,
} from "../packages/core/src/sponsorblock";
import { analyzeEntry, type HeardMix, type MixStyle, planMix } from "./automix";
import type { SpatialOutput } from './atmos';
import { readPreference, remember } from "./library";
import { watchMediaClock } from './media-clock';
import { streamUrl } from './music';
import { directStreamFailure, streamNeedsSession, streamSessionFailure } from "./stream-failure";
import { canUseYouTubeFallback, rememberYouTubeFallback } from "./youtube-fallback";
import {
	bpmMatchRate,
	bufferedSeconds,
	type PreparedDeck,
	prepare,
	scheduleTransition,
	type Transition,
} from "./transition";

export type QueueItem = { key: string; track: Entry; auto?: boolean };

export type ActiveMix = {
	from: QueueItem;
	toKey: string;
	mode: Exclude<Transition, "gapless">;
	style?: MixStyle;
	manual?: boolean;
	duration: number;
	elapsed: () => number;
};

type SavedSession = {
	queue: QueueItem[];
	key: string;
	position: number;
	playing: boolean;
	videoChoice?: "youtube";
	directOutput?: true;
};

type LiveDeckSlot = {
	key: string;
	deck: PreparedDeck;
};

const SESSION_KEY = "heard:session-playback";
const EMPTY_SESSION: SavedSession = { queue: [], key: "", position: 0, playing: false };
const liveGlobal = globalThis as typeof globalThis & {
	__heardLiveDeck?: LiveDeckSlot;
};

function readSession(): SavedSession | null {
	try {
		const raw =
			sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<SavedSession>;
		if (!Array.isArray(parsed.queue) || typeof parsed.key !== "string") {
			return null;
		}
		return {
			queue: parsed.queue,
			key: parsed.key,
			position:
				typeof parsed.position === "number" && Number.isFinite(parsed.position)
					? Math.max(0, parsed.position)
					: 0,
			playing: Boolean(parsed.playing),
			directOutput: parsed.directOutput === true ? true : undefined,
			// Older sessions saved an automatic video fallback. Keep the occurrence and time, not that choice.
			videoChoice: parsed.videoChoice === "youtube" ? "youtube" : undefined,
		};
	} catch {
		return null;
	}
}

function writeSession(patch: Partial<SavedSession>) {
	try {
		const previous = readSession() ?? EMPTY_SESSION;
		const next = { ...previous, ...patch };
		if (patch.key !== undefined && patch.key !== previous.key) {
			next.position = patch.position ?? 0;
			next.playing = patch.playing ?? Boolean(patch.key);
			next.videoChoice = patch.videoChoice;
			next.directOutput = patch.directOutput;
		}
		const serialized = JSON.stringify({
			...next,
			queue: next.queue.map((item) =>
				item.track.source === "local"
					? { ...item, track: { ...item.track, cover: undefined } }
					: item,
			),
		});
		sessionStorage.setItem(SESSION_KEY, serialized);
		localStorage.setItem(SESSION_KEY, serialized);
	} catch {
		/* Ignore storage quota issues. */
	}
}

let pendingRestore: Pick<SavedSession, 'key' | 'position' | 'playing' | 'directOutput'> | null =
	(() => {
		const saved = readSession();
		if (!saved || !saved.key) return null;
		return {
			key: saved.key,
			position: saved.position,
			playing: saved.playing,
			directOutput: saved.directOutput,
		};
	})();

export type Transport = {
	position(): number;
	wantsPlayback(): boolean;
	pause(): void;
	resume(): void;
	seek(seconds: number): void;
	prepareStep?(targetKey: string): boolean;
	volume(value: number): void;
	vocals(value: number): void;
};
export type TransportEvent = {
	status: "loading" | "playing" | "paused" | "ended" | "error";
	position: number;
	duration: number;
	message?: string;
	needsGesture?: boolean;
	audioFormat?: 'ec3-joc';
	spatialOutput?: SpatialOutput;
};
type Handoff = { event: TransportEvent; visual?: ActiveMix };
export type RepeatMode = "off" | "all" | "one";
export type DeckProps = {
	onHandoff: (message: string) => void;
	owner?: string;
	taste: Taste[];
	itemKey: string;
	next?: QueueItem;
	transition: Transition;
	onAdvance: (key: string, handoff?: Handoff) => void;
	onMix: (mix: HeardMix, from: string, to: string, key: string) => void;
	onMixEnd: (mix: ActiveMix) => void;
	onStepMix: (mix: ActiveMix) => void;
	track: Entry;
	onEvent: (event: TransportEvent) => void;
	onStreamFailure: (key: string) => boolean;
	onStalledEffects: (key: string) => void;
	onNotice?: (message: string) => void;
	controls: React.RefObject<Transport | null>;
	volume: number;
	vocalLevel: number;
	skipPromotions: boolean;
	sponsorCategories: SponsorCategory[];
};

export function AudioDeck({
	onHandoff,
	owner,
	taste,
	itemKey,
	next,
	transition,
	onAdvance,
	onMix,
	onMixEnd,
	onStepMix,
	track,
	controls,
	onEvent,
	onStreamFailure,
	onStalledEffects,
	onNotice,
	volume,
	vocalLevel,
	skipPromotions,
	sponsorCategories,
}: DeckProps) {
	const spare = useRef<{
		key: string;
		deck: ReturnType<typeof prepare>;
	} | null>(null);
	const back = useRef<LiveDeckSlot | null>(null);
	const tail = useRef<{
		deck: PreparedDeck;
		fade: ReturnType<typeof scheduleTransition>;
		visual: ActiveMix | null;
		sample?: HeardMix;
		owner?: string;
	} | null>(null);
	const stepSource = useRef<{ from: QueueItem; deck: PreparedDeck; targetKey: string } | null>(null);
	const plan = useRef({ next, transition, onAdvance, onMix, onMixEnd, onStepMix, taste, owner, onHandoff });
	plan.current = { next, transition, onAdvance, onMix, onMixEnd, onStepMix, taste, owner, onHandoff };
	const latest = useRef({
		onEvent,
		onStreamFailure,
		onStalledEffects,
		onNotice,
		volume,
		vocalLevel,
		skipPromotions,
		sponsorCategories,
	});
	latest.current = {
		onEvent,
		onStreamFailure,
		onStalledEffects,
		onNotice,
		volume,
		vocalLevel,
		skipPromotions,
		sponsorCategories,
	};
	const syncVolumeRef = useRef<((value: number) => void) | null>(null);
	const refreshSponsorRef = useRef<
		((enabled: boolean, categories: SponsorCategory[]) => void) | null
	>(null);

	useEffect(() => {
		syncVolumeRef.current?.(volume);
	}, [volume]);

	useEffect(() => {
		refreshSponsorRef.current?.(skipPromotions, sponsorCategories);
	}, [skipPromotions, sponsorCategories]);

	useEffect(() => {
		let active = true;
		const prepared = spare.current?.key === itemKey ? spare.current : back.current?.key === itemKey ? back.current : null;
		const restore = pendingRestore?.key === itemKey ? pendingRestore : null;
		const hotDeck =
			liveGlobal.__heardLiveDeck?.key === itemKey && !restore
				? liveGlobal.__heardLiveDeck.deck
				: null;
		const deck = hotDeck ?? (prepared?.key === itemKey && !restore?.directOutput
			? prepared.deck : prepare(track, { directOutput: restore?.directOutput }));
		if (spare.current && spare.current.deck !== deck) spare.current.deck.close();
		if (back.current && back.current.deck !== deck) back.current.deck.close();
		back.current = null;
		let fading = tail.current;
		tail.current = null;
		let outgoing = stepSource.current;
		stepSource.current = null;
		if (outgoing && (outgoing.targetKey !== itemKey || restore || deck.atmos)) {
			outgoing.deck.close();
			outgoing = null;
		}
		// CRITICAL: Never close the outgoing deck while it is still fading out in `fading`!
		if (
			liveGlobal.__heardLiveDeck &&
			liveGlobal.__heardLiveDeck.deck !== deck &&
			liveGlobal.__heardLiveDeck.deck !== outgoing?.deck &&
			liveGlobal.__heardLiveDeck.deck !== fading?.deck
		) {
			liveGlobal.__heardLiveDeck.deck.close();
		}
		liveGlobal.__heardLiveDeck = { key: itemKey, deck };
		spare.current = null;
		const audio = deck.audio;
		pendingRestore = null;
		let deferredSeek = restore?.position ?? null;
		let wantsPlayback = hotDeck ? !audio.paused : restore?.playing ?? true;
		let needsGesture = false;
		let playAttempt = 0;
		let playPending = false;
		let triedAlternate = false;

		function tryPlay() {
			if (!wantsPlayback || !active) return;
			const attempt = ++playAttempt;
			playPending = true;
			if (
				plan.current.transition !== "gapless" ||
				latest.current.vocalLevel < 1
			) {
				// Wake a previously attached graph during the gesture, before awaiting play().
				deck.warmFx(false);
			}
			void audio.play().catch((error: unknown) => {
				if (!active || attempt !== playAttempt || !wantsPlayback) return;
				if (error instanceof DOMException && error.name === "NotAllowedError") {
					needsGesture = true;
					emit("paused");
				} else if (!(error instanceof DOMException && error.name === "AbortError")) {
					onError();
				}
			}).finally(() => { if (attempt === playAttempt) playPending = false; });
		}
		function startIfRequested() {
			if (wantsPlayback && !needsGesture && !playPending && audio.paused && !audio.ended && !audio.error) tryPlay();
		}
		const positionOf = () => deferredSeek ?? (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
		const persistNow = () => {
			writeSession({
				key: itemKey,
				position: positionOf(),
				playing: wantsPlayback && !audio.ended,
			});
		};
		let advancing = false;
		let pendingHandoff: { deck: PreparedDeck } | null = null;
		let plannedKey = "";
		let plannedTaste = plan.current.taste;
		let mixPlan: HeardMix | null = null;
		let planStatus = 'Análise não iniciada';
		let mixTimer = 0;
		let preanalyzedSelf = false;
		let waitTimer = 0;
		let buffering = false;
		let volumeLevel = latest.current.volume / 100;
		let fadeTimer = 0;
		let stepTimeout = 0;
		function abandonStep() {
			if (!outgoing) return;
			clearTimeout(stepTimeout);
			outgoing.deck.close();
			outgoing = null;
			deck.setGain(1);
		}

		// The queue changes on the click. Only overlap once the chosen recording is playing.
		function startStep() {
			if (!outgoing) return;
			const mode = plan.current.transition;
			const prior = outgoing.deck;
			const seconds = Math.min(0.58, prior.audio.duration - prior.audio.currentTime - 0.03, audio.duration - 0.1);
			if (mode === 'gapless' || deck.atmos || prior.audio.paused || prior.audio.readyState < 3 ||
				!Number.isFinite(seconds) || seconds < 0.1 || !deck.effectsRunning || !prior.effectsRunning) {
				abandonStep();
				return;
			}
			clearTimeout(stepTimeout);
			const fade = scheduleTransition(prior, deck, { seconds, gainB: 1, beatMs: 0 });
			const visual: ActiveMix = { from: outgoing.from, toKey: itemKey, mode, manual: true, duration: fade.duration, elapsed: fade.elapsed };
			fading = { deck: prior, fade, visual };
			outgoing = null;
			plan.current.onStepMix(visual);
			fadeTimer = window.setTimeout(updateFade, 16);
		}
		function clearWait() {
			if (waitTimer) {
				window.clearTimeout(waitTimer);
				waitTimer = 0;
			}
		}

		function cancelHandoff() {
			clearTimeout(mixTimer);
			mixTimer = 0;
			const handoff = pendingHandoff;
			pendingHandoff = null;
			handoff?.deck.audio.pause();
		}

		function clearActiveMix() {
			if (!fading?.visual) return;
			const visual = fading.visual;
			fading.visual = null;
			plan.current.onMixEnd(visual);
		}

		function finishFade(interrupted = false) {
			if (fadeTimer) {
				clearTimeout(fadeTimer);
				fadeTimer = 0;
			}
			if (!fading) return;
			clearActiveMix();
			if (back.current?.deck !== fading.deck) fading.deck.close();
			fading = null;
			if (interrupted) deck.clearMixEffect();
			deck.glideGain(1, interrupted ? 0.06 : 1.8);
		}

		function updateFade() {
			if (!active || !fading) {
				fadeTimer = 0;
				return;
			}
			const result = fading.fade.update();
			if (result.handedOff && fading.visual?.manual && !fading.deck.audio.error &&
				fading.deck.audio.buffered.length && fading.deck.audio.buffered.start(0) < 0.05) {
				// Rewind the already buffered occurrence for Previous, without opening a third stream.
				fading.deck.clearMixEffect();
				fading.deck.setGain(0);
				fading.deck.audio.currentTime = 0;
				back.current = { key: fading.visual.from.key, deck: fading.deck };
			}
			if (result.handedOff) {
				const { sample, visual } = fading;
				if (sample && fading.owner === plan.current.owner && visual?.toKey === itemKey && !audio.paused && !audio.error && !fading.deck.audio.error && !buffering) {
					plan.current.onMix(sample, visual.from.track.title, track.title, itemKey);
				}
				clearActiveMix();
			}
			if (result.finished) {
				finishFade();
				return;
			}
			fadeTimer = window.setTimeout(updateFade, result.handedOff ? 80 : 16);
		}

		if (fading) {
			fadeTimer = window.setTimeout(updateFade, 16);
		} else if (outgoing) {
			deck.setGain(0);
			// A cold or stalled source must not leave the old song playing under a new title.
			stepTimeout = window.setTimeout(abandonStep, 350);
		} else {
			deck.setGain(1);
		}
		deck.setOutputLevel(volumeLevel);
		let ready = false;
		let rawSponsor: unknown = null;
		let segments: SponsorSegment[] = [];
		const skipped = new Set<number>();
		let sponsorRequest: AbortController | undefined;
		let sponsorQuery = "";
		let failureRequest: AbortController | undefined;

		function durationOf() {
			return Number.isFinite(audio.duration) && audio.duration > 0
				? audio.duration
				: track.seconds;
		}

		function emit(status: TransportEvent["status"], message?: string) {
			if (!active) return;
			latest.current.onEvent({
				status,
				position: positionOf(),
				duration: durationOf(),
				message,
				needsGesture,
				audioFormat: deck.atmos ? 'ec3-joc' : undefined,
				spatialOutput: deck.atmos ? deck.spatial : undefined,
			});
		}

		function checkSkip() {
			if (!active || audio.paused || audio.readyState < 1 || !latest.current.skipPromotions || !segments.length) return;
			const hit = nextSponsorSkip(segments, audio.currentTime, skipped);
			if (!hit) return;
			skipped.add(hit.index);
			const dur = durationOf();
			audio.currentTime =
				dur > 0
					? Math.min(Math.max(0, dur - 0.05), hit.segment.end)
					: hit.segment.end;
			const label =
				SPONSOR_CATEGORY_LABELS[hit.segment.category as SponsorCategory] ??
				hit.segment.category;
			latest.current.onNotice?.(`SponsorBlock pulou: ${label}`);
		}

		function refreshSegments(
			enabled = latest.current.skipPromotions,
			categories = latest.current.sponsorCategories,
		) {
			const dur = durationOf();
			if (enabled && rawSponsor && dur > 0 && categories.length > 0) {
				segments = parseSponsorSegments(rawSponsor, dur, categories);
				checkSkip();
			} else {
				segments = [];
			}
		}

		syncVolumeRef.current = (value: number) => {
			volumeLevel = Math.max(0, Math.min(1, value / 100));
			deck.setOutputLevel(volumeLevel);
			outgoing?.deck.setOutputLevel(volumeLevel);
			fading?.deck.setOutputLevel(volumeLevel);
			pendingHandoff?.deck.setOutputLevel(volumeLevel);
		};
		deck.setVocalLevel(latest.current.vocalLevel);
		refreshSponsorRef.current = loadSponsorSegments;

		controls.current = {
			position: positionOf,
			wantsPlayback: () => wantsPlayback && !audio.ended,
			prepareStep: targetKey => {
				if (plan.current.transition === 'gapless' || !wantsPlayback || deck.atmos ||
					advancing || audio.ended || audio.paused || audio.seeking || audio.readyState < 3 || !deck.effectsRunning) return false;
				cancelHandoff();
				finishFade(true);
				stepSource.current = { from: { key: itemKey, track }, deck, targetKey };
				return true;
			},
			pause: () => {
				++playAttempt;
				playPending = false;
				wantsPlayback = false;
				needsGesture = false;
				clearWait();
				abandonStep();
				cancelHandoff();
				finishFade(true);
				audio.pause();
				persistNow();
				emit("paused");
			},
			resume: () => {
				failureRequest?.abort();
				failureRequest = undefined;
				wantsPlayback = true;
				needsGesture = false;
				persistNow();
				emit("loading");
				// Imports may still be resolving. The metadata handler starts the resolved source.
				if (audio.src) tryPlay();
			},
			seek: (seconds) => {
				if (!Number.isFinite(seconds)) return;
				abandonStep();
				cancelHandoff();
				finishFade(true);
				deferredSeek = Math.max(0, seconds);
				applySeek();
				persistNow();
				emit(!ready && wantsPlayback ? "loading" : audio.paused ? "paused" : audio.readyState < 3 ? "loading" : "playing");
			},
			volume: (value) => {
				syncVolumeRef.current?.(value);
			},
			vocals: (value) => {
				latest.current.vocalLevel = value;
				deck.setVocalLevel(value);
				outgoing?.deck.setVocalLevel(value);
				fading?.deck.setVocalLevel(value);
				tail.current?.deck.setVocalLevel(value);
				pendingHandoff?.deck.setVocalLevel(value);
			},
		};

		function applySeek() {
			if (deferredSeek === null || audio.readyState < 1) return;
			const duration = durationOf();
			const time = duration > 0 ? Math.min(deferredSeek, Math.max(0, duration - 0.05)) : deferredSeek;
			deferredSeek = null;
			if (Math.abs(audio.currentTime - time) > 0.001) audio.currentTime = time;
			checkSkip();
		}
		const onLoadedMetadata = () => {
			applySeek();
			loadSponsorSegments(latest.current.skipPromotions, latest.current.sponsorCategories);
			refreshSegments();
			if (!wantsPlayback || needsGesture) emit("paused");
			else if (!ready || buffering) {
				emit("loading");
				// On iOS preloading may stop at metadata until play() asks for audio frames.
				if (!ready && audio.readyState >= 1) startIfRequested();
			}
		};
		const onCanPlay = () => {
			if (audio.readyState < 3) return;
			clearWait();
			applySeek();
			if (ready || audio.seeking) return;
			ready = true;
			if (!wantsPlayback || needsGesture) emit("paused");
			else startIfRequested();
		};
		const onPlaying = () => {
			if (!wantsPlayback || audio.paused) return;
			clearWait();
			buffering = false;
			ready = true;
			needsGesture = false;
			if (plan.current.transition !== "gapless" || latest.current.vocalLevel < 1) deck.warmFx(false);
			deck.setVocalLevel(latest.current.vocalLevel);
			startStep();
			checkSkip();
			persistNow();
			emit("playing");
		};
		const onWaiting = () => {
			if (buffering || waitTimer) return;
			waitTimer = window.setTimeout(() => {
				waitTimer = 0;
				if (!audio.paused && !audio.ended && audio.readyState < 3) {
					buffering = true;
					emit("loading");
				}
			}, 250);
		};
		const onPause = () => {
			clearWait();
			buffering = false;
			if (audio.paused && !audio.ended && !audio.error && !needsGesture && !(triedAlternate && !ready && deferredSeek !== null)) {
				if (wantsPlayback && !advancing) latest.current.onNotice?.('O dispositivo ou navegador pausou o áudio. Use Reproduzir para continuar.');
				abandonStep();
				cancelHandoff();
				finishFade(true);
				wantsPlayback = false;
				persistNow();
				emit("paused");
			}
		};
		function advance(overlap: number, mix: HeardMix | null = null) {
			const mixOwner = plan.current.owner;
			const next = plan.current.next;
			if (pendingHandoff) return true;
			if (!next || spare.current?.key !== next.key || advancing) return false;
			const incomingDeck = spare.current.deck;
			if (overlap > 0 && (deck.atmos || incomingDeck.atmos)) return false;
			const incoming = incomingDeck.audio;
			const gapless = overlap <= 0;
			if (gapless) {
				if (!audio.ended && (incoming.readyState < 3 || incoming.seeking || incoming.error)) return false;
				finishFade(true);
				const cue = mix?.cue_in ?? 0;
				if (Math.abs(incoming.currentTime - cue) > 0.035) incoming.currentTime = cue;
			}
			function advanceWithoutOverlap() {
				advancing = true;
				plan.current.onAdvance(incomingKey);
				return true;
			}
			const incomingKey = next.key;
			if (incoming.readyState < 3 || incoming.seeking || incoming.error) {
				return gapless && advanceWithoutOverlap();
			}
			const rate = !gapless && mix?.bpm_match && mix.style !== "vinyl_brake"
				? bpmMatchRate(mix.bpm_a, mix.bpm_b) : 1;
			const seconds = Math.min(overlap, (incoming.duration - incoming.currentTime - 0.15) / rate);
			if (!gapless && (!Number.isFinite(seconds) || seconds <= 0.08
				|| (incoming.readyState < 4 && bufferedSeconds(incoming) < seconds * rate))) return false;
			const mode = plan.current.transition;
			const handoff = { deck: incomingDeck };
			pendingHandoff = handoff;
			incomingDeck.setVocalLevel(latest.current.vocalLevel);
			incomingDeck.setOutputLevel(volumeLevel);
			const preserveAttack = mix?.reason === 'tail';
			incomingDeck.setGain(gapless || preserveAttack ? 1 : 0);
			incomingDeck.rampRate(rate, rate, 0);
			void incoming.play().then(() => {
				if (pendingHandoff !== handoff) return;
				pendingHandoff = null;
				if ((!audio.ended && (audio.paused || audio.seeking)) || plan.current.next?.key !== incomingKey || plan.current.transition !== mode) {
					incoming.pause();
					if (audio.ended) onEnded();
					return;
				}
				const left = durationOf() - audio.currentTime - 0.02 - (mix?.cue_out ?? 0);
				if (mix && !preserveAttack && !gapless && !audio.ended && left < overlap - 0.12) {
					// A late play() missed the attack. Do not squeeze a bar into a partial beat.
					incoming.pause();
					incomingDeck.clearMixEffect();
					incoming.currentTime = mix.cue_in;
					return;
				}
				advancing = true;
				let visual: ActiveMix | undefined;
				if (mode !== "gapless" && !gapless && left > 0.08) {
					const style = mix?.style;
					const fade = scheduleTransition(deck, incomingDeck, {
						preserveAttack,
						seconds: Math.min(seconds, left),
						gainB: mix?.gain_b ?? 1,
						style,
						beatMs: mix?.beat_ms ?? 500,
						rate,
					});
					visual = {
						from: { key: itemKey, track },
						toKey: incomingKey,
						mode,
						style,
						duration: fade.duration,
						elapsed: fade.elapsed,
					};
					tail.current = { deck, fade, visual, owner: mixOwner, sample: mix ? { ...mix, seconds: fade.duration } : undefined };
				} else {
					incomingDeck.setGain(1);
					incomingDeck.rampRate(1, 1, 0);
				}
				if (!visual && mode === 'automix' && mixOwner === plan.current.owner) {
					const reason = deck.atmos || incomingDeck.atmos ? 'Saída espacial direta' : !mix ? planStatus :
						mix.seconds ? 'Entrada fora da janela ou sem buffer suficiente' : mix.reason === 'silence' ? 'Somente corte de silêncio' : 'Sem combinação segura';
					plan.current.onHandoff(`${track.title} ⇢ ${next.track.title} · Sem sobreposição · ${reason}`);
				}
				plan.current.onAdvance(incomingKey, {
					event: {
						status: "playing",
						position: incoming.currentTime,
						duration: Number.isFinite(incoming.duration) ? incoming.duration : next.track.seconds,
					},
					visual,
				});
			}).catch(() => {
				if (pendingHandoff !== handoff) return;
				pendingHandoff = null;
				if (!audio.ended) return;
				if (gapless && plan.current.next?.key === incomingKey) advanceWithoutOverlap();
				else onEnded();
			});
			return true;
		}
		function preparedMix() {
			const next = plan.current.next;
			const incoming = spare.current?.deck;
			if (!next || spare.current?.key !== next.key || !incoming || deck.atmos || incoming.atmos ||
				plan.current.transition !== "automix" || plannedTaste !== plan.current.taste || plannedKey !== next.key || !mixPlan ||
				!(incoming.audio.duration >= mixPlan.seconds * 1.08 + mixPlan.cue_in)) return null;
			return mixPlan;
		}
		function scheduleMix() {
			const mix = preparedMix();
			if (!active || !mix || !wantsPlayback || audio.paused || audio.seeking || audio.ended || audio.readyState < 3 ||
				buffering || advancing || fading || pendingHandoff || mixTimer || deferredSeek !== null) return false;
			const left = audio.duration - audio.currentTime - mix.cue_out;
			if (left <= 0 || (!mix.seconds && left <= 0.006)) return mix.cue_out > 0 && advance(0, mix);
			const delay = left - mix.seconds;
			if (delay <= 0.006) {
				if (mix.reason === 'tail' && left >= 0.16) return advance(Math.min(left, mix.seconds), mix);
				return mix.seconds > 0 && delay >= -0.08 && advance(mix.seconds, mix);
			}
			// Wake just before the cue, then consult the media clock again after buffering or a seek.
			if (delay < 0.4 && (mix.seconds || mix.cue_out)) {
				mixTimer = window.setTimeout(() => {
					mixTimer = 0;
					if (preparedMix() === mix) scheduleMix();
				}, Math.max(4, (delay - 0.004) * 1000 / audio.playbackRate));
			}
			return false;
		}
		const onEnded = () => {
			if (!advancing && !advance(0, preparedMix())) {
				persistNow();
				emit("ended");
			}
		};
		function onError() {
			if (!active || failureRequest) return;
			abandonStep();
			clearWait();
			sponsorRequest?.abort();
			cancelHandoff();
			finishFade(true);
			if (needsGesture) return emit("paused");
			if (deck.source === 'file') {
				emit("error", deck.atmos ? "Este dispositivo não conseguiu reproduzir o arquivo Dolby Atmos (E-AC-3 JOC)." : "Arquivo ausente ou formato não suportado neste dispositivo.");
				return;
			}
			if (deck.source === 'licensed') {
				emit('error', 'Não foi possível tocar a edição da distribuidora neste dispositivo.');
				return;
			}
			if (deck.source === 'stream' && audio.src && !triedAlternate) {
				const aac = new URL(audio.src).searchParams.get('codec') !== 'aac';
				if (audio.canPlayType(aac ? 'audio/mp4; codecs="mp4a.40.2"' : 'audio/webm; codecs="opus"')) {
					triedAlternate = true;
					deferredSeek = positionOf();
					++playAttempt;
					playPending = ready = buffering = false;
					sponsorQuery = '';
					audio.src = streamUrl(track.id, aac ? 'aac' : 'opus');
					emit(wantsPlayback ? 'loading' : 'paused');
					startIfRequested();
					return;
				}
			}
			// A paused preload must never open a video. Skip the diagnostic HEAD when
			// the listener already chose what to do with a failed catalog stream.
			if (deck.source === "stream" && !isTauri() && audio.src && canUseYouTubeFallback()) {
				if (!wantsPlayback) return emit("paused");
				if (latest.current.onStreamFailure(itemKey)) return;
			}
			if (isTauri() || !audio.src || !wantsPlayback) {
				emit("error", directStreamFailure);
				return;
			}
			const controller = new AbortController();
			failureRequest = controller;
			const attempt = playAttempt;
			const timer = window.setTimeout(() => controller.abort(), 6000);
			void streamNeedsSession(audio.src, controller.signal).then((needsSession) => {
				if (!active || attempt !== playAttempt || !wantsPlayback) return;
				emit("error", needsSession ? streamSessionFailure : directStreamFailure);
			}).finally(() => {
				clearTimeout(timer);
				if (failureRequest === controller) failureRequest = undefined;
			});
		}
		const onTimeUpdate = () => checkSkip();

		audio.addEventListener("loadedmetadata", onLoadedMetadata);
		audio.addEventListener("durationchange", onLoadedMetadata);
		audio.addEventListener("canplay", onCanPlay);
		audio.addEventListener("seeked", onCanPlay);
		audio.addEventListener("playing", onPlaying);
		audio.addEventListener("waiting", onWaiting);
		audio.addEventListener("pause", onPause);
		audio.addEventListener("ended", onEnded);
		audio.addEventListener("error", onError);
		audio.addEventListener("timeupdate", onTimeUpdate);

		function loadSponsorSegments(enabled: boolean, categories: SponsorCategory[]) {
			const eligible = enabled && categories.length && audio.readyState >= 1 && !audio.error
				&& deck.source === 'stream' && track.source === "youtube" && /^[\w-]{11}$/.test(track.id);
			const query = eligible ? new URLSearchParams({ videoID: track.id, categories: JSON.stringify(categories), actionTypes: '["skip"]' }).toString() : "";
			if (sponsorQuery === query) return;
			sponsorQuery = query;
			sponsorRequest?.abort();
			rawSponsor = null;
			segments = [];
			skipped.clear();
			if (!query) return;
			const controller = new AbortController();
			sponsorRequest = controller;
			const timer = window.setTimeout(() => controller.abort(), 7000);
			void fetch(`https://sponsor.ajay.app/api/skipSegments?${query}`, { signal: controller.signal })
				.then((response) => response.ok ? response.json() : []) // 404: no matching segments.
				.then((data) => {
					if (!active || controller.signal.aborted) return;
					rawSponsor = data;
					refreshSegments();
				})
				.catch(() => {}) // Optional metadata must never change the transport state.
				.finally(() => window.clearTimeout(timer));
		}
		loadSponsorSegments(latest.current.skipPromotions, latest.current.sponsorCategories);
		const onVisibilityChange = () => {
			if (document.visibilityState === "hidden") persistNow();
			else deck.refreshOutput();
		};
		const onOutputChange = () => { if (deck.atmos && audio.paused && !audio.error && !wantsPlayback) emit('paused'); };
		audio.addEventListener('heardoutputchange', onOutputChange);
		navigator.mediaDevices?.addEventListener('devicechange', deck.refreshOutput);
		window.addEventListener("pagehide", persistNow);
		document.addEventListener("visibilitychange", onVisibilityChange);

		// Ignore the automatic cue when the user explicitly chose the start of this song.
		if (outgoing && audio.readyState >= 1 && audio.currentTime > 0.001) audio.currentTime = 0;
		if (audio.error) onError();
		else if (hotDeck && audio.paused && audio.readyState >= 2) {
			ready = true;
			emit("paused");
		} else if (!audio.paused && audio.readyState >= 3) onPlaying();
		else if (audio.readyState >= 3) onCanPlay();
		else if (audio.readyState >= 1) onLoadedMetadata();
		else emit(wantsPlayback ? "loading" : "paused");
		if (hotDeck) persistNow();

		let saveTick = 0;
		const stalled = watchMediaClock();
		const timer = window.setInterval(() => {
			const shouldAdvance = !audio.paused && !audio.ended && !audio.seeking && audio.readyState >= 3 && !buffering && !advancing;
			const watchEffects = shouldAdvance && deck.effectsRunning && wantsPlayback && !needsGesture && !audio.error
				&& !fading && !pendingHandoff && deferredSeek === null && audio.playbackRate > 0 && bufferedSeconds(audio) >= 1;
			if (stalled(watchEffects ? audio.currentTime : null, performance.now())) {
				latest.current.onNotice?.('O áudio com efeitos parou de avançar. Retomando com saída direta.');
				latest.current.onStalledEffects(itemKey);
				return;
			}
			if (shouldAdvance) {
				// Persist session every ~10s instead of 1s to avoid main-thread localStorage stutters
				saveTick = (saveTick + 1) % 40;
				if (saveTick === 0) persistNow();
				checkSkip();
				const { next } = plan.current;
				const nextDeck = spare.current?.key === next?.key ? spare.current?.deck : undefined;
				const transition = deck.atmos || nextDeck?.atmos ? 'gapless' : plan.current.transition;
				const remaining = audio.duration - audio.currentTime;
				// Pre-warm current deck Web Audio graph early when transition or karaoke may use it
				if (transition !== "gapless" && audio.currentTime >= 2) {
					deck.warmFx(false);
				}
				// Analyze outgoing track early so planMix never decodes both tracks back-to-back near the end
				if (
					!preanalyzedSelf &&
					transition === "automix" &&
					audio.currentTime >= 2.5
				) {
					preanalyzedSelf = true;
					void analyzeEntry(track).catch(() => {});
				}
				if (
					next &&
					transition === "automix" &&
					(next.key !== plannedKey || plannedTaste !== plan.current.taste) &&
					(remaining <= 55 || audio.duration <= 65)
				) {
					plannedKey = next.key;
					const preferences = plan.current.taste;
					plannedTaste = preferences;
					planStatus = 'Análise ainda em andamento no fim da faixa';
					mixPlan = null;
					void planMix(track, next.track, plan.current.taste)
						.then((planned) => {
							if (!active || plannedKey !== next.key || plannedTaste !== preferences) return;
							mixPlan = planned;
							planStatus = planned ? 'Próxima faixa indisponível no ponto de entrada' : 'Áudio integral indisponível para análise';
						})
						.catch(() => { if (plannedKey === next.key && plannedTaste === preferences) planStatus = 'Falha ao analisar o par'; });
				}
				const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
				const preload = remaining <= 35 || (transition !== 'gapless' && !saveData &&
					!fading && !outgoing && audio.currentTime > 0.35 && bufferedSeconds(audio) >= 3);
				if (next && next.key !== spare.current?.key && preload) {
					cancelHandoff();
					spare.current?.deck.close();
					if (back.current?.key === next.key) {
						spare.current = back.current;
						back.current = null;
					} else spare.current = { key: next.key, deck: prepare(next.track) };
					spare.current.deck.setGain(0);
				}
				const prepared = spare.current;
				const incoming = prepared && prepared.key === next?.key ? prepared.deck : undefined;
				const mix = preparedMix();
				if (!pendingHandoff && incoming && incoming.audio.readyState >= 1) {
					if (transition !== "gapless" && incoming.audio.readyState >= 3) incoming.warmFx(false);
					const cue = mix?.cue_in ?? 0;
					if (Math.abs(incoming.audio.currentTime - cue) > 0.035) incoming.audio.currentTime = cue;
				}
				if (
					next &&
					!fading &&
					transition !== "gapless" &&
					remaining > 0 &&
					remaining <= 25
				) {
					if (mix && scheduleMix()) return;
					if (transition === "crossfade") {
						if (remaining <= Math.min(4, audio.duration / 3) && advance(remaining)) return;
					}
				}
				emit("playing");
			}
		}, 250);

		return () => {
			active = false;
			abandonStep();
			cancelHandoff();
			clearWait();
			clearTimeout(fadeTimer);
			window.removeEventListener("pagehide", persistNow);
			audio.removeEventListener('heardoutputchange', onOutputChange);
			navigator.mediaDevices?.removeEventListener('devicechange', deck.refreshOutput);
			document.removeEventListener("visibilitychange", onVisibilityChange);
			clearInterval(timer);
			sponsorRequest?.abort();
			failureRequest?.abort();
			controls.current = null;
			syncVolumeRef.current = null;
			refreshSponsorRef.current = null;
			clearActiveMix();
			audio.removeEventListener("loadedmetadata", onLoadedMetadata);
			audio.removeEventListener("durationchange", onLoadedMetadata);
			audio.removeEventListener("canplay", onCanPlay);
			audio.removeEventListener("seeked", onCanPlay);
			audio.removeEventListener("playing", onPlaying);
			audio.removeEventListener("waiting", onWaiting);
			audio.removeEventListener("pause", onPause);
			audio.removeEventListener("ended", onEnded);
			audio.removeEventListener("error", onError);
			audio.removeEventListener("timeupdate", onTimeUpdate);
			if (fading && fading.deck !== back.current?.deck) fading.deck.close();
			// Keep live deck alive during Vite HMR remounts; only close on actual track change or unload.
			if (tail.current?.deck !== deck && stepSource.current?.deck !== deck && !import.meta.hot) {
				if (liveGlobal.__heardLiveDeck?.deck === deck) {
					liveGlobal.__heardLiveDeck = undefined;
				}
				deck.close();
			}
		};
	}, [itemKey, track, controls]);
	useEffect(
		() => () => {
			spare.current?.deck.close();
			back.current?.deck.close();
			tail.current?.deck.close();
			stepSource.current?.deck.close();
		},
		[],
	);

	return null;
}

export function useQueue() {
	const [queue, setQueue] = useState<QueueItem[]>(
		() => readSession()?.queue ?? [],
	);
	const [key, setKey] = useState(() => readSession()?.key ?? "");
	const [deckAttempt, setDeckAttempt] = useState(0);
	const [official, setOfficial] = useState<{ key: string; position: number; playing: boolean } | null>(() => {
		const saved = readSession();
		return !isTauri() && saved?.videoChoice === "youtube" && canUseYouTubeFallback()
			? { key: saved.key, position: saved.position, playing: saved.playing } : null;
	});
	const [shuffle, setShuffle] = useState(() =>
		readPreference("shuffle", false),
	);
	const [repeat, setRepeat] = useState<RepeatMode>(() =>
		readPreference("repeat", "off"),
	);
	const [mix, setMix] = useState<ActiveMix | null>(null);
	const [state, setState] = useState<TransportEvent>(() => {
		const saved = readSession();
		return {
			status: saved?.playing ? "loading" : "paused",
			position: saved?.position ?? 0,
			duration: 0,
		};
	});

	useEffect(() => {
		writeSession({ queue, key });
	}, [queue, key]);
	const controls = useRef<Transport | null>(null);
	const shuffleHistory = useRef<string[]>([]);
	const index = queue.findIndex((x) => x.key === key);
	const current = queue[index];
	const previous = (shuffle && queue.find(item => item.key === shuffleHistory.current.at(-1))) ||
		queue[index - 1] || (repeat === 'all' ? queue.at(-1) : undefined);
	const next = useMemo(() => {
		if (!current || repeat === "one") return undefined;
		if (shuffle && queue.length > 1)
			return queue[
				(index + 1 + Math.floor(Math.random() * (queue.length - 1))) %
					queue.length
			];
		return (
			queue[index + 1] ??
			(repeat === "all" && queue.length > 1 ? queue[0] : undefined)
		);
	}, [queue, index, current, shuffle, repeat]);
	function recordShuffle() {
		if (!shuffle || !current) return;
		shuffleHistory.current = [...shuffleHistory.current.slice(-99), key];
	}
	function advance(targetKey: string, handoff?: Handoff) {
		recordShuffle();
		setOfficial(null);
		writeSession({ key: targetKey, position: handoff?.event.position ?? 0, playing: true });
		setState(handoff?.event ?? { status: "loading", position: 0, duration: 0 });
		setMix(handoff?.visual ?? null);
		if (!shuffle && repeat !== "all") {
			setQueue((previous) => {
				const targetIdx = previous.findIndex((x) => x.key === targetKey);
				// Keep at most 1 previous track for Back navigation so Autoplay queue stays clean
				return targetIdx > 1 ? previous.slice(targetIdx - 1) : previous;
			});
		}
		setKey(targetKey);
	}
	function endMix(visual: ActiveMix) {
		setMix((active) => active === visual ? null : active);
	}

	function select(targetKey: string) {
		shuffleHistory.current = [];
		if (current?.key === targetKey) {
			controls.current?.seek(0);
			controls.current?.resume();
			return;
		}
		controls.current?.pause();
		setOfficial(null);
		setState(
			targetKey
				? { status: "loading", position: 0, duration: 0 }
				: { status: "paused", position: 0, duration: 0 },
		);
		setKey(targetKey);
	}

	function enqueue(entries: Entry[]) {
		if (!entries.length) return;
		const items = entries.map((track) => ({ key: crypto.randomUUID(), track }));
		setQueue((previous) => {
			const position = previous.findIndex((item) => item.key === key);
			const firstAuto = previous.findIndex((item, index) => index > position && item.auto);
			return firstAuto < 0 ? [...previous, ...items] : [...previous.slice(0, firstAuto), ...items, ...previous.slice(firstAuto)];
		});
	}

	function append(track: Entry, now: boolean) {
		if (!now) {
			enqueue([track]);
			return;
		}
		const item: QueueItem = { key: crypto.randomUUID(), track };
		setQueue((previous) => {
			const pos = previous.findIndex((x) => x.key === key);
			// Playing a new track directly: keep at most 1 previous item for Back, drop stale auto-queue so fresh recommendations seed immediately, and preserve manual upcoming tracks
			const prevItem = pos >= 0 ? [previous[pos]] : [];
			const manualUpcoming = previous
				.slice(pos + 1)
				.filter((existing) => !existing.auto && existing.track.id !== track.id);
			return [...prevItem, item, ...manualUpcoming];
		});
		select(item.key);
	}

	const appendAuto = useCallback((entries: Entry[], excludeIds?: ReadonlySet<string>) => {
		if (!entries.length) return;
		setQueue((previous) => {
			const existing = new Set(previous.map((item) => item.track.id));
			if (excludeIds) {
				for (const id of excludeIds) existing.add(id);
			}
			const fresh: QueueItem[] = [];
			for (const entry of entries) {
				if (entry.kind !== "song" || existing.has(entry.id)) continue;
				existing.add(entry.id);
				fresh.push({ key: crypto.randomUUID(), track: entry, auto: true });
				if (fresh.length >= 8) break;
			}
			return fresh.length ? [...previous, ...fresh] : previous;
		});
	}, []);

	function replaceQueue(entries: Entry[], startIndex = 0) {
		if (!entries.length) return;
		const items = entries.map((track) => ({
			key: crypto.randomUUID(),
			track,
		}));
		setQueue(items);
		const first = items[Math.max(0, Math.min(startIndex, items.length - 1))];
		select(first.key);
	}

	function step(by: number, automatic = false) {
		if (!queue.length) return;
		const target = by < 0 ? previous : next ?? (shuffle && queue.length > 1
			? queue[(index + 1 + Math.floor(Math.random() * (queue.length - 1))) % queue.length]
			: queue[index + 1] ?? (repeat === 'all' ? queue[0] : undefined));
		if (!target || target.key === key) {
			if (target || (by < 0 && state.position > 3)) controls.current?.seek(0);
			if (automatic && target) controls.current?.resume();
			return;
		}
		if (by > 0) recordShuffle();
		else shuffleHistory.current.pop();
		const playing = automatic || state.status !== 'paused' || Boolean(controls.current?.wantsPlayback());
		const blending = !automatic && playing && controls.current?.prepareStep?.(target.key);
		if (!blending) controls.current?.pause();
		pendingRestore = playing ? null : { key: target.key, position: 0, playing: false };
		writeSession({ key: target.key, position: 0, playing });
		setMix(null);
		setOfficial(null);
		setState({ status: playing ? 'loading' : 'paused', position: 0, duration: target.track.seconds });
		setKey(target.key);
	}

	function onEvent(event: TransportEvent) {
		setState(event);
		if (event.status === "ended") {
			if (repeat === "one") {
				controls.current?.seek(0);
				controls.current?.resume();
			} else {
				step(1, true);
			}
		}
	}

	function retryAudio(playing = controls.current?.wantsPlayback() ?? (state.status === 'playing' || state.status === 'loading'), directOutput?: true) {
		if (!current) return;
		const position = controls.current?.position() ?? state.position;
		controls.current?.pause();
		pendingRestore = { key, position, playing, directOutput };
		writeSession({ ...pendingRestore, videoChoice: undefined });
		setOfficial(null);
		setState({ status: playing ? 'loading' : 'paused', duration: state.duration, position });
		setDeckAttempt(attempt => attempt + 1);
	}

	function toggle() {
		if (!current && queue[0]) select(queue[0].key);
		else if (state.status === "playing" || state.status === "loading") controls.current?.pause();
		else if (state.status === "error" && current && official?.key !== key) {
			// Replace the failed audio element, not the occurrence already in the queue.
			retryAudio(true);
		} else controls.current?.resume();
	}

	function remove(id: string) {
		shuffleHistory.current = shuffleHistory.current.filter(key => key !== id);
		if (id === key) {
			const next = queue[index + 1] ?? queue[index - 1];
			select(next?.key ?? "");
		}
		setQueue((prior) => prior.filter((x) => x.key !== id));
	}

	function clear() {
		controls.current?.pause();
		setOfficial(null);
		setQueue([]);
		setKey("");
		setState({ status: "paused", position: 0, duration: 0 });
	}

	function toggleShuffle() {
		shuffleHistory.current = [];
		setShuffle((value) => {
			const next = !value;
			remember("shuffle", next);
			return next;
		});
	}

	function cycleRepeat() {
		setRepeat((value) => {
			const next: RepeatMode =
				value === "off" ? "all" : value === "all" ? "one" : "off";
			remember("repeat", next);
			return next;
		});
	}

	function openOfficial(automatic = false) {
		if (isTauri() || current?.track.source !== "youtube" || !/^[\w-]{11}$/.test(current.track.id)) return false;
		if (!automatic) rememberYouTubeFallback(true);
		const position = controls.current?.position() ?? state.position;
		controls.current?.pause();
		pendingRestore = null;
		const start = { key, position, playing: true };
		writeSession({ ...start, videoChoice: "youtube" });
		setState({ status: "loading", position, duration: state.duration });
		setMix(null);
		setOfficial(start);
		return true;
	}

	function closeOfficial() {
		const position = controls.current?.position() ?? state.position;
		controls.current?.pause();
		pendingRestore = { key, position, playing: false };
		writeSession({ ...pendingRestore, videoChoice: undefined });
		setState({ status: "paused", position, duration: state.duration });
		setOfficial(null);
	}

	return {
		queue,
		deckAttempt,
		official: official?.key === key ? official : null,
		openOfficial: () => openOfficial(),
		fallbackToVideo: (failedKey: string) => failedKey === key && !official && openOfficial(true),
		retryAudio,
		recoverStalledEffects: (stalledKey: string) => {
			if (stalledKey === key && controls.current?.wantsPlayback()) retryAudio(true, true);
		},
		closeOfficial,
		saveOfficialPosition: (position: number, playing: boolean) => writeSession({ key, position, playing, videoChoice: "youtube" }),
		current,
		previous,
		next,
		startStepMix: setMix,
		mix: mix?.toKey === key ? mix : null,
		endMix,
		advance,
		index,
		state,
		controls,
		shuffle,
		repeat,
		append,
		enqueue,
		appendAuto,
		replaceQueue,
		select,
		step,
		onEvent,
		toggle,
		remove,
		clear,
		toggleShuffle,
		cycleRepeat,
	};
}
