import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { X } from "./icons";
import type { Transport, TransportEvent } from "./playback";

type Api = { Player: typeof YT.Player };
const sdk = window as Window & { YT?: Api; onYouTubeIframeAPIReady?: () => void };
let loading: Promise<Api> | undefined;

function loadPlayerApi(): Promise<Api> {
	if (sdk.YT?.Player) return Promise.resolve(sdk.YT);
	if (loading) return loading;
	loading = new Promise<Api>((resolve, reject) => {
		const script = document.createElement("script");
		const previous = sdk.onYouTubeIframeAPIReady;
		function cleanup() {
			clearTimeout(timer);
			sdk.onYouTubeIframeAPIReady = previous;
			script.remove();
		}
		function failed() {
			cleanup();
			reject(new Error("O player do YouTube não carregou. Confira a conexão ou abra a faixa no YouTube Music."));
		}
		const timer = window.setTimeout(failed, 12000);
		sdk.onYouTubeIframeAPIReady = () => {
			if (!sdk.YT?.Player) return failed();
			cleanup();
			resolve(sdk.YT);
			previous?.();
		};
		script.onerror = failed;
		script.src = "https://www.youtube.com/iframe_api";
		document.head.append(script);
	}).catch((error) => {
		loading = undefined;
		throw error;
	});
	return loading;
}

function providerError(code: number) {
	if (code === 101 || code === 150) return "O YouTube não permitiu tocar esta gravação nesta página. Você pode abri-la no YouTube Music.";
	if (code === 100) return "Esta gravação não está disponível no YouTube.";
	if (code === 5) return "O YouTube não conseguiu carregar o áudio deste trecho. Tente novamente a partir da posição salva.";
	return "O YouTube não liberou a reprodução desta faixa no player incorporado.";
}

type Props = {
	track: Entry;
	start: { key: string; position: number; playing: boolean };
	volume: number;
	controls: React.RefObject<Transport | null>;
	onEvent: (event: TransportEvent) => void;
	onSave: (position: number, playing: boolean) => void;
	onClose: () => void;
};

/** The official player remains visible and owns the transport for this occurrence. */
export function YouTubePlayer({ track, start, volume, controls, onEvent, onSave, onClose }: Props) {
	const host = useRef<HTMLDivElement>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const latest = useRef({ volume, onEvent, onSave });
	latest.current = { volume, onEvent, onSave };
	const [message, setMessage] = useState("");
	const [retry, setRetry] = useState(0);
	const restart = useRef(start.position);
	const recovered = useRef(false);
	const retryManually = useCallback(() => {
		recovered.current = false;
		setRetry(n => n + 1);
	}, []);
	useEffect(() => { controls.current?.volume(volume); }, [controls, volume]);
	useEffect(() => {
		const container = host.current;
		if (!container) return;
		heading.current?.focus({ preventScroll: true });
		const element = document.createElement("div");
		container.replaceChildren(element);
		let player: YT.Player | undefined;
		let active = true;
		let ready = false;
		let failed = false;
		let wantsPlay = retry > 0 || start.playing;
		let position = restart.current;
		let status: TransportEvent["status"] = "loading";
		let savedAt = Date.now();
		let hasPlayed = false;
		let replacing = false;
		let pendingSeek = position > 0 ? position : undefined;
		let waitingSince = 0;
		function currentTime() {
			if (!hasPlayed || !player) return position;
			const observed = player.getCurrentTime();
			// seekTo is asynchronous. Keep the requested point through pagehide and paused seeks.
			if (!Number.isFinite(observed)) return position;
			if (pendingSeek !== undefined && Math.abs(observed - pendingSeek) > 2) return pendingSeek;
			pendingSeek = undefined;
			return observed;
		}
		function emit(next: TransportEvent["status"], needsGesture = false) {
			if (!active) return;
			status = next;
			position = currentTime();
			restart.current = position;
			latest.current.onEvent({ status, position, duration: (ready && player?.getDuration()) || track.seconds, needsGesture });
		}
		function save() {
			if (!active) return;
			position = currentTime();
			latest.current.onSave(position, !failed && wantsPlay && status !== "ended");
			savedAt = Date.now();
		}
		function fail(text: string) {
			if (!active || failed) return;
			failed = true;
			waitingSince = 0;
			clearTimeout(timeout);
			wantsPlay = false;
			player?.pauseVideo?.();
			setMessage(text);
			emit("error");
			save();
		}
		function recover() {
			if (recovered.current) {
				fail(providerError(5));
				return;
			}
			// After error 5 the old iframe can accept commands but never decode again.
			// Start a new embed at the requested point, once per interrupted operation.
			recovered.current = true;
			restart.current = pendingSeek ?? position;
			latest.current.onSave(restart.current, true);
			active = false;
			setRetry(n => n + 1);
		}
		function loadAtPosition(target: YT.Player) {
			// Loading the same ID can first report PAUSED for the outgoing stream.
			replacing = true;
			hasPlayed = false;
			pendingSeek = position;
			waitingSince = Date.now();
			emit("loading");
			target.loadVideoById({ videoId: track.id, startSeconds: position });
		}
		function play() {
			wantsPlay = true;
			emit("loading");
			if (!ready || !player) return;
			waitingSince = Date.now();
			// A click can arrive before the asynchronous cue from onReady has finished.
			if (!hasPlayed && position > 0) loadAtPosition(player);
			else player.playVideo();
		}
		const timeout = window.setTimeout(() => fail("O YouTube demorou a abrir o player."), 20000);
		controls.current = {
			position: currentTime,
			wantsPlayback: () => wantsPlay && status !== "ended",
			pause: () => { wantsPlay = false; replacing = false; waitingSince = 0; if (ready) player?.pauseVideo(); emit("paused"); save(); },
			resume: () => { if (failed) retryManually(); else play(); },
			seek: (time) => {
				if (!Number.isFinite(time)) return;
				pendingSeek = position = Math.max(0, time);
				recovered.current = false;
				waitingSince = wantsPlay ? Date.now() : 0;
				if (ready && player) {
					// Seeking past the loaded portion can fail with HTML5 error 5. Ask
					// the official player to load the recording at the requested point.
					const loadedThrough = player.getVideoLoadedFraction() * player.getDuration();
					if (!hasPlayed || position > loadedThrough) {
						if (wantsPlay) loadAtPosition(player);
						else {
							hasPlayed = false;
							player.cueVideoById({ videoId: track.id, startSeconds: position });
						}
					} else player.seekTo(position, true);
				}
				emit(status);
				save();
			},
			volume: (value) => { if (ready) player?.setVolume(value); },
			vocals: () => {}, // The official player owns its audio output.
		};
		setMessage("");
		emit(wantsPlay ? "loading" : "paused");
		void loadPlayerApi().then(({ Player }) => {
			if (!active || failed) return;
			player = new Player(element, {
				host: "https://www.youtube-nocookie.com",
				width: "100%", height: "100%", videoId: track.id,
				playerVars: { playsinline: 1, controls: 1, origin: location.origin },
				events: {
					onReady: ({ target }) => {
						if (!active || failed) return;
						clearTimeout(timeout);
						ready = true;
						target.setVolume(latest.current.volume);
						if (wantsPlay) {
							waitingSince = Date.now();
							if (position > 0) loadAtPosition(target);
							else target.playVideo();
						} else {
							// seekTo on a new iframe starts playback. Cue a paused session until the user resumes.
							if (position > 0) target.cueVideoById({ videoId: track.id, startSeconds: position });
							emit("paused");
						}
					},
					onStateChange: ({ data }) => {
						if (!active || !ready || failed) return;
						switch (data) {
							case YT.PlayerState.UNSTARTED:
								replacing = false; break;
							case YT.PlayerState.PLAYING:
								replacing = false; hasPlayed = true; wantsPlay = true; setMessage(""); emit("playing"); save(); break;
							case YT.PlayerState.PAUSED:
								if (replacing && wantsPlay) break;
								wantsPlay = false; waitingSince = 0; setMessage(""); emit("paused"); save(); break;
							case YT.PlayerState.BUFFERING:
								if (wantsPlay) { waitingSince ||= Date.now(); emit("loading"); }
								break;
							case YT.PlayerState.ENDED: wantsPlay = false; save(); emit("ended"); break;
						}
					},
					onAutoplayBlocked: () => {
						if (!active || failed) return;
						waitingSince = 0;
						emit("paused", true);
					},
					onError: ({ data }) => {
						if (!active || failed) return;
						if (data === 5 && wantsPlay && (waitingSince || pendingSeek !== undefined)) recover();
						else fail(providerError(data));
					},
				},
			});
			player.getIframe().title = `YouTube · ${track.title}`;
		}).catch((error: unknown) => fail(error instanceof Error ? error.message : "Não foi possível abrir o player."));
		const tick = window.setInterval(() => {
			if (!active || failed || !ready || !player) return;
			if (status === "playing" && player.getPlayerState() === YT.PlayerState.PLAYING) {
				const last = position;
				emit("playing");
				if (pendingSeek === undefined && position > last) { waitingSince = 0; recovered.current = false; }
				if (Date.now() - savedAt >= 10000) save();
			}
			// The public API can stay UNSTARTED throughout a pre-roll. Elapsed time
			// alone must never pause, reload or destroy the provider's active player.
			if (wantsPlay && waitingSince && Date.now() - waitingSince > 20000) {
				waitingSince = 0;
				setMessage("Aguardando o YouTube. Se houver um anúncio, a música continua depois. Se o player estiver travado, tente novamente.");
			}
		}, 500);
		window.addEventListener("pagehide", save);
		return () => {
			active = false;
			clearTimeout(timeout);
			clearInterval(tick);
			window.removeEventListener("pagehide", save);
			controls.current = null;
			player?.destroy();
			container.replaceChildren();
		};
	}, [controls, start, track, retry, retryManually]);

	return <section className="official-player" aria-labelledby="official-title">
		<header>
			<div><small>Player do YouTube</small><h2 id="official-title" tabIndex={-1} ref={heading}>{track.title}</h2></div>
			<button className="icon" type="button" onClick={onClose} aria-label="Fechar player do YouTube"><X /></button>
		</header>
		<div ref={host} className="official-video" />
		<output>{message || "Use a régua e os controles do Heard ou do YouTube. Automix e redução vocal dependem do áudio direto."}</output>
		<footer>
			{message && <button type="button" className="pill" onClick={retryManually}>Tentar novamente</button>}
			<a href={`https://music.youtube.com/watch?v=${track.id}`} target="_blank" rel="noreferrer">Abrir no YouTube Music</a>
		</footer>
	</section>;
}
