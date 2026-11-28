import { useEffect, useRef, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import type { LyricsResult } from "../packages/core/src/lyrics";
import { backend } from "./music";

export function Lyrics({
	track,
	position,
	compact = false,
	onSeek,
}: {
	track?: Entry;
	position: number;
	compact?: boolean;
	onSeek?: (seconds: number) => void;
}) {
	const [lyrics, setLyrics] = useState<LyricsResult | null>(null);
	const [message, setMessage] = useState("");
	const activeLine = useRef<HTMLButtonElement>(null);
	useEffect(() => {
		const controller = new AbortController();
		setLyrics(null);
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
	}, [track]);
	const lines = lyrics?.lines ?? [];
	const current = lines.reduce(
		(index, line, i) => (line.time <= position ? i : index),
		-1,
	);
	useEffect(() => {
		if (current < 0) return;
		const el = activeLine.current;
		const panel = el?.closest(".now-lyrics-panel");
		const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches
			? "instant"
			: "smooth";
		if (el && panel)
			panel.scrollBy({
				top:
					el.getBoundingClientRect().top -
					panel.getBoundingClientRect().top -
					(panel.clientHeight - el.offsetHeight) / 2,
				behavior,
			});
		else el?.scrollIntoView({ block: "center", behavior });
	}, [current]);
	return (
		<section className={`lyrics ${compact ? "compact" : ""}`}>
			{!compact && <h1>{track?.title ?? "Letras"}</h1>}
			{lines.length ? (
				<div className="lyrics-lines">
					{lines.map((line, i) => (
						<button
							key={`${i}:${line.time}`}
							type="button"
							ref={i === current ? activeLine : undefined}
							className={`lyric-line ${i === current ? "sung" : i < current ? "passed" : "upcoming"}`}
							onClick={() => onSeek?.(line.time)}
						>
							{i === current && line.words?.length
								? line.words.map((word, index) => {
										const progress = Math.min(
											1,
											Math.max(
												0,
												(position - word.start) / (word.end - word.start),
											),
										);
										return (
											<span key={`${index}:${word.start}`}>
												<span
													className="lyric-word"
													style={{ backgroundSize: `${progress * 100}% 100%` }}
												>
													{word.text}
												</span>{" "}
											</span>
										);
									})
								: line.text}
							{line.translation && (
								<span className="lyric-translation">{line.translation}</span>
							)}
						</button>
					))}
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
