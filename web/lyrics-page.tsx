import type { ComponentProps, CSSProperties } from "react";
import { type ArtworkTheme, StageBackdrop } from "./artwork";
import { PlaybackEmpty } from "./browse";
import { Lyrics } from "./lyrics";
import { Art } from "./music";
import { StageChrome } from "./stage-chrome";

export function LyricsPage({ track, chrome, mesh, theme, onSearch, onSettings, ...lyrics }: ComponentProps<typeof Lyrics> & {
	chrome: ComponentProps<typeof StageChrome>;
	mesh: boolean;
	theme?: ArtworkTheme;
	onSearch: () => void;
	onSettings: () => void;
}) {
	return (
		<div className={`now lyrics-stage ${mesh ? "mesh" : ""}`} data-stage={theme?.light ? "light" : "dark"}
			style={{ "--glow": theme?.glow } as CSSProperties}>
			<StageBackdrop active={mesh} theme={theme} />
			<StageChrome {...chrome} />
			<h1 className="sr-only">Letras</h1>
			{track ? (
				<section className="lyrics-stage-content" aria-labelledby="lyrics-title">
					<header className="lyrics-stage-track">
						{track.cover && <Art entry={track} />}
						<div>
							<h2 id="lyrics-title">{track.title}</h2>
							{track.artist && <p>{track.artist}</p>}
						</div>
					</header>
					{lyrics.prefs?.enabled === false ? (
						<div className="lyrics-disabled lyrics-stage-column">
							<p>As letras estão desativadas.</p>
							<button type="button" className="pill" onClick={onSettings}>Abrir ajustes de letras</button>
						</div>
					) : (
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Plain verses require a keyboard-scrollable region.
						<section key={`${track.source}:${track.id}`} className="lyrics-reader-scroll" data-lyrics-scroll aria-label="Versos da faixa atual" tabIndex={0}>
							<div className="lyrics-stage-column"><Lyrics track={track} {...lyrics} /></div>
						</section>
					)}
				</section>
			) : <div className="lyrics-stage-empty lyrics-stage-column"><PlaybackEmpty lyrics onSearch={onSearch} /></div>}
		</div>
	);
}
