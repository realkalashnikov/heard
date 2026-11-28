import { useEffect } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { DEFAULT_LYRIC_PREFS, type LyricPrefs } from "../packages/core/src/lyrics";
import { useLyrics } from "./use-lyrics";

export function Lyrics({
	track,
	position,
	controls,
	playing,
	compact = false,
	prefs = DEFAULT_LYRIC_PREFS,
	onSeek,
	onSourceChange,
}: {
	track?: Entry;
	position: number;
	controls: React.RefObject<{ position(): number } | null>;
	playing: boolean;
	compact?: boolean;
	prefs?: LyricPrefs;
	onSeek?: (seconds: number) => void;
	onSourceChange?: (provider: string | null) => void;
}) {
	const { lyrics, lines, message, synced, current, activeLine } = useLyrics({
		track,
		position,
		controls,
		playing,
		prefs,
	});

	const provider = lyrics?.provider ?? null;
	useEffect(() => {
		onSourceChange?.(provider);
	}, [provider, onSourceChange]);

	const writersText = lyrics?.writers?.length
		? lyrics.writers.join(", ")
		: null;

	return (
		<section
			className={`lyrics ${compact ? "compact" : ""} ${prefs.focusMode ? "focus-mode" : ""}`}
		>
			{!onSourceChange && provider && (
				<header className="lyric-source-bar">
					<span className="lyric-source-pill">Fonte · {provider}</span>
				</header>
			)}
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
			{(writersText || lyrics?.copyright) && (
				<footer className="lyric-credits">
					{writersText && (
						<p className="lyric-writers">
							<span>Compositores</span>
							<strong>{writersText}</strong>
						</p>
					)}
					{lyrics?.copyright && (
						<small className="lyric-copyright">{lyrics.copyright}</small>
					)}
				</footer>
			)}
		</section>
	);
}
