import { useEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import {
	DEFAULT_LYRIC_PREFS,
	hasNonLatinScript,
	isBackingVocalLine,
	type LyricLine,
	type LyricPrefs,
	type LyricsResult,
	romanizeOffline,
	synthesizeWordTiming,
} from "../packages/core/src/lyrics";
import { backend } from "./music";

export type DisplayLine = LyricLine & {
	repeatBadge?: number;
};

function lineAt(lines: DisplayLine[], time: number) {
	let idx = -1;
	for (let i = 0; i < lines.length; i++) if (lines[i].time <= time) idx = i;
	return idx;
}

function normLine(text: string) {
	return text.trim().toLowerCase().replace(/\s+/g, " ");
}

export function useLyrics({
	track,
	position,
	controls,
	playing,
	prefs = DEFAULT_LYRIC_PREFS,
}: {
	track?: Entry;
	position: number;
	controls: React.RefObject<{ position(): number } | null>;
	playing: boolean;
	prefs?: LyricPrefs;
}) {
	const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
	const [message, setMessage] = useState("");
	const [liveIndex, setLiveIndex] = useState(-1);
	const activeLine = useRef<HTMLElement>(null);

	const reqLang = prefs.translation ? prefs.translationLang : "";
	const reqLang2 = prefs.translation ? prefs.secondaryTranslation : "";
	const reqRom = prefs.romanization ? "1" : "";

	useEffect(() => {
		const controller = new AbortController();
		setLyrics(null);
		setLiveIndex(-1);
		if (!prefs.enabled) {
			setMessage("Letras em tempo real desativadas nos Ajustes.");
			return () => controller.abort();
		}
		setMessage(
			track ? "Buscando letra…" : "Escolha uma faixa para ver a letra.",
		);
		if (track) {
			const params = new URLSearchParams({
				title: track.title,
				artist: track.artist,
				album: track.album ?? "",
				duration: String(track.seconds ?? 0),
				id: track.source === "youtube" ? track.id : "",
			});
			if (reqLang) params.set("lang", reqLang);
			if (reqLang2) params.set("lang2", reqLang2);
			if (reqRom) params.set("romanize", reqRom);
			void fetch(`${backend}/api/lyrics?${params}`, {
				signal: controller.signal,
			})
				.then(async (response) => {
					if (!response.ok) throw new Error();
					const result: LyricsResult = await response.json();
					if (!controller.signal.aborted) setLyrics(result);
				})
				.catch(() => {
					if (!controller.signal.aborted)
						setMessage("Letra indisponível para esta gravação.");
				});
		}
		return () => controller.abort();
	}, [track, prefs.enabled, reqLang, reqLang2, reqRom]);

	const lines = useMemo<DisplayLine[]>(() => {
		const raw = lyrics?.lines ?? [];
		if (!raw.length) return [];
		const filtered = prefs.backingVocals
			? raw
			: raw.filter((l) => !(l.backing ?? isBackingVocalLine(l.text)));
		const timed = prefs.reducedMotion || !filtered.some((line) => line.time > 0)
			? filtered
			: synthesizeWordTiming(filtered);

		let runText = "";
		let runCount = 0;
		return timed.map((line) => {
			const norm = normLine(line.text);
			if (norm && norm === runText) {
				runCount += 1;
			} else {
				runText = norm;
				runCount = 1;
			}
			const rom = prefs.romanization
				? line.romanization ||
					(hasNonLatinScript(line.text)
						? romanizeOffline(line.text)
						: undefined)
				: undefined;
			return {
				...line,
				backing: line.backing ?? (isBackingVocalLine(line.text) || undefined),
				romanization: rom,
				repeatBadge: prefs.repeatCount && runCount >= 2 ? runCount : undefined,
			};
		});
	}, [
		lyrics,
		prefs.backingVocals,
		prefs.reducedMotion,
		prefs.romanization,
		prefs.repeatCount,
	]);

	const leadOffset = prefs.leadTime ? 0.35 : 0;
	const synced = useMemo(() => lines.some((line) => line.time > 0), [lines]);
	const current = !synced
		? -1
		: playing
			? liveIndex
			: lineAt(lines, position + leadOffset);
	const pausedAt = playing ? null : position;
	const simpleFill = prefs.reducedMotion;

	useEffect(() => {
		if (!synced) {
			setLiveIndex(-1);
			return;
		}
		let frame = 0;
		function paint() {
			const rawTime = pausedAt ?? controls.current?.position() ?? 0;
			const time = rawTime + leadOffset;
			const nextIdx = lineAt(lines, time);
			setLiveIndex((prev) => (prev === nextIdx ? prev : nextIdx));
			if (!simpleFill) {
				const activeWords = lines[nextIdx]?.words;
				const nodes =
					activeLine.current?.querySelectorAll<HTMLElement>(".lyric-word");
				if (activeWords && nodes?.length === activeWords.length) {
					nodes.forEach((node, index) => {
						const word = activeWords[index];
						if (!word) return;
						const span = Math.max(0.04, word.end - word.start);
						const fill = Math.max(0, Math.min(1, (time - word.start) / span));
						node.style.setProperty("--fill", `${(fill * 100).toFixed(1)}%`);
					});
				}
			}
			if (playing) frame = requestAnimationFrame(paint);
		}
		paint();
		return () => cancelAnimationFrame(frame);
	}, [controls, playing, lines, pausedAt, leadOffset, simpleFill, synced]);

	useEffect(() => {
		if (current < 0) return;
		const el = activeLine.current;
		const panel = el?.closest("[data-lyrics-scroll]");
		const behavior =
			prefs.reducedMotion ||
			matchMedia("(prefers-reduced-motion: reduce)").matches
				? "instant"
				: "smooth";
		if (!el || !panel) {
			el?.scrollIntoView({ block: "center", behavior });
			return;
		}
		const follow = (motion: ScrollBehavior) => {
			const line = el.getBoundingClientRect();
			const inset = Math.max(0, Math.min(panel.clientHeight * 0.34, (panel.clientHeight - line.height) / 2));
			panel.scrollBy({ top: line.top - panel.getBoundingClientRect().top - inset, behavior: motion });
		};
		follow(behavior);
		// The same verse can wrap differently after resizing or opening the video, even in pause.
		let width = panel.clientWidth;
		let height = panel.clientHeight;
		const observer = new ResizeObserver(() => {
			if (width === panel.clientWidth && height === panel.clientHeight) return;
			width = panel.clientWidth;
			height = panel.clientHeight;
			follow("instant");
		});
		observer.observe(panel);
		return () => observer.disconnect();
	}, [current, prefs.reducedMotion]);

	return { lyrics, lines, message, synced, current, activeLine };
}
