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

type DisplayLine = LyricLine & {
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

export function Lyrics({
	track,
	position,
	controls,
	playing,
	compact = false,
	prefs = DEFAULT_LYRIC_PREFS,
	onSeek,
}: {
	track?: Entry;
	position: number;
	controls: React.RefObject<{ position(): number } | null>;
	playing: boolean;
	compact?: boolean;
	prefs?: LyricPrefs;
	onSeek?: (seconds: number) => void;
}) {
	const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
	const [message, setMessage] = useState("");
	const [liveIndex, setLiveIndex] = useState(-1);
	const activeLine = useRef<HTMLButtonElement>(null);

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
		const timed = prefs.reducedMotion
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
			const rom =
				prefs.romanization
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
	}, [lyrics, prefs.backingVocals, prefs.reducedMotion, prefs.romanization, prefs.repeatCount]);

	const leadOffset = prefs.leadTime ? 0.35 : 0;
	const synced = useMemo(() => lines.some((line) => line.time > 0), [lines]);
	const current = !synced ? -1 : playing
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
				if (activeWords?.length && nodes?.length) {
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
		const panel = el?.closest(".now-lyrics-panel");
		const behavior =
			prefs.reducedMotion ||
			matchMedia("(prefers-reduced-motion: reduce)").matches
				? "instant"
				: "smooth";
		if (el && panel)
			panel.scrollBy({
				top:
					el.getBoundingClientRect().top -
					panel.getBoundingClientRect().top -
					panel.clientHeight * 0.34,
				behavior,
			});
		else el?.scrollIntoView({ block: "center", behavior });
	}, [current, prefs.reducedMotion]);

	return (
		<section
			className={`lyrics ${compact ? "compact" : ""} ${prefs.focusMode ? "focus-mode" : ""}`}
		>
			{!compact && <h1>{track?.title ?? "Letras"}</h1>}
			{lines.length ? (
				<div className="lyrics-lines">
					{lines.map((line, i) => {
						const dist = current < 0 ? i + 1 : Math.abs(i - current);
						const isActive = synced && i === current;
						if (prefs.focusMode && current >= 0 && dist > 2) return null;
						const distTag = !synced
							? "plain"
							: isActive
								? "0"
								: dist === 1
									? "1"
									: dist === 2
										? "2"
										: "far";
						return (
							<button
								key={`${i}:${line.time}`}
								type="button"
								ref={isActive ? activeLine : undefined}
								data-dist={distTag}
								className={`lyric-line ${isActive ? "sung" : i < current ? "passed" : "upcoming"} ${line.backing ? "is-backing" : ""}`}
								onClick={() => onSeek?.(line.time)}
							>
								<span className="lyric-main">
									{isActive && !prefs.reducedMotion && line.words?.length
										? line.words.map((word, index) => (
												<span
													key={`${index}:${word.start}`}
													className="lyric-word"
												>
													{word.text}
												</span>
											))
										: line.text}
									{line.repeatBadge && (
										<span className="lyric-repeat">{line.repeatBadge}×</span>
									)}
								</span>
								{line.romanization && (
									<span className="lyric-rom">{line.romanization}</span>
								)}
								{prefs.translation && line.translation && (
									<span className="lyric-translation">{line.translation}</span>
								)}
								{prefs.translation && line.secondaryTranslation && (
									<span className="lyric-translation lyric-translation-alt">
										{line.secondaryTranslation}
									</span>
								)}
							</button>
						);
					})}
				</div>
			) : (
				<p className="plain">{lyrics?.plain || message}</p>
			)}
			{lyrics && (
				<small className="lyric-credit">Letras · {lyrics.provider}</small>
			)}
		</section>
	);
}
