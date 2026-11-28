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
import { readPreference, remember } from "./library";
import { prepare, tailMeter, type Transition } from "./transition";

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
	next?: { key: string; track: Entry };
	transition: Transition;
	onAdvance: (key: string) => void;
	track: Entry;
	onEvent: (event: TransportEvent) => void;
	onNotice?: (message: string) => void;
	controls: React.RefObject<Transport | null>;
	volume: number;
	skipPromotions: boolean;
	sponsorCategories: SponsorCategory[];
};

export function AudioDeck({
	itemKey,
	next,
	transition,
	onAdvance,
	track,
	controls,
	onEvent,
	onNotice,
	volume,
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
	} | null>(null);
	const plan = useRef({ next, transition, onAdvance });
	plan.current = { next, transition, onAdvance };
	const latest = useRef({
		onEvent,
		onNotice,
		volume,
		skipPromotions,
		sponsorCategories,
	});
	latest.current = {
		onEvent,
		onNotice,
		volume,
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
		const deck = prepared?.key === itemKey ? prepared.deck : prepare(track);
		if (prepared && prepared.deck !== deck) prepared.deck.close();
		spare.current = null;
		const audio = deck.audio;
		let fading = tail.current;
		tail.current = null;
		let advancing = false;
		let meter: ReturnType<typeof tailMeter> = null;
		let measured = false;
		let volumeLevel = latest.current.volume / 100;
		const fadeStart = audio.currentTime;
		function finishFade() {
			fading?.deck.close();
			fading = null;
			audio.volume = volumeLevel;
		}
		function mix() {
			if (!fading) {
				audio.volume = volumeLevel;
				return;
			}
			const fraction = Math.min(
				1,
				Math.max(0, (audio.currentTime - fadeStart) / fading.duration),
			);
			audio.volume = volumeLevel * Math.sin((fraction * Math.PI) / 2);
			fading.deck.audio.volume =
				volumeLevel * Math.cos((fraction * Math.PI) / 2);
			if (fraction >= 1 || fading.deck.audio.ended) finishFade();
		}
		mix();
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
			mix();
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
			refreshSegments();
			emit(audio.paused ? (ready ? "paused" : "loading") : "playing");
		};
		const onCanPlay = () => {
			if (!ready) {
				ready = true;
				void audio.play().catch(() => emit("paused"));
			}
		};
		const onPlaying = () => {
			ready = true;
			emit("playing");
		};
		const onWaiting = () => emit("loading");
		const onPause = () => {
			if (!audio.ended) emit("paused");
		};
		function advance(overlap: number) {
			const next = plan.current.next;
			if (!next || spare.current?.key !== next.key || advancing) return false;
			if (overlap > 0 && spare.current.deck.audio.readyState < 3) return false;
			if (spare.current.deck.audio.readyState >= 3) {
				const incoming = spare.current.deck.audio;
				incoming.volume = overlap > 0 ? 0 : volumeLevel;
				void incoming.play().catch(() => {});
			}
			advancing = true;
			if (overlap > 0) tail.current = { deck, duration: overlap };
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
		if (audio.error) onError();
		else if (!audio.paused && audio.readyState >= 3) onPlaying();
		else if (audio.readyState >= 3) onCanPlay();

		const timer = window.setInterval(() => {
			if (!audio.paused && !audio.ended) {
				mix();
				checkSkip();
				const { next, transition } = plan.current;
				const remaining = audio.duration - audio.currentTime;
				if (next && next.key !== spare.current?.key && remaining <= 25) {
					spare.current?.deck.close();
					spare.current = { key: next.key, deck: prepare(next.track) };
				}
				if (
					next &&
					!fading &&
					transition !== "gapless" &&
					remaining > 0 &&
					remaining <= Math.min(8, audio.duration / 3)
				) {
					if (transition === "automix" && !measured) {
						measured = true;
						try {
							meter = tailMeter(audio);
						} catch {
							/* WebView without an audio tap */
						}
					}
					const window =
						transition === "automix" ? (meter?.quiet() ? 8 : 2) : 4;
					if (remaining <= window && advance(remaining)) return;
				}
				emit("playing");
			}
		}, 250);

		return () => {
			active = false;
			clearInterval(timer);
			sponsorAbort.abort();
			controls.current = null;
			syncVolumeRef.current = null;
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
			if (tail.current?.deck !== deck) deck.close();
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
	const [queue, setQueue] = useState<{ key: string; track: Entry }[]>([]);
	const [key, setKey] = useState("");
	const [shuffle, setShuffle] = useState(() =>
		readPreference("shuffle", false),
	);
	const [repeat, setRepeat] = useState<RepeatMode>(() =>
		readPreference("repeat", "off"),
	);
	const [state, setState] = useState<TransportEvent>({
		status: "paused",
		position: 0,
		duration: 0,
	});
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
		const item = { key: crypto.randomUUID(), track };
		setQueue((previous) => {
			const pos = previous.findIndex((x) => x.key === key);
			if (!now) return [...previous, item];
			return [...previous.slice(0, pos + 1), item, ...previous.slice(pos + 1)];
		});
		if (now) select(item.key);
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
		append,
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
