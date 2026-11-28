import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
	type SponsorSegment,
	nextSponsorSkip,
	parseSponsorSegments,
} from "../packages/core/src/sponsorblock";
import { localFile, readPreference, remember } from "./library";
import { backend } from "./music";

export type Transport = {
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
	track: Entry;
	onEvent: (event: TransportEvent) => void;
	onNotice?: (message: string) => void;
	controls: React.RefObject<Transport | null>;
	volume: number;
	skipPromotions: boolean;
	sponsorCategories: SponsorCategory[];
};

export function AudioDeck({
	track,
	controls,
	onEvent,
	onNotice,
	volume,
	skipPromotions,
	sponsorCategories,
}: DeckProps) {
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
		const audio = new Audio();
		audio.preload = "auto";
		audio.volume = Math.max(0, Math.min(1, latest.current.volume / 100));
		let objectUrl: string | undefined;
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
			audio.volume = Math.max(0, Math.min(1, value / 100));
		};
		refreshSponsorRef.current = refreshSegments;

		controls.current = {
			pause: () => audio.pause(),
			resume: () => {
				void audio.play().catch(() => emit("paused"));
			},
			seek: (seconds) => {
				const dur = durationOf();
				audio.currentTime = Math.max(
					0,
					dur > 0 ? Math.min(seconds, dur) : seconds,
				);
				checkSkip();
				emit(audio.paused ? "paused" : "playing");
			},
			volume: (value) => {
				audio.volume = Math.max(0, Math.min(1, value / 100));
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
		const onEnded = () => emit("ended");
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
			const preferAac =
				audio.canPlayType('audio/webm; codecs="opus"') !== "probably" &&
				audio.canPlayType('audio/mp4; codecs="mp4a.40.2"') !== "";
			audio.src = `${backend}/api/stream?id=${encodeURIComponent(track.id)}${preferAac ? "&codec=aac" : ""}`;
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
						response.ok
							? response.json()
							: response.status === 404
								? []
								: null,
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
		} else {
			void localFile(track.id)
				.then((file) => {
					if (!active) return;
					objectUrl = URL.createObjectURL(file);
					audio.src = objectUrl;
				})
				.catch(() =>
					emit(
						"error",
						"Arquivo ausente ou formato não suportado neste dispositivo.",
					),
				);
		}

		const timer = window.setInterval(() => {
			if (!audio.paused && !audio.ended) {
				checkSkip();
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
			audio.pause();
			audio.removeAttribute("src");
			audio.load();
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	}, [track.id, track.source, track.seconds, controls]);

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
