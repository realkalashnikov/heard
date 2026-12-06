import {
	ListBullets,
	SpeakerHigh,
	SpeakerSlash,
	SpinnerGap,
} from "./icons";
import type { CSSProperties } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import { MixBadge } from "./mix-visual";
import { Art } from "./music";
import type { ActiveMix } from "./playback";
import type { Page } from "./routes";
import { TransportGlyph } from "./transport-glyph";

type PlayerBarProps = {
	track: Entry;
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
	track,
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
	return (
		<section className="bar" aria-label="Player">
			<output className="bar-mix">{mix && <MixBadge mix={mix} />}</output>
			<button
				type="button"
				className="current"
				onClick={onOpenStage}
				aria-label={`Abrir Tocando agora: ${track.title}`}
			>
				<Art entry={track} />
				<span className="names">
					<b>{track.title}</b>
					<small>
						{loadingAudio ? "Carregando…" : track.artist || "Heard Music"}
					</small>
				</span>
			</button>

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
						step="any"
						value={Math.min(position, duration || 1)}
						onChange={(e) => onSeek(Number(e.target.value))}
					/>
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
