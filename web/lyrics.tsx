import type { Entry } from "../packages/core/src/catalog";
import { DEFAULT_LYRIC_PREFS, type LyricPrefs } from "../packages/core/src/lyrics";
import { useLyrics } from "./use-lyrics";

const CJK_RE = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/;

function needsTrailingSpace(current: string, next?: string): boolean {
	if (!next || /\s$/.test(current) || /^\s/.test(next)) return false;
	if (/^[,.;:!?)\]}'"”’…—–]/.test(next)) return false;
	if (CJK_RE.test(current) && CJK_RE.test(next)) return false;
	return true;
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
	const { lyrics, lines, message, synced, current, activeLine } = useLyrics({
		track,
		position,
		controls,
		playing,
		prefs,
	});

	const provider = lyrics?.provider ?? null;
	const writersText = lyrics?.writers?.length
		? lyrics.writers.join(", ")
		: null;

	return (
		<section
			className={`lyrics ${compact ? "compact" : ""} ${prefs.focusMode ? "focus-mode" : ""}`}
		>
			{!synced && (lines.length > 0 || lyrics?.plain) && (
				<p className="lyric-sync-note">Letra sem sincronização</p>
			)}
			{lines.length ? (
				<div className="lyrics-lines">
					{lines.map((line, i) => {
						const dist = current < 0 ? i + 1 : Math.abs(i - current);
						const isActive = synced && i === current;
						if (prefs.focusMode && current >= 0 && dist > 2) return null;
						const Line = synced && onSeek ? "button" : "p";
						const distTag = !synced ? "plain" : isActive
								? "0"
								: dist === 1
									? "1"
									: dist === 2
										? "2"
										: "far";
						return (
							<Line
								key={`${i}:${line.time}`}
								type={Line === "button" ? "button" : undefined}
								ref={isActive ? (node: HTMLElement | null) => { activeLine.current = node; } : undefined}
								data-dist={distTag}
								aria-current={isActive || undefined}
								className={`lyric-line ${isActive ? "sung" : i < current ? "passed" : "upcoming"} ${synced && line.backing ? "is-backing" : ""}`}
								onClick={Line === "button" ? () => onSeek?.(line.time) : undefined}
							>
								<span className="lyric-main">
									{isActive && !prefs.reducedMotion && line.words?.length
										? line.words.map((word, index) => {
												const nextWord = line.words?.[index + 1]?.text;
												const display = needsTrailingSpace(word.text, nextWord)
													? `${word.text} `
													: word.text;
												return (
													<span
														key={`${index}:${word.start}`}
														className="lyric-word"
													>
														{display}
													</span>
												);
											})
										: line.text}
									{synced && line.repeatBadge && (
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
							</Line>
						);
					})}
				</div>
			) : (
				lyrics?.plain
					? <p className="lyric-line lyric-plain-text" data-dist="plain">{lyrics.plain}</p>
					: <output className="plain">{lyrics ? "Letra indisponível para esta gravação." : message}</output>
			)}
			{(writersText || lyrics?.copyright || provider) && (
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
					{provider && (
						<small className="lyric-provider">Letra · {provider}</small>
					)}
				</footer>
			)}
		</section>
	);
}
