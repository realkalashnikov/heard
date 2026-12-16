import {
	ListBullets,
	SpeakerHigh,
	SpeakerSlash,
	SpinnerGap,
} from "./icons";
import type { CSSProperties } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import { MixArtwork, MixBadge } from "./mix-visual";
import type { ActiveMix, QueueItem } from "./playback";
import type { Page, Route } from "./routes";
import { SeekSlider } from "./seek-slider";
import { TrackCredits } from "./track-credits";
import { TransportGlyph } from "./transport-glyph";

type PlayerBarProps = {
	current: QueueItem;
	next?: QueueItem;
	previousTrack?: Entry;
	onCredit: (route: Route) => void;
	mix: ActiveMix | null;
	page: Page;
	playing: boolean;
	loadingAudio: boolean;
	position: number;
	duration: number;
	canPrev: boolean;
	canNext: boolean;
	queueCount: number;
	muted: boolean;
	effectiveVolume: number;
	onOpenStage: () => void;
	onOpenLyrics: () => void;
	onOpenQueue: () => void;
	onStep: (delta: -1 | 1) => void;
	onTogglePlay: () => void;
	onSeek: (seconds: number) => void;
	onToggleMute: () => void;
	onChangeVolume: (vol: number) => void;
};

export function PlayerBar({
	current,
	next,
	previousTrack,
	onCredit,
	mix,
	page,
	playing,
	loadingAudio,
	position,
	duration,
	canPrev,
	canNext,
	queueCount,
	muted,
	effectiveVolume,
	onOpenStage,
	onOpenLyrics,
	onOpenQueue,
	onStep,
	onTogglePlay,
	onSeek,
	onToggleMute,
	onChangeVolume,
}: PlayerBarProps) {
	const { track } = current;
	return (
		<section className="bar" aria-label="Player">
			{mix && <output className="bar-mix"><MixBadge mix={mix} /></output>}
			<div className="current">
				<MixArtwork current={current} next={next} previousTrack={previousTrack} mix={mix} compact />
				<span className="names">
					<button type="button" className="show-stage" onClick={onOpenStage} aria-label={`Abrir Tocando agora: ${track.title}`}>
						<b>{track.title}</b>
					</button>
					<TrackCredits track={track} navigate={onCredit} />
				</span>
			</div>

			<div className="bar-transport">
				<div className="buttons">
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
						className="play-button"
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
				</div>
				<div className="timeline bar-progress">
					<span>{clock(position)}</span>
					<SeekSlider key={track.id} position={position} duration={duration} onSeek={onSeek} />
					<span>{clock(duration)}</span>
				</div>
			</div>

			<div className="bar-right">
				<button
					type="button"
					className="icon lyrics-shortcut"
					aria-label="Abrir Letras"
					aria-current={page === "lyrics" ? "page" : undefined}
					onClick={onOpenLyrics}
				>
					<TransportGlyph name="lyrics" />
				</button>
				<button
					type="button"
					className="icon queue-shortcut"
					aria-label="Abrir fila"
					aria-current={page === "queue" ? "page" : undefined}
					onClick={onOpenQueue}
				>
					<ListBullets weight="bold" />
				</button>
				<div className="volume">
					<button
						type="button"
						className="icon"
						aria-label={muted ? "Ativar som" : "Silenciar"}
						onClick={onToggleMute}
					>
						{effectiveVolume === 0 ? (
							<SpeakerSlash weight="fill" />
						) : (
							<SpeakerHigh weight="fill" />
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
				</div>
			</div>
		</section>
	);
}
