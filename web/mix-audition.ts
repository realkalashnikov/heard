import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import type { MixStyle } from "./automix";
import { type MixTweaks, type PreparedDeck, prepare, scheduleTransition } from "./transition";

export type Preview = {
	tracks: [Entry, Entry];
	cueOut: number;
	cueIn: number;
	overlap: number;
	preserveAttack?: boolean;
	style?: MixStyle;
	gainB: number;
	beatMs: number;
	rate: number;
	returnToTempo: boolean;
	reference?: boolean;
	onCompared?: () => void;
};

function waitForAudio(audio: HTMLAudioElement, signal: AbortSignal, position?: number) {
	return new Promise<void>((resolve, reject) => {
		const ready = () => !audio.seeking && audio.readyState >= (position === undefined ? 1 : 3);
		const cleanup = () => {
			window.clearTimeout(timer);
			for (const type of ["loadedmetadata", "canplay", "seeked"]) audio.removeEventListener(type, onReady);
			audio.removeEventListener("error", onError);
			signal.removeEventListener("abort", onAbort);
		};
		const onReady = () => {
			if (!ready()) return;
			cleanup();
			resolve();
		};
		const fail = (error: Error) => {
			cleanup();
			reject(error);
		};
		const onError = () => fail(new Error("Não foi possível carregar o áudio da faixa."));
		const onAbort = () => fail(new DOMException("Prévia interrompida", "AbortError"));
		const timer = window.setTimeout(() => fail(new Error("Tempo esgotado ao carregar áudio.")), 12_000);
		for (const type of ["loadedmetadata", "canplay", "seeked"]) audio.addEventListener(type, onReady);
		audio.addEventListener("error", onError);
		signal.addEventListener("abort", onAbort, { once: true });
		if (signal.aborted) onAbort();
		else if (audio.error) onError();
		else {
			if (position !== undefined && Math.abs(audio.currentTime - position) > 0.008) audio.currentTime = position;
			onReady();
		}
	});
}

export function useMixAudition(loop: boolean, bypass: boolean, tweaks: MixTweaks, volume: number) {
	const [playing, setPlaying] = useState(false);
	const [status, setStatus] = useState("");
	const [playhead, setPlayhead] = useState<number | null>(null);
	const session = useRef<{
		decks: [PreparedDeck, PreparedDeck];
		abort: AbortController;
		timer: number;
		fade?: ReturnType<typeof scheduleTransition>;
	} | null>(null);
	const options = useRef({ loop, bypass, tweaks, volume });
	options.current = { loop, bypass, tweaks, volume };
	const dispose = useCallback(() => {
		const active = session.current;
		if (!active) return;
		session.current = null;
		active.abort.abort();
		clearTimeout(active.timer);
		for (const deck of active.decks) deck.close();
	}, []);
	useEffect(() => dispose, [dispose]);
	useEffect(() => {
		for (const deck of session.current?.decks ?? []) deck.setMixMonitor(bypass);
	}, [bypass]);
	useEffect(() => {
		session.current?.fade?.updateTweaks(tweaks);
	}, [tweaks]);
	useEffect(() => {
		for (const deck of session.current?.decks ?? []) deck.setOutputLevel(volume * 0.76);
	}, [volume]);

	function stop(message = "Prévia interrompida.") {
		dispose();
		setPlaying(false);
		setStatus(message);
		setPlayhead(null);
	}

	function start(preview: Preview) {
		dispose();
		setStatus("Preparando os dois decks…");
		setPlaying(true);
		const a = prepare(preview.tracks[0]);
		const b = prepare(preview.tracks[1]);
		const abort = new AbortController();
		const active = { decks: [a, b] as [PreparedDeck, PreparedDeck], abort, timer: 0, fade: undefined as ReturnType<typeof scheduleTransition> | undefined };
		session.current = active;
		for (const deck of active.decks) {
			deck.warmFx();
			deck.setOutputLevel(volume * 0.76);
			deck.setMixMonitor(preview.onCompared ? false : bypass);
		}
		const signal = abort.signal;
		const fail = (error: unknown) => {
			if (!signal.aborted) stop(error instanceof Error ? error.message : "Não foi possível tocar a prévia.");
		};
		async function cycle() {
			active.fade = undefined;
			for (const deck of active.decks) {
				deck.audio.pause();
				deck.clearMixEffect();
			}
			const tailEnd = a.audio.duration - preview.cueOut;
			const bAvailable = (b.audio.duration - preview.cueIn) / preview.rate;
			const overlap = Math.min(preview.overlap, tailEnd, bAvailable);
			if (!Number.isFinite(overlap) || tailEnd <= 0 || bAvailable <= 0 || (overlap !== 0 && overlap < 0.16)) {
				throw new Error("Ajuste os cues para deixar áudio disponível nos dois decks.");
			}
			if (a.atmos || b.atmos) throw new Error("Escolha duas gravações estéreo para ouvir a prévia.");
			const mixStart = tailEnd - overlap;
			const leadStart = Math.max(0, mixStart - 2.2);
			// Trim the preview at B's media end, but allow the outgoing wet tail to ring.
			const previewEnd = overlap + 2.35;
			a.setGain(1);
			b.setGain(overlap && !preview.preserveAttack ? 0 : 1);
			b.rampRate(preview.rate, preview.rate, 0);
			await Promise.all([
				waitForAudio(a.audio, signal, leadStart),
				waitForAudio(b.audio, signal, preview.cueIn),
			]);
			if (signal.aborted) return;
			await a.audio.play();
			if (signal.aborted) return;
			setStatus(preview.onCompared ? "Ouvindo a passagem…" : "Deck A · preparando a entrada");
			let starting = false;
			let handedOff = false;
			let lastPaint = -1;
			function tick() {
				if (signal.aborted) return;
				const fade = active.fade;
				const elapsed = fade?.elapsed() ?? (handedOff ? b.audio.currentTime - preview.cueIn : a.audio.currentTime - mixStart);
				if (!preview.onCompared && Math.abs(elapsed - lastPaint) >= 0.03) {
					setPlayhead(elapsed);
					lastPaint = elapsed;
				}
				if (!starting && (a.audio.ended || a.audio.currentTime >= mixStart)) {
					starting = true;
					if (!overlap) a.audio.pause();
					void b.audio.play().then(() => {
						if (signal.aborted) return;
						if (!overlap) {
							handedOff = true;
							if (!preview.onCompared) setStatus("Deck B · sem sobreposição");
							return;
						}
						const left = tailEnd - a.audio.currentTime - 0.02;
						if (left < overlap - 0.12) throw new Error("A entrada atrasou. Repita a prévia para ouvir a passagem inteira.");
						const seconds = Math.max(0.08, Math.min(overlap, left));
						const tweaks = preview.onCompared ? undefined : options.current.tweaks;
						active.fade = scheduleTransition(a, b, { ...preview, seconds, tweaks });
						if (!preview.onCompared) setStatus("Deck A → Deck B · transição em andamento");
					}).catch(fail);
				}
				const result = fade?.update();
				if (result?.handedOff && !handedOff) {
					handedOff = true;
					if (!preview.onCompared) setStatus("Deck B · fim da passagem");
				}
				if ((result?.finished ?? handedOff) && (elapsed >= previewEnd || b.audio.ended)) {
					if (!preview.onCompared && options.current.loop) void cycle().catch(fail);
					else {
						stop("Prévia concluída.");
						preview.onCompared?.();
					}
					return;
				}
				// Edge can throttle painting to 1 Hz even during audible playback.
				const untilCue = (mixStart - a.audio.currentTime) * 1000;
				active.timer = window.setTimeout(tick, starting ? 16 : Math.max(4, Math.min(32, untilCue)));
			}
			tick();
		}
		void Promise.all(active.decks.map(({ audio }) => waitForAudio(audio, signal)))
			.then(() => { if (!signal.aborted) return cycle(); })
			.catch(fail);
	}

	return { playing, status, playhead, start, stop };
}
