import {
	DotsThree, Heart, Repeat, RepeatOnce, Shuffle, Faders,
	ListBullets,
	SpeakerHigh,
	SpeakerSlash,
	SpinnerGap,
} from "./icons";
import { type CSSProperties, useRef, useState } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import { MixArtwork, MixBadge } from "./mix-visual";
import type { ActiveMix, QueueItem } from "./playback";
import type { Page, Route } from "./routes";
import { SeekSlider } from "./seek-slider";
import { TrackCredits } from "./track-credits";
import { TransportGlyph } from "./transport-glyph";

type PlayerBarProps = {
	saved: boolean;
	onSave: () => Promise<void>;
	shuffle: boolean;
	repeat: 'off' | 'all' | 'one';
	onToggleShuffle: () => void;
	onCycleRepeat: () => void;
	onStudio: () => void;
	onAdd: () => void;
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
	saved, onSave, shuffle, repeat, onToggleShuffle, onCycleRepeat, onStudio, onAdd,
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
	const RepeatIcon = repeat === 'one' ? RepeatOnce : Repeat;
	const [saving, setSaving] = useState(false);
	const start = useRef<{x:number;y:number} | null>(null);
	const menu = useRef<HTMLDivElement>(null);
	return (
		<section className="bar" aria-label="Player">
			{mix && <output className="bar-mix"><MixBadge mix={mix} /></output>}
			<div className="current" onTouchStart={e => {
				const t = e.touches[0];
				start.current = e.touches.length === 1 && (e.target as Element).closest('.show-stage,.bar-art-wrap') ? {x:t.clientX,y:t.clientY} : null;
			}} onTouchEnd={e => {
				const origin = start.current;
				start.current = null;
				if (!origin) return;
				const dx = e.changedTouches[0].clientX - origin.x;
				const dy = e.changedTouches[0].clientY - origin.y;
				if (dy < -48 && -dy > Math.abs(dx)*1.5) onOpenStage();
				else if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)*1.5 && (dx < 0 ? canNext : canPrev)) onStep(dx < 0 ? 1 : -1);
			}}>
				<MixArtwork current={current} next={next} previousTrack={previousTrack} mix={mix} compact />
				<span className="names">
					<button type="button" className="show-stage" onClick={onOpenStage} aria-label={`Abrir Tocando agora: ${track.title}`}>
						<b>{track.title}</b>
					</button>
					<TrackCredits track={track} navigate={onCredit} />
				</span>
				<button className="icon bar-love" type="button" aria-label="Favorita" title={saved ? 'Remover das favoritas' : 'Adicionar às favoritas'} aria-pressed={saved} disabled={saving} aria-busy={saving}
					onClick={() => { setSaving(true); void onSave().finally(() => setSaving(false)); }}>
					{saving ? <SpinnerGap className="spin"/> : <Heart weight={saved ? 'fill' : 'regular'}/>}
				</button>
				<button className="icon bar-options" type="button" popoverTarget="bar-actions" aria-label="Mais opções da faixa"><DotsThree/></button>
				<div popover="auto" id="bar-actions" ref={menu} className="bar-actions">
					{([['Adicionar à fila',onAdd],['Transition Studio',onStudio],['Abrir Tocando agora',onOpenStage]] as const).map(([text, action]) =>
						<button key={text} type="button" onClick={() => { menu.current?.hidePopover(); action(); }}>{text}</button>)}
				</div>
			</div>

			<div className="bar-transport">
				<div className="buttons">
					<button type="button" className="icon bar-mode" aria-label="Ordem aleatória" aria-pressed={shuffle} onClick={onToggleShuffle}><Shuffle/></button>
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
					<button type="button" className="icon bar-mode" aria-label={repeat === 'one' ? 'Repetir faixa' : 'Repetir fila'} aria-pressed={repeat !== 'off'} onClick={onCycleRepeat}><RepeatIcon/></button>
				</div>
				<div className="timeline bar-progress">
					<span>{clock(position)}</span>
					<SeekSlider key={track.id} position={position} duration={duration} onSeek={onSeek} />
					<span>{clock(duration)}</span>
				</div>
			</div>

			<div className="bar-right">
				<button type="button" className="icon bar-studio" aria-label="Transition Studio" title="Transition Studio" onClick={onStudio}><Faders/></button>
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
