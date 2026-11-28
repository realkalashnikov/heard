import { useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
	type SponsorSegment,
	nextSponsorSkip,
	parseSponsorSegments,
} from "../packages/core/src/sponsorblock";
import { analyzeEntry, type HeardMix, planMix } from "./automix";
import { readPreference, remember } from "./library";
import {
	type PreparedDeck,
	prepare,
	tailMeter,
	type Transition,
} from "./transition";

export type QueueItem = { key: string; track: Entry; auto?: boolean };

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
		const prev = readSession() ?? {
			queue: [],
			key: "",
			position: 0,
			playing: false,
		};
		const next: SavedSession = {
			queue: patch.queue ?? prev.queue,
			key: patch.key ?? prev.key,
			position: patch.position ?? prev.position,
			playing: patch.playing ?? prev.playing,
		};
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

function bpmMatchRate(bpmA: number, bpmB: number) {
	if (!bpmA || !bpmB) return 1;
	const candidates = [bpmA / bpmB, (2 * bpmA) / bpmB, bpmA / (2 * bpmB)];
	let best = candidates[0];
	for (const c of candidates) {
		if (Math.abs(c - 1) < Math.abs(best - 1)) best = c;
	}
	return Math.max(0.92, Math.min(1.08, best));
}

export type Transport = {
	position(): number;
	pause(): void;
	resume(): void;
	seek(seconds: number): void;
	volume(value: number): void;
};
export type TransportEvent = {
	status: "loading" | "playing" | "paused" | "ended" | "error";
	position: number;
	duration: number;
	message?: string;
};
export type RepeatMode = "off" | "all" | "one";
export type DeckProps = {
	itemKey: string;
	next?: QueueItem;
	transition: Transition;
	onAdvance: (key: string) => void;
	onMix: (mix: HeardMix) => void;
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
		deck: ReturnType<typeof prepare>;
		duration: number;
		mix: HeardMix | null;
		startedAt: number;
		audioClock: boolean;
	} | null>(null);
	const plan = useRef({ next, transition, onAdvance, onMix });
	plan.current = { next, transition, onAdvance, onMix };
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
	const syncVocalRef = useRef<((value: number) => void) | null>(null);
	const refreshSponsorRef = useRef<
		((enabled: boolean, categories: SponsorCategory[]) => void) | null
	>(null);

	useEffect(() => {
		syncVolumeRef.current?.(volume);
	}, [volume]);

	useEffect(() => {
		syncVocalRef.current?.(vocalLevel);
	}, [vocalLevel]);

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
		deck.setVocalLevel(latest.current.vocalLevel);
		const restore =
			!hotDeck && pendingRestore?.key === itemKey ? pendingRestore : null;
		if (restore) pendingRestore = null;
		let restoreApplied = false;
		let unlockGesture: (() => void) | null = null;
		const clearUnlock = () => {
			if (!unlockGesture) return;
			window.removeEventListener("pointerdown", unlockGesture);
			window.removeEventListener("keydown", unlockGesture);
			unlockGesture = null;
		};
		const tryAutoPlay = () => {
			void audio.play().catch(() => {
				emit("paused");
				if (restore?.playing && !unlockGesture) {
					unlockGesture = () => {
						clearUnlock();
						if (active) void audio.play().catch(() => {});
					};
					window.addEventListener("pointerdown", unlockGesture, { once: true });
					window.addEventListener("keydown", unlockGesture, { once: true });
				}
			});
		};
		const persistNow = (playingNow = !audio.paused && !audio.ended) => {
			writeSession({
				key: itemKey,
				position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
				playing: playingNow,
			});
		};
		let advancing = false;
		let plannedKey = "";
		let nativePlan: HeardMix | null = null;
		let spareCueAppliedKey = "";
		let preanalyzedSelf = false;
		let meter: ReturnType<typeof tailMeter> = null;
		let measured = false;
		let volumeLevel = latest.current.volume / 100;
		let fadeRaf = 0;

		function finishFade() {
			if (fadeRaf) {
				cancelAnimationFrame(fadeRaf);
				fadeRaf = 0;
			}
			fading?.deck.close();
			fading = null;
			deck.clearMixEffect();
			deck.setGain(volumeLevel);
		}

		function stepFallbackFade() {
			if (!active || !fading) {
				fadeRaf = 0;
				return;
			}
			const elapsed = (performance.now() - fading.startedAt) / 1000;
			const fraction = Math.min(1, Math.max(0, elapsed / fading.duration));
			if (!fading.audioClock) {
				const targetB = volumeLevel * (fading.mix?.gain_b ?? 1);
				deck.setGain(targetB * Math.sin((fraction * Math.PI) / 2));
				fading.deck.setGain(volumeLevel * Math.cos((fraction * Math.PI) / 2));
			}
			// Keep outgoing tail slightly past curve end so echo/reverb decays naturally
			const tailMargin =
				fading.mix &&
				(fading.mix.style === "echo_out" || fading.mix.style === "reverb_wash")
					? 0.9
					: 0.12;
			if (elapsed >= fading.duration + tailMargin || fading.deck.audio.ended) {
				finishFade();
				return;
			}
			fadeRaf = requestAnimationFrame(stepFallbackFade);
		}

		if (fading) {
			fadeRaf = requestAnimationFrame(stepFallbackFade);
		} else {
			deck.setGain(volumeLevel);
		}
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
				position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
				duration: durationOf(),
				message,
			});
		}

		function checkSkip() {
			if (!active || !latest.current.skipPromotions || !segments.length) return;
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
			if (!fading) deck.setGain(volumeLevel);
		};
		syncVocalRef.current = (value: number) => {
			deck.setVocalLevel(value);
		};
		refreshSponsorRef.current = refreshSegments;

		controls.current = {
			position: () => audio.currentTime,
			pause: () => {
				finishFade();
				audio.pause();
			},
			resume: () => {
				void audio.play().catch(() => emit("paused"));
			},
			seek: (seconds) => {
				finishFade();
				const dur = durationOf();
				audio.currentTime = Math.max(
					0,
					dur > 0 ? Math.min(seconds, dur) : seconds,
				);
				checkSkip();
				emit(audio.paused ? "paused" : "playing");
			},
			volume: (value) => {
				syncVolumeRef.current?.(value);
			},
		};

		const onLoadedMetadata = () => {
			if (restore && !restoreApplied && restore.position > 0.5) {
				restoreApplied = true;
				const dur = durationOf();
				audio.currentTime =
					dur > 0 ? Math.min(restore.position, Math.max(0, dur - 1)) : restore.position;
			}
			refreshSegments();
			emit(audio.paused ? (ready ? "paused" : "loading") : "playing");
		};
		const onCanPlay = () => {
			if (restore && !restoreApplied && restore.position > 0.5) {
				restoreApplied = true;
				const dur = durationOf();
				audio.currentTime =
					dur > 0 ? Math.min(restore.position, Math.max(0, dur - 1)) : restore.position;
			}
			if (!ready) {
				ready = true;
				if (!restore || restore.playing) {
					tryAutoPlay();
				} else {
					emit("paused");
				}
			}
		};
		const onPlaying = () => {
			ready = true;
			clearUnlock();
			persistNow(true);
			emit("playing");
		};
		const onWaiting = () => emit("loading");
		const onPause = () => {
			if (!audio.ended) {
				persistNow(false);
				emit("paused");
			}
		};
		function advance(overlap: number, plannedMix: HeardMix | null = null) {
			const next = plan.current.next;
			if (!next || spare.current?.key !== next.key || advancing) return false;
			const incomingDeck = spare.current.deck;
			if (overlap > 0 && incomingDeck.audio.readyState < 3) return false;
			const activeMix =
				plan.current.transition === "automix" &&
				plannedMix &&
				plannedKey === next.key
					? plannedMix
					: null;
			let usedAudioClock = false;
			if (incomingDeck.audio.readyState >= 3) {
				incomingDeck.setVocalLevel(latest.current.vocalLevel);
				if (
					overlap > 0 &&
					activeMix &&
					activeMix.cue_in > 0 &&
					spareCueAppliedKey !== next.key &&
					Number.isFinite(incomingDeck.audio.duration) &&
					incomingDeck.audio.duration > overlap + activeMix.cue_in + 2
				) {
					incomingDeck.audio.currentTime = activeMix.cue_in;
				}
				if (overlap > 0) {
					const peakIn = volumeLevel * (activeMix?.gain_b ?? 1);
					const outScheduled = deck.scheduleFade("out", volumeLevel, overlap);
					const inScheduled = incomingDeck.scheduleFade("in", peakIn, overlap);
					usedAudioClock = outScheduled && inScheduled;
					if (!usedAudioClock) {
						incomingDeck.setGain(0);
					}
					const style =
						activeMix?.style ??
						(plan.current.transition === "automix"
							? meter?.quiet()
								? "reverb_wash"
								: "lowpass_sweep"
							: "clean");
					const beatMs = activeMix?.beat_ms ?? 500;
					deck.applyMixEffect("outgoing", style, overlap, beatMs, volumeLevel);
					incomingDeck.applyMixEffect("incoming", style, overlap, beatMs, peakIn);
					if (activeMix?.bpm_match && activeMix.style !== "vinyl_brake") {
						incomingDeck.rampRate(
							bpmMatchRate(activeMix.bpm_a, activeMix.bpm_b),
							1,
							overlap + 1.5,
							true,
						);
					}
					if (activeMix) {
						plan.current.onMix(activeMix);
					}
				} else {
					incomingDeck.setGain(volumeLevel);
				}
				void incomingDeck.audio.play().catch(() => {});
			}
			advancing = true;
			if (overlap > 0) {
				tail.current = {
					deck,
					duration: overlap,
					mix: activeMix,
					startedAt: performance.now(),
					audioClock: usedAudioClock,
				};
			}
			plan.current.onAdvance(next.key);
			return true;
		}
		const onEnded = () => {
			if (!advancing && !advance(0)) emit("ended");
		};
		const onError = () =>
			emit(
				"error",
				track.source === "youtube"
					? "Não foi possível reproduzir esta faixa no momento."
					: "Arquivo ausente ou formato não suportado neste dispositivo.",
			);
		const onTimeUpdate = () => checkSkip();

		audio.addEventListener("loadedmetadata", onLoadedMetadata);
		audio.addEventListener("durationchange", onLoadedMetadata);
		audio.addEventListener("canplay", onCanPlay);
		audio.addEventListener("playing", onPlaying);
		audio.addEventListener("waiting", onWaiting);
		audio.addEventListener("pause", onPause);
		audio.addEventListener("ended", onEnded);
		audio.addEventListener("error", onError);
		audio.addEventListener("timeupdate", onTimeUpdate);

		emit("loading");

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
		const onPageHide = () => persistNow();
		window.addEventListener("pagehide", onPageHide);
		window.addEventListener("beforeunload", onPageHide);

		if (audio.error) onError();
		else if (hotDeck) {
			ready = true;
			emit(audio.paused ? "paused" : "playing");
		} else if (!audio.paused && audio.readyState >= 3) onPlaying();
		else if (audio.readyState >= 3) onCanPlay();

		let saveTick = 0;
		const timer = window.setInterval(() => {
			if (!audio.paused && !audio.ended) {
				// Persist session every ~10s instead of 1s to avoid main-thread localStorage stutters
				saveTick = (saveTick + 1) % 40;
				if (saveTick === 0) persistNow(true);
				checkSkip();
				const { next, transition } = plan.current;
				const remaining = audio.duration - audio.currentTime;
				// Pre-warm current deck Web Audio graph early when transition or karaoke may use it
				if (transition !== "gapless" && audio.currentTime >= 2) {
					deck.warmFx();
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
					spare.current?.deck.close();
					spare.current = { key: next.key, deck: prepare(next.track) };
					spareCueAppliedKey = "";
				}
				if (
					spare.current &&
					transition !== "gapless" &&
					spare.current.deck.audio.readyState >= 1
				) {
					if (spare.current.deck.audio.readyState >= 3) {
						spare.current.deck.warmFx();
					}
					// Pre-seek incoming track ahead of time so cue_in never causes a re-buffer gap during crossfade
					if (
						nativePlan &&
						plannedKey === spare.current.key &&
						spareCueAppliedKey !== spare.current.key &&
						nativePlan.cue_in > 0.15 &&
						Number.isFinite(spare.current.deck.audio.duration) &&
						spare.current.deck.audio.duration >
							nativePlan.seconds + nativePlan.cue_in + 2
					) {
						spare.current.deck.audio.currentTime = nativePlan.cue_in;
						spareCueAppliedKey = spare.current.key;
					}
				}
				if (
					next &&
					!fading &&
					transition !== "gapless" &&
					remaining > 0 &&
					remaining <= Math.min(20, audio.duration / 3)
				) {
					if (transition === "automix" && !measured) {
						measured = true;
						try {
							meter = tailMeter(audio);
						} catch {
							/* WebView without an audio tap */
						}
					}
					if (
						transition === "automix" &&
						nativePlan &&
						plannedKey === next.key
					) {
						const triggerAt = Math.min(
							audio.duration / 3,
							nativePlan.seconds + nativePlan.cue_out,
						);
						const overlap = Math.min(nativePlan.seconds, remaining);
						if (remaining <= triggerAt && advance(overlap, nativePlan)) return;
					} else {
						const windowSec =
							transition === "automix" ? (meter?.quiet() ? 8 : 6) : 4;
						if (remaining <= windowSec && advance(remaining)) return;
					}
				}
				emit("playing");
			}
		}, 250);

		return () => {
			active = false;
			clearUnlock();
			if (fadeRaf) cancelAnimationFrame(fadeRaf);
			window.removeEventListener("pagehide", onPageHide);
			window.removeEventListener("beforeunload", onPageHide);
			clearInterval(timer);
			sponsorAbort.abort();
			controls.current = null;
			syncVolumeRef.current = null;
			syncVocalRef.current = null;
			refreshSponsorRef.current = null;
			audio.removeEventListener("loadedmetadata", onLoadedMetadata);
			audio.removeEventListener("durationchange", onLoadedMetadata);
			audio.removeEventListener("canplay", onCanPlay);
			audio.removeEventListener("playing", onPlaying);
			audio.removeEventListener("waiting", onWaiting);
			audio.removeEventListener("pause", onPause);
			audio.removeEventListener("ended", onEnded);
			audio.removeEventListener("error", onError);
			audio.removeEventListener("timeupdate", onTimeUpdate);
			meter?.close();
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
	const [autoplay, setAutoplay] = useState(() =>
		readPreference("autoplay", true),
	);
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
	function advance(targetKey: string) {
		setState({ status: "loading", position: 0, duration: 0 });
		if (autoplay && repeat !== "all") {
			setQueue((previous) => {
				const targetIdx = previous.findIndex((x) => x.key === targetKey);
				// Keep at most 1 previous track for Back navigation so Autoplay queue stays clean
				return targetIdx > 1 ? previous.slice(targetIdx - 1) : previous;
			});
		}
		setKey(targetKey);
	}

	function select(targetKey: string) {
		if (current?.key === targetKey) {
			controls.current?.seek(0);
			controls.current?.resume();
			return;
		}
		controls.current?.pause();
		setState({ status: "loading", position: 0, duration: 0 });
		setKey(targetKey);
	}

	function append(track: Entry, now: boolean) {
		const item: QueueItem = { key: crypto.randomUUID(), track };
		setQueue((previous) => {
			const pos = previous.findIndex((x) => x.key === key);
			if (!now) {
				// Insert manual additions right before auto-recommended tail items
				const firstAuto = previous.findIndex((x, i) => i > pos && x.auto);
				if (firstAuto !== -1) {
					return [
						...previous.slice(0, firstAuto),
						item,
						...previous.slice(firstAuto),
					];
				}
				return [...previous, item];
			}
			// Playing a new track directly: keep at most 1 previous item for Back, drop stale auto-queue so fresh recommendations seed immediately, and preserve manual upcoming tracks
			const prevItem = pos >= 0 ? [previous[pos]] : [];
			const manualUpcoming = previous
				.slice(pos + 1)
				.filter((existing) => !existing.auto && existing.track.id !== track.id);
			return [...prevItem, item, ...manualUpcoming];
		});
		if (now) select(item.key);
	}

	function appendAuto(entries: Entry[], excludeIds?: ReadonlySet<string>) {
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
	}

	function toggleAutoplay() {
		setAutoplay((value) => {
			const next = !value;
			remember("autoplay", next);
			if (!next) {
				setQueue((previous) => {
					const pos = previous.findIndex((x) => x.key === key);
					return previous.filter((item, i) => i <= pos || !item.auto);
				});
			}
			return next;
		});
	}

	function replaceQueue(entries: Entry[], startIndex = 0) {
		if (!entries.length) return;
		const items = entries.map((track) => ({
			key: crypto.randomUUID(),
			track,
		}));
		controls.current?.pause();
		setQueue(items);
		const first = items[Math.max(0, Math.min(startIndex, items.length - 1))];
		setState({ status: "loading", position: 0, duration: 0 });
		setKey(first.key);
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
		else if (state.status === "playing") controls.current?.pause();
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
		advance,
		index,
		state,
		controls,
		shuffle,
		repeat,
		autoplay,
		append,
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
		toggleAutoplay,
	};
}
