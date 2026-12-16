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
	Heart,
	UsersThree,
} from "./icons";
import { type ComponentProps, type CSSProperties, useRef } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import type { LyricPrefs } from "../packages/core/src/lyrics";
import { type ArtworkTheme, StageBackdrop } from "./artwork";
import type { SpatialOutput } from './atmos';
import { openExternalUrl } from "./external";
import { Lyrics } from "./lyrics";
import { MixArtwork, MixBadge } from "./mix-visual";
import type { ActiveMix, QueueItem } from "./playback";
import type { MainPage, Route } from "./routes";
import { SeekSlider } from "./seek-slider";
import { StageChrome } from "./stage-chrome";
import { TrackCredits } from "./track-credits";
import type { Transition } from "./transition";
import { TransportGlyph } from "./transport-glyph";

type NowPlayingProps = {
	current?: QueueItem;
	next?: QueueItem;
	previousTrack?: Entry;
	mesh: boolean;
	stageTheme?: ArtworkTheme;
	glow: string;
	chrome: ComponentProps<typeof StageChrome>;
	nowLyrics: boolean;
	onToggleLyrics: () => void;
	onNavigate: (page: MainPage) => void;
	onCredit: (route: Route) => void;
	saved: boolean;
	onToggleSave: (entry: Entry) => void;
	onAddToQueue: (entry: Entry) => void;
	hasLastfm: boolean;
	hasJamRoom: boolean;
	official: boolean;
	atmos?: SpatialOutput;
	linkedFile: boolean;
	onChooseFile: () => void;
	onUnlinkFile: () => void;
	transition: Transition;
	mix: ActiveMix | null;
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
	vocalLevel: number;
	onSetVocalLevel: (level: number) => void;
};

export function NowPlaying({
	current,
	next,
	previousTrack,
	mesh,
	stageTheme,
	glow,
	chrome,
	nowLyrics,
	onToggleLyrics,
	onNavigate,
	onCredit,
	saved,
	onToggleSave,
	onAddToQueue,
	hasLastfm,
	hasJamRoom,
	official,
	atmos,
	linkedFile,
	onChooseFile,
	onUnlinkFile,
	transition,
	mix,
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
	vocalLevel,
	onSetVocalLevel,
}: NowPlayingProps) {
	const track = current?.track;
	const RepeatIcon = repeat === "one" ? RepeatOnce : Repeat;
	const vocalsReduced = !official && !atmos && vocalLevel < 1;
	const vocalButton = useRef<HTMLButtonElement>(null);
	const trackMenu = useRef<HTMLDetailsElement>(null);
	const outputDescription = atmos === 'supported' ? 'O dispositivo informa suporte à renderização espacial.'
		: atmos === 'unsupported' ? 'A saída atual não oferece renderização espacial.' : 'Este navegador não confirma a saída espacial.';

	function selectAction(action: () => void) {
		if (trackMenu.current) {
			trackMenu.current.open = false;
			trackMenu.current.querySelector('summary')?.focus({ preventScroll: true });
		}
		action();
	}

	return (
		<section
			className={`now ${mesh ? "mesh" : "plain-surface"}`}
			data-stage={stageTheme?.light ? "light" : "dark"}
			style={{ "--glow": glow } as CSSProperties}
		>
			<StageBackdrop active={mesh} theme={stageTheme} />

			<StageChrome {...chrome} />

			<div className={`now-grid ${nowLyrics ? "with-lyrics" : ""}`}>
				<div className="now-player">
					<MixArtwork current={current} next={next} previousTrack={previousTrack} mix={mix} />

					<div className="now-meta">
						<div className="now-meta-text">
							<h1>{track?.title ?? "Nenhuma faixa"}</h1>
							{track ? <TrackCredits track={track} navigate={onCredit} /> : <p>Escolha uma faixa para começar</p>}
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
									<Heart weight={saved ? "fill" : "regular"} />
								</button>
								<details className="now-menu" ref={trackMenu}>
									<summary className="icon" aria-label="Mais opções da faixa">
										<DotsThree weight="bold" />
									</summary>
									<div className="now-menu-list">
										{track.source === 'youtube' && <button type="button" onClick={() => selectAction(onChooseFile)}>{linkedFile ? 'Trocar arquivo desta faixa' : 'Usar meu arquivo desta faixa'}</button>}
										{linkedFile && <button type="button" onClick={() => selectAction(onUnlinkFile)}>Voltar ao streaming</button>}
										<button type="button" onClick={() => selectAction(() => onAddToQueue(track))}>
											Adicionar à fila
										</button>
										{hasLastfm && (
											<button
												type="button"
												onClick={() => selectAction(() => onNavigate("lastfm"))}
											>
												Ver no Last.fm
											</button>
										)}
										{track.source === "youtube" && (
											<button
												type="button"
												onClick={() => selectAction(() => void openExternalUrl(`https://music.youtube.com/watch?v=${track.id}`))}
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
						<div className="timeline now-timeline">
							<span>{clock(position)}</span>
							<output className="now-mix-tag">
								{atmos ? <span title={`E-AC-3 JOC. ${outputDescription}`}>Mixagem Dolby Atmos</span> : official ? "YouTube" : mix ? <MixBadge mix={mix} /> : transition === "automix" ? "Automix" : transition === "crossfade" ? "Crossfade" : ""}
							</output>
							<SeekSlider key={current?.key} position={position} duration={duration} onSeek={onSeek} disabled={!track} />
							<span>−{clock(Math.max(0, duration - position))}</span>
						</div>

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
								aria-label={playing || loadingAudio ? "Pausar" : "Reproduzir"}
								aria-busy={loadingAudio}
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
							<div className="volume now-volume">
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
							</div>
						</div>
					</div>
				</div>

				{nowLyrics && (
					<div className="now-lyrics-stage">
						<div className="now-lyrics-col">
							{/* biome-ignore lint/a11y/noNoninteractiveTabindex: Plain verses require a keyboard-scrollable region. */}
							<section className="now-lyrics-panel" data-lyrics-scroll aria-label="Letra em Tocando agora" tabIndex={0}>
								<Lyrics
									controls={controls}
									playing={playing}
									compact
									track={track}
									position={position}
									prefs={lyricPrefs}
									onSeek={onSeek}
								/>
							</section>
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
					<div className="now-vocals">
						<button ref={vocalButton} type="button" className={`now-dock-btn ${vocalsReduced ? "is-active" : ""}`}
							aria-label="Redução vocal" aria-pressed={vocalsReduced} disabled={!track || official || Boolean(atmos)}
							title={atmos ? "A mixagem Atmos é reproduzida sem efeitos do Heard" : official ? "Disponível com áudio direto" : vocalsReduced ? "Restaurar vocais" : "Reduzir vocais"}
							onClick={() => onSetVocalLevel(vocalsReduced ? 1 : 0.18)}>
							<TransportGlyph name="sing" />
						</button>
						{track && vocalsReduced && (
							<div className="karaoke-capsule" style={{ "--vocal": `${Math.round(vocalLevel * 100)}%` } as CSSProperties}>
								<span className="karaoke-fill" aria-hidden="true" />
								<input type="range" className="karaoke-slider" aria-label="Volume da voz (Karaokê)"
									min="0" max="100" value={Math.round(vocalLevel * 100)} onChange={(event) => {
										const level = Number(event.target.value) / 100;
										if (level === 1) vocalButton.current?.focus();
										onSetVocalLevel(level);
									}} />
							</div>
						)}
					</div>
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
