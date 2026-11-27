import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { localFiles } from "../packages/core/src/source";
import { localFile } from "./library";
declare global {
	interface Window {
		onYouTubeIframeAPIReady?: () => void;
	}
}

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
export type DeckProps = {
	track: Entry;
	onEvent: (event: TransportEvent) => void;
	controls: React.RefObject<Transport | null>;
	volume: number;
};

let loading: Promise<typeof YT> | undefined;
function iframeAPI() {
	if (window.YT?.Player) return Promise.resolve(window.YT);
	loading ??= new Promise<typeof YT>((resolve, reject) => {
		const script = document.createElement("script");
		const timer = window.setTimeout(() => {
			script.remove();
			reject(new Error("O YouTube não respondeu."));
		}, 16000);
		window.onYouTubeIframeAPIReady = () => {
			clearTimeout(timer);
			resolve(window.YT);
		};
		script.onerror = () => {
			clearTimeout(timer);
			script.remove();
			reject(new Error("Player do YouTube indisponível."));
		};
		script.src = "https://www.youtube.com/iframe_api";
		document.head.appendChild(script);
	}).catch((error) => {
		loading = undefined;
		throw error;
	});
	return loading;
}

export function YouTubeDeck({ track, controls, onEvent, volume }: DeckProps) {
	const host = useRef<HTMLDivElement>(null);
	const latest = useRef({ onEvent, volume });
	latest.current = { onEvent, volume };
	useEffect(() => {
		const container = host.current;
		if (!container) return;
		let active = true;
		let player: YT.Player | undefined;
		let state: TransportEvent["status"] = "loading";
		let visible = false;
		let ready = false;
		let initial = true;
		function emit(status: TransportEvent["status"], message?: string) {
			if (!active) return;
			state = status;
			latest.current.onEvent({
				status,
				position: ready ? player?.getCurrentTime() || 0 : 0,
				duration: (ready && player?.getDuration()) || track.seconds,
				message,
			});
		}
		function visibility() {
			if (!ready) return;
			if (document.hidden || !visible) {
				if (state === "playing") player?.pauseVideo();
				return;
			}
			if (initial) {
				initial = false;
				player?.playVideo();
			}
		}
		const observer = new IntersectionObserver(
			([entry]) => {
				visible = entry.intersectionRatio > 0.5;
				visibility();
			},
			{ threshold: [0, 0.5, 0.6, 1] },
		);
		observer.observe(container);
		document.addEventListener("visibilitychange", visibility);
		void iframeAPI()
			.then((api) => {
				if (!active) return;
				const frame = document.createElement("iframe");
				const query = new URLSearchParams({
					enablejsapi: "1",
					playsinline: "1",
					origin: location.origin,
					controls: "1",
					rel: "0",
				});
				frame.src = `https://www.youtube.com/embed/${track.id}?${query}`;
				frame.title = `${track.title} — YouTube`;
				frame.allow =
					"autoplay; encrypted-media; fullscreen; picture-in-picture";
				frame.referrerPolicy = "strict-origin-when-cross-origin";
				frame.allowFullscreen = true;
				container.append(frame);
				player = new api.Player(frame, {
					events: {
						onReady: (e) => {
							if (!active) return;
							ready = true;
							e.target.setVolume(latest.current.volume);
							controls.current = {
								pause: () => e.target.pauseVideo(),
								resume: () => e.target.playVideo(),
								seek: (s) => e.target.seekTo(s, true),
								volume: (v) => e.target.setVolume(v),
							};
							emit("paused");
							visibility();
						},
						onStateChange: (e) => {
							if (e.data === api.PlayerState.PLAYING) {
								emit("playing");
								visibility();
							} else if (
								e.data === api.PlayerState.PAUSED ||
								e.data === api.PlayerState.CUED
							)
								emit("paused");
							else if (e.data === api.PlayerState.BUFFERING) emit("loading");
							else if (e.data === api.PlayerState.ENDED) emit("ended");
						},
						onError: () =>
							emit(
								"error",
								"O YouTube não pôde reproduzir esta gravação no player incorporado.",
							),
					},
				});
			})
			.catch(() =>
				emit("error", "Não foi possível carregar o player do YouTube."),
			);
		const timer = window.setInterval(() => {
			if (state === "playing") emit("playing");
		}, 500);
		const timeout = window.setTimeout(() => {
			if (!ready && state === "loading")
				emit("error", "O YouTube não respondeu. Verifique a conexão.");
		}, 23000);
		return () => {
			active = false;
			clearTimeout(timeout);
			clearInterval(timer);
			observer.disconnect();
			document.removeEventListener("visibilitychange", visibility);
			controls.current = null;
			player?.destroy();
			container.replaceChildren();
		};
	}, [track.id, track.seconds, track.title, controls]);
	return <div className="yt-frame" ref={host} />;
}

export function LocalDeck({ track, controls, onEvent, volume }: DeckProps) {
	const latest = useRef({ onEvent, volume });
	latest.current = { onEvent, volume };
	useEffect(() => {
		let active = true;
		const context = new AudioContext();
		const gain = context.createGain();
		gain.connect(context.destination);
		let node: AudioBufferSourceNode | undefined;
		let buffer: AudioBuffer | undefined;
		let start = 0;
		let offset = 0;
		let playing = false;
		function position() {
			return playing
				? Math.min(buffer?.duration ?? 0, offset + context.currentTime - start)
				: offset;
		}
		function emit(status: TransportEvent["status"], message?: string) {
			if (active)
				latest.current.onEvent({
					status,
					position: position(),
					duration: buffer?.duration ?? track.seconds,
					message,
				});
		}
		function stop() {
			if (node) {
				node.onended = null;
				node.stop();
				node.disconnect();
				node = undefined;
			}
		}
		async function resume() {
			if (!buffer || !active) return;
			try {
				await context.resume();
				if (!active || playing) return;
				stop();
				node = context.createBufferSource();
				node.buffer = buffer;
				node.connect(gain);
				if (offset >= buffer.duration) offset = 0;
				start = context.currentTime;
				playing = true;
				node.onended = () => {
					playing = false;
					offset = buffer?.duration ?? 0;
					emit("ended");
				};
				node.start(0, offset);
				emit("playing");
			} catch {
				emit("error", "Não foi possível iniciar o áudio local.");
			}
		}
		function pause() {
			offset = position();
			playing = false;
			stop();
			emit("paused");
		}
		gain.gain.value = latest.current.volume / 100;
		void localFile(track.id)
			.then((file) => localFiles.read(file))
			.then((bytes) => context.decodeAudioData(bytes))
			.then((decoded) => {
				if (!active) return;
				buffer = decoded;
				controls.current = {
					resume,
					pause,
					seek: (s) => {
						const wasPlaying = playing;
						pause();
						offset = Math.max(0, Math.min(s, decoded.duration));
						if (wasPlaying) void resume();
						else emit("paused");
					},
					volume: (v) => {
						gain.gain.value = v / 100;
					},
				};
				emit("paused");
				void resume();
			})
			.catch(() =>
				emit(
					"error",
					"Arquivo ausente ou formato não suportado neste dispositivo.",
				),
			);
		const timer = window.setInterval(() => {
			if (playing) emit("playing");
		}, 500);
		return () => {
			active = false;
			controls.current = null;
			clearInterval(timer);
			stop();
			void context.close();
		};
	}, [track.id, track.seconds, controls]);
	return null;
}

export function useQueue() {
	const [queue, setQueue] = useState<{ key: string; track: Entry }[]>([]);
	const [key, setKey] = useState("");
	const [state, setState] = useState<TransportEvent>({
		status: "paused",
		position: 0,
		duration: 0,
	});
	const controls = useRef<Transport | null>(null);
	const index = queue.findIndex((x) => x.key === key);
	const current = queue[index];
	function select(key: string) {
		if (current?.key === key) {
			controls.current?.seek(0);
			controls.current?.resume();
			return;
		}
		controls.current?.pause();
		setState({ status: "loading", position: 0, duration: 0 });
		setKey(key);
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
	function step(by: number) {
		const next = queue[index + by];
		if (next) select(next.key);
	}
	function onEvent(event: TransportEvent) {
		setState(event);
		if (event.status === "ended") step(1);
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
	return {
		queue,
		current,
		index,
		state,
		controls,
		append,
		select,
		step,
		onEvent,
		toggle,
		remove,
	};
}
