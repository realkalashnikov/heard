import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
	type SponsorSegment,
	nextSponsorSkip,
	parseSponsorSegments,
} from "../packages/core/src/sponsorblock";
import { analyzeEntry, type HeardMix, type MixStyle, planMix } from "./automix";
import { readPreference, remember } from "./library";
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
	duration: number;
	elapsed: () => number;
};

type SavedSession = {
	queue: QueueItem[];
	key: string;
	position: number;
	playing: boolean;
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

let pendingRestore: { key: string; position: number; playing: boolean } | null =
	(() => {
		const saved = readSession();
		if (!saved || !saved.key) return null;
		return {
			key: saved.key,
			position: saved.position,
			playing: saved.playing,
		};
	})();

export type Transport = {
	position(): number;
	pause(): void;
	resume(): void;
	seek(seconds: number): void;
	volume(value: number): void;
	vocals(value: number): void;
};
export type TransportEvent = {
	status: "loading" | "playing" | "paused" | "ended" | "error";
	position: number;
	duration: number;
	message?: string;
	needsGesture?: boolean;
};
type Handoff = { event: TransportEvent; visual?: ActiveMix };
export type RepeatMode = "off" | "all" | "one";
export type DeckProps = {
	itemKey: string;
	next?: QueueItem;
	transition: Transition;
	onAdvance: (key: string, handoff?: Handoff) => void;
	onMix: (mix: HeardMix) => void;
	onMixEnd: (mix: ActiveMix) => void;
	track: Entry;
	onEvent: (event: TransportEvent) => void;
	onNotice?: (message: string) => void;
	controls: React.RefObject<Transport | null>;
	volume: number;
	vocalLevel: number;
	skipPromotions: boolean;
	sponsorCategories: SponsorCategory[];
};

export function AudioDeck({
	itemKey,
	next,
	transition,
	onAdvance,
	onMix,
	onMixEnd,
	track,
	controls,
	onEvent,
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
	const tail = useRef<{
		deck: PreparedDeck;
		fade: ReturnType<typeof scheduleTransition>;
		visual: ActiveMix | null;
	} | null>(null);
	const plan = useRef({ next, transition, onAdvance, onMix, onMixEnd });
	plan.current = { next, transition, onAdvance, onMix, onMixEnd };
	const latest = useRef({
		onEvent,
		onNotice,
		volume,
		vocalLevel,
		skipPromotions,
		sponsorCategories,
	});
	latest.current = {
		onEvent,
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
		const prepared = spare.current;
		const hotDeck =
			liveGlobal.__heardLiveDeck?.key === itemKey
				? liveGlobal.__heardLiveDeck.deck
				: null;
		const deck =
			hotDeck ?? (prepared?.key === itemKey ? prepared.deck : prepare(track));
		if (prepared && prepared.deck !== deck) prepared.deck.close();
		let fading = tail.current;
		tail.current = null;
		// CRITICAL: Never close the outgoing deck while it is still fading out in `fading`!
		if (
			liveGlobal.__heardLiveDeck &&
			liveGlobal.__heardLiveDeck.deck !== deck &&
			liveGlobal.__heardLiveDeck.deck !== fading?.deck
		) {
			liveGlobal.__heardLiveDeck.deck.close();
		}
		liveGlobal.__heardLiveDeck = { key: itemKey, deck };
		spare.current = null;
		const audio = deck.audio;
		const restore =
			!hotDeck && pendingRestore?.key === itemKey ? pendingRestore : null;
		pendingRestore = null;
		let deferredSeek = restore?.position ?? null;
		let wantsPlayback = hotDeck ? !audio.paused : restore?.playing ?? true;
		let needsGesture = false;
		let playAttempt = 0;

		function tryPlay() {
			if (!wantsPlayback || !active) return;
			const attempt = ++playAttempt;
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
			});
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
		let nativePlan: HeardMix | null = null;
		let preanalyzedSelf = false;
		let waitTimer = 0;
		let buffering = false;
		let volumeLevel = latest.current.volume / 100;
		let fadeRaf = 0;
		function clearWait() {
			if (waitTimer) {
				window.clearTimeout(waitTimer);
				waitTimer = 0;
			}
		}

		function cancelHandoff() {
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
			if (fadeRaf) {
				cancelAnimationFrame(fadeRaf);
				fadeRaf = 0;
			}
			if (!fading) return;
			clearActiveMix();
			fading.deck.close();
			fading = null;
			if (interrupted) deck.clearMixEffect();
			deck.glideGain(1, interrupted ? 0.06 : 1.8);
		}

		function updateFade() {
			if (!active || !fading) {
				fadeRaf = 0;
				return;
			}
			const result = fading.fade.update();
			if (result.handedOff) clearActiveMix();
			if (result.finished) {
				finishFade();
				return;
			}
			fadeRaf = requestAnimationFrame(updateFade);
		}

		if (fading) {
			fadeRaf = requestAnimationFrame(updateFade);
		} else {
			deck.setGain(1);
		}
		deck.setOutputLevel(volumeLevel);
		let ready = false;
		let rawSponsor: unknown = null;
		let segments: SponsorSegment[] = [];
		const skipped = new Set<number>();
		const sponsorAbort = new AbortController();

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
			fading?.deck.setOutputLevel(volumeLevel);
			pendingHandoff?.deck.setOutputLevel(volumeLevel);
		};
		deck.setVocalLevel(latest.current.vocalLevel);
		refreshSponsorRef.current = refreshSegments;

		controls.current = {
			position: positionOf,
			pause: () => {
				++playAttempt;
				wantsPlayback = false;
				needsGesture = false;
				clearWait();
				cancelHandoff();
				finishFade(true);
				audio.pause();
				persistNow();
				emit("paused");
			},
			resume: () => {
				wantsPlayback = true;
				needsGesture = false;
				persistNow();
				emit("loading");
				// A local file may not have a Blob URL yet. The ready handler will start it.
				if (audio.src) tryPlay();
			},
			seek: (seconds) => {
				if (!Number.isFinite(seconds)) return;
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
			refreshSegments();
			if (!wantsPlayback || needsGesture) emit("paused");
			else if (!ready || buffering) emit("loading");
		};
		const onCanPlay = () => {
			if (audio.readyState < 3) return;
			clearWait();
			applySeek();
			if (ready || audio.seeking) return;
			ready = true;
			if (wantsPlayback) tryPlay();
			else emit("paused");
		};
		const onPlaying = () => {
			if (!wantsPlayback || audio.paused) return;
			clearWait();
			buffering = false;
			ready = true;
			needsGesture = false;
			if (plan.current.transition !== "gapless" || latest.current.vocalLevel < 1) deck.warmFx(false);
			deck.setVocalLevel(latest.current.vocalLevel);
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
			if (audio.paused && !audio.ended && !needsGesture) {
				cancelHandoff();
				finishFade(true);
				wantsPlayback = false;
				persistNow();
				emit("paused");
			}
		};
		function advance(overlap: number, mix: HeardMix | null = null) {
			const next = plan.current.next;
			if (pendingHandoff) return true;
			if (!next || spare.current?.key !== next.key || advancing) return false;
			const incomingDeck = spare.current.deck;
			const incoming = incomingDeck.audio;
			const gapless = overlap <= 0;
			if (gapless) {
				finishFade(true);
				if (incoming.currentTime > 0.035) incoming.currentTime = 0;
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
			const rate = mix?.bpm_match && mix.style !== "vinyl_brake"
				? bpmMatchRate(mix.bpm_a, mix.bpm_b) : 1;
			const seconds = Math.min(overlap, (incoming.duration - incoming.currentTime - 0.15) / rate);
			if (!gapless && (!Number.isFinite(seconds) || seconds <= 0.08
				|| (incoming.readyState < 4 && bufferedSeconds(incoming) < seconds * rate))) return false;
			const mode = plan.current.transition;
			const handoff = { deck: incomingDeck };
			pendingHandoff = handoff;
			incomingDeck.setVocalLevel(latest.current.vocalLevel);
			incomingDeck.setOutputLevel(volumeLevel);
			incomingDeck.setGain(gapless ? 1 : 0);
			incomingDeck.rampRate(rate, rate, 0);
			void incoming.play().then(() => {
				if (pendingHandoff !== handoff) return;
				pendingHandoff = null;
				if ((!audio.ended && (audio.paused || audio.seeking)) || plan.current.next?.key !== incomingKey || plan.current.transition !== mode) {
					incoming.pause();
					if (audio.ended) onEnded();
					return;
				}
				const left = durationOf() - audio.currentTime - 0.02;
				advancing = true;
				let visual: ActiveMix | undefined;
				if (mode !== "gapless" && !gapless && left > 0.08) {
					const style = mix?.style ?? (mode === "automix"
						? (deck.isQuiet() ? "reverb_wash" : "lowpass_sweep") : undefined);
					const fade = scheduleTransition(deck, incomingDeck, {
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
					tail.current = { deck, fade, visual };
					if (mix) plan.current.onMix(mix);
				} else {
					incomingDeck.setGain(1);
					incomingDeck.rampRate(1, 1, 0);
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
		const onEnded = () => {
			if (!advancing && !advance(0)) {
				persistNow();
				emit("ended");
			}
		};
		function onError() {
			cancelHandoff();
			finishFade(true);
			needsGesture = false;
			emit(
				"error",
				track.source === "youtube"
					? "Não foi possível reproduzir esta faixa no momento."
					: "Arquivo ausente ou formato não suportado neste dispositivo.",
			);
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

		if (track.source === "youtube") {
			if (
				latest.current.skipPromotions &&
				/^[\w-]{11}$/.test(track.id) &&
				latest.current.sponsorCategories.length > 0
			) {
				const categories = latest.current.sponsorCategories.length
					? latest.current.sponsorCategories
					: DEFAULT_SPONSOR_CATEGORIES;
				const query = new URLSearchParams({
					videoID: track.id,
					categories: JSON.stringify(categories),
					actionTypes: JSON.stringify(["skip"]),
				});
				const timerId = window.setTimeout(() => sponsorAbort.abort(), 7000);
				void fetch(`https://sponsor.ajay.app/api/skipSegments?${query}`, {
					signal: sponsorAbort.signal,
				})
					.then((response) =>
						response.ok ? response.json() : response.status === 404 ? [] : null,
					)
					.then((data) => {
						if (!active || !data) return;
						rawSponsor = data;
						refreshSegments();
					})
					.catch(() => {
						/* SponsorBlock is optional; continue playback silently if unavailable. */
					})
					.finally(() => window.clearTimeout(timerId));
			}
		}
		const onVisibilityChange = () => {
			if (document.visibilityState === "hidden") persistNow();
		};
		window.addEventListener("pagehide", persistNow);
		document.addEventListener("visibilitychange", onVisibilityChange);

		if (audio.error) onError();
		else if (hotDeck && audio.paused && audio.readyState >= 2) {
			ready = true;
			emit("paused");
		} else if (!audio.paused && audio.readyState >= 3) onPlaying();
		else if (audio.readyState >= 3) onCanPlay();
		else emit(wantsPlayback ? "loading" : "paused");
		if (hotDeck) persistNow();

		let saveTick = 0;
		const timer = window.setInterval(() => {
			if (!audio.paused && !audio.ended && !audio.seeking && audio.readyState >= 3 && !buffering && !advancing) {
				// Persist session every ~10s instead of 1s to avoid main-thread localStorage stutters
				saveTick = (saveTick + 1) % 40;
				if (saveTick === 0) persistNow();
				checkSkip();
				const { next, transition } = plan.current;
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
					next.key !== plannedKey &&
					(remaining <= 55 || audio.duration <= 65)
				) {
					plannedKey = next.key;
					nativePlan = null;
					void planMix(track, next.track)
						.then((planned) => {
							if (active && plannedKey === next.key) nativePlan = planned;
						})
						.catch(() => {});
				}
				if (next && next.key !== spare.current?.key && remaining <= 35) {
					cancelHandoff();
					spare.current?.deck.close();
					spare.current = { key: next.key, deck: prepare(next.track) };
				}
				const prepared = spare.current;
				const incoming = prepared && prepared.key === next?.key ? prepared.deck : undefined;
				const mix = transition === "automix" && plannedKey === next?.key && nativePlan
					&& incoming && incoming.audio.duration >= nativePlan.seconds * 1.08 + nativePlan.cue_in
					? nativePlan : null;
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
					if (mix) {
						const triggerAt = mix.seconds + mix.cue_out;
						const overlap = Math.min(mix.seconds, remaining);
						if (remaining <= triggerAt && advance(overlap, mix)) return;
					} else {
						const windowSec =
							transition === "automix" ? (deck.isQuiet() ? 8 : 6) : 4;
						if (remaining <= Math.min(windowSec, audio.duration / 3) && advance(remaining)) return;
					}
				}
				emit("playing");
			}
		}, 250);

		return () => {
			active = false;
			cancelHandoff();
			clearWait();
			if (fadeRaf) cancelAnimationFrame(fadeRaf);
			window.removeEventListener("pagehide", persistNow);
			document.removeEventListener("visibilitychange", onVisibilityChange);
			clearInterval(timer);
			sponsorAbort.abort();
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
			fading?.deck.close();
			// Keep live deck alive during Vite HMR remounts; only close on actual track change or unload.
			if (tail.current?.deck !== deck && !import.meta.hot) {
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
			tail.current?.deck.close();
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
	const index = queue.findIndex((x) => x.key === key);
	const current = queue[index];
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
	function advance(targetKey: string, handoff?: Handoff) {
		writeSession({ key: targetKey, position: handoff?.event.position ?? 0, playing: true });
		setState(handoff?.event ?? { status: "loading", position: 0, duration: 0 });
		setMix(handoff?.visual ?? null);
		if (repeat !== "all") {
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
		if (current?.key === targetKey) {
			controls.current?.seek(0);
			controls.current?.resume();
			return;
		}
		controls.current?.pause();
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
		if (!automatic && by < 0 && state.position > 3 && current) {
			controls.current?.seek(0);
			return;
		}
		if (shuffle && by > 0 && queue.length > 1) {
			let pick = Math.floor(Math.random() * queue.length);
			if (pick === index) pick = (index + 1) % queue.length;
			select(queue[pick].key);
			return;
		}
		const target = index + by;
		if (target >= 0 && target < queue.length) {
			select(queue[target].key);
			return;
		}
		if (repeat === "all") {
			const wrapped = by >= 0 ? 0 : queue.length - 1;
			select(queue[wrapped].key);
		}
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

	function toggle() {
		if (!current && queue[0]) select(queue[0].key);
		else if (state.status === "playing" || state.status === "loading") controls.current?.pause();
		else if (state.status === "error" && current) append(current.track, true);
		else controls.current?.resume();
	}

	function remove(id: string) {
		if (id === key) {
			const next = queue[index + 1] ?? queue[index - 1];
			select(next?.key ?? "");
		}
		setQueue((prior) => prior.filter((x) => x.key !== id));
	}

	function clear() {
		controls.current?.pause();
		setQueue([]);
		setKey("");
		setState({ status: "paused", position: 0, duration: 0 });
	}

	function toggleShuffle() {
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

	return {
		queue,
		current,
		next,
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
