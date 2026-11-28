import {
	DotsThree,
	ListBullets,
	Repeat,
	RepeatOnce,
	Shuffle,
	SpeakerHigh,
	SpeakerLow,
	SpeakerSlash,
	SpinnerGap,
	Star,
	UsersThree,
} from "@phosphor-icons/react";
import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import type { LyricPrefs } from "../packages/core/src/lyrics";
import { type ArtworkTheme, StageBackdrop } from "./artwork";
import { openExternalUrl } from "./external";
import { Lyrics } from "./lyrics";
import { Art } from "./music";
import type { Page } from "./navigation";
import type { Transition } from "./transition";
import { TransportGlyph } from "./transport-glyph";

type NowPlayingProps = {
	track?: Entry;
	mesh: boolean;
	stageTheme?: ArtworkTheme;
	glow: string;
	windowControls: ReactNode;
	nowLyrics: boolean;
	onToggleLyrics: () => void;
	onBack: () => void;
	onNavigate: (page: Page) => void;
	saved: boolean;
	onToggleSave: (entry: Entry) => void;
	onAddToQueue: (entry: Entry) => void;
	hasLastfm: boolean;
	hasJamRoom: boolean;
	transition: Transition;
	mixLabel?: string;
	position: number;
	duration: number;
	playing: boolean;
	loadingAudio: boolean;
	canPrev: boolean;
	canNext: boolean;
	queueCount: number;
	shuffle: boolean;
	repeat: "off" | "all" | "one";
	onToggleShuffle: () => void;
	onCycleRepeat: () => void;
	onStep: (delta: -1 | 1) => void;
	onTogglePlay: () => void;
	onSeek: (seconds: number) => void;
	controls: React.RefObject<{ position(): number } | null>;
	muted: boolean;
	effectiveVolume: number;
	onToggleMute: () => void;
	onChangeVolume: (vol: number) => void;
	lyricPrefs: LyricPrefs;
	karaokeOpen: boolean;
	vocalLevel: number;
	onSetKaraokeOpen: (open: boolean) => void;
	onSetVocalLevel: (level: number) => void;
};

export function NowPlaying({
	track,
	mesh,
	stageTheme,
	glow,
	windowControls,
	nowLyrics,
	onToggleLyrics,
	onBack,
	onNavigate,
	saved,
	onToggleSave,
	onAddToQueue,
	hasLastfm,
	hasJamRoom,
	transition,
	mixLabel,
	position,
	duration,
	playing,
	loadingAudio,
	canPrev,
	canNext,
	queueCount,
	shuffle,
	repeat,
	onToggleShuffle,
	onCycleRepeat,
	onStep,
	onTogglePlay,
	onSeek,
	controls,
	muted,
	effectiveVolume,
	onToggleMute,
	onChangeVolume,
	lyricPrefs,
	karaokeOpen,
	vocalLevel,
	onSetKaraokeOpen,
	onSetVocalLevel,
}: NowPlayingProps) {
	const [lyricSource, setLyricSource] = useState<string | null>(null);
	const RepeatIcon = repeat === "one" ? RepeatOnce : Repeat;

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
			onBack();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onBack]);

	return (
		<section
			className={`now ${mesh ? "mesh" : "plain-surface"}`}
			data-stage={stageTheme?.light ? "light" : "dark"}
			style={{ "--glow": glow } as CSSProperties}
		>
			<StageBackdrop active={mesh} theme={stageTheme} />

			<header className="now-chrome">
				<button
					type="button"
					className="now-ghost-btn"
					aria-label="Voltar"
					title="Voltar (Esc)"
					onClick={onBack}
				>
					<span className="sheet-handle" aria-hidden="true" />
				</button>

				<div className="topbar-actions">{windowControls}</div>
			</header>

			<div className={`now-grid ${nowLyrics ? "with-lyrics" : ""}`}>
				<div className="now-player">
					<div className="now-art-wrap">
						<Art entry={track} large />
					</div>

					<div className="now-meta">
						<div className="now-meta-text">
							<h1>{track?.title ?? "Nenhuma faixa"}</h1>
							<p>{track?.artist || "Escolha uma faixa para começar"}</p>
						</div>
						{track && (
							<div className="now-meta-actions">
								<button
									className="icon now-favorite"
									type="button"
									aria-label="Favorita"
									aria-pressed={saved}
									onClick={() => onToggleSave(track)}
								>
									<Star weight={saved ? "fill" : "regular"} />
								</button>
								<details className="now-menu">
									<summary className="icon" aria-label="Mais opções da faixa">
										<DotsThree weight="bold" />
									</summary>
									<div className="now-menu-list">
										<button type="button" onClick={() => onAddToQueue(track)}>
											Adicionar à fila
										</button>
										{hasLastfm && (
											<button
												type="button"
												onClick={() => onNavigate("lastfm")}
											>
												Ver no Last.fm
											</button>
										)}
										{track.source === "youtube" && (
											<button
												type="button"
												onClick={() =>
													void openExternalUrl(
														`https://music.youtube.com/watch?v=${track.id}`,
													)
												}
											>
												Abrir no YouTube Music
											</button>
										)}
									</div>
								</details>
							</div>
						)}
					</div>

					<div className="now-controls">
						<label className="timeline now-timeline">
							<span>{clock(position)}</span>
							<span className="now-mix-tag" aria-hidden="true">
								{transition === "automix"
									? mixLabel || "Automix"
									: transition === "crossfade"
										? "Crossfade"
										: ""}
							</span>
							<input
								type="range"
								aria-label="Posição da faixa"
								style={
									{
										"--played": `${Math.min(100, (position * 100) / (duration || 1))}%`,
									} as CSSProperties
								}
								min="0"
								max={duration || 1}
								value={Math.min(position, duration || 1)}
								disabled={!track}
								onChange={(e) => onSeek(Number(e.target.value))}
							/>
							<span>−{clock(Math.max(0, duration - position))}</span>
						</label>

						<div className="buttons now-buttons">
							<button
								type="button"
								className={`icon ot-toggle ${shuffle ? "is-on" : ""}`}
								aria-label="Ordem aleatória"
								aria-pressed={shuffle}
								onClick={onToggleShuffle}
							>
								<Shuffle weight={shuffle ? "bold" : "regular"} />
							</button>
							<button
								type="button"
								className="icon"
								aria-label="Faixa anterior"
								disabled={!canPrev}
								onClick={() => onStep(-1)}
							>
								<TransportGlyph name="previous" />
							</button>
							<button
								type="button"
								className="play-button now-play-button"
								aria-label={playing ? "Pausar" : "Reproduzir"}
								disabled={!queueCount}
								onClick={onTogglePlay}
							>
								{loadingAudio ? (
									<SpinnerGap className="spin" />
								) : playing ? (
									<TransportGlyph name="pause" />
								) : (
									<TransportGlyph name="play" />
								)}
							</button>
							<button
								type="button"
								className="icon"
								aria-label="Próxima faixa"
								disabled={!canNext}
								onClick={() => onStep(1)}
							>
								<TransportGlyph name="next" />
							</button>
							<button
								type="button"
								className={`icon ot-toggle ${repeat !== "off" ? "is-on" : ""}`}
								aria-label={
									repeat === "one"
										? "Repetir faixa"
										: repeat === "all"
											? "Repetir fila"
											: "Ativar repetição"
								}
								aria-pressed={repeat !== "off"}
								onClick={onCycleRepeat}
							>
								<RepeatIcon weight={repeat !== "off" ? "bold" : "regular"} />
							</button>
						</div>

						<div className="now-bottom-row">
							<label className="volume now-volume">
								<button
									type="button"
									className="icon"
									aria-label={muted ? "Ativar som" : "Silenciar"}
									onClick={onToggleMute}
								>
									{effectiveVolume === 0 ? (
										<SpeakerSlash weight="fill" />
									) : (
										<SpeakerLow weight="fill" />
									)}
								</button>
								<input
									type="range"
									aria-label="Volume"
									style={{ "--played": `${effectiveVolume}%` } as CSSProperties}
									min="0"
									max="100"
									value={effectiveVolume}
									onChange={(e) => onChangeVolume(Number(e.target.value))}
								/>
								<SpeakerHigh
									weight="fill"
									className="now-volume-high"
									aria-hidden="true"
								/>
							</label>
						</div>
					</div>
				</div>

				{nowLyrics && (
					<div className="now-lyrics-stage">
						<div className="now-lyrics-col">
							{lyricSource && (
								<div className="now-lyrics-head">
									<span className="lyric-source-pill">
										Letra · {lyricSource}
									</span>
								</div>
							)}
							<div className="now-lyrics-panel">
								<Lyrics
									controls={controls}
									playing={playing}
									compact
									track={track}
									position={position}
									prefs={lyricPrefs}
									onSeek={onSeek}
									onSourceChange={setLyricSource}
								/>
							</div>
						</div>

						<div
							className={`karaoke-rail ${karaokeOpen || vocalLevel < 0.99 ? "is-open" : ""}`}
						>
							<div
								className="karaoke-capsule"
								style={
									{
										"--vocal": `${Math.round(vocalLevel * 100)}%`,
									} as CSSProperties
								}
							>
								{karaokeOpen ? (
									<>
										<span className="karaoke-fill" aria-hidden="true" />
										<button
											type="button"
											className="karaoke-icon-btn"
											aria-label="Desativar redução vocal"
											aria-pressed={true}
											onClick={() => {
												onSetKaraokeOpen(false);
												onSetVocalLevel(1);
											}}
										>
											<TransportGlyph name="sing" />
										</button>
										<input
											type="range"
											className="karaoke-slider"
											aria-label="Volume da voz (Karaokê)"
											min="0"
											max="100"
											value={Math.round(vocalLevel * 100)}
											onChange={(e) =>
												onSetVocalLevel(Number(e.target.value) / 100)
											}
										/>
									</>
								) : (
									<button
										type="button"
										className="karaoke-capsule-trigger"
										aria-label="Modo Karaokê (reduzir voz)"
										aria-pressed={false}
										onClick={() => {
											onSetKaraokeOpen(true);
											if (vocalLevel >= 0.99) onSetVocalLevel(0.18);
										}}
									>
										<TransportGlyph name="sing" />
									</button>
								)}
							</div>
						</div>
					</div>
				)}
			</div>

			<footer className="now-footer">
				<button
					type="button"
					className={`now-dock-btn ${hasJamRoom ? "is-active" : ""}`}
					aria-label="Abrir sessão Jam"
					onClick={() => onNavigate("jam")}
				>
					<UsersThree weight={hasJamRoom ? "fill" : "regular"} />
				</button>
				<div className="now-footer-end">
					<button
						type="button"
						className={`now-dock-btn ${nowLyrics ? "is-active" : ""}`}
						aria-label="Alternar letras"
						aria-pressed={nowLyrics}
						onClick={onToggleLyrics}
					>
						<TransportGlyph name="lyrics" />
					</button>
					<button
						type="button"
						className="now-dock-btn"
						aria-label="Abrir fila"
						onClick={() => onNavigate("queue")}
					>
						<ListBullets weight="bold" />
					</button>
				</div>
			</footer>
		</section>
	);
}
