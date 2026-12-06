import { type CSSProperties, type PointerEvent, useRef } from "react";

const EMPTY_WAVE = [0.018];
const RULER_STEPS = [1, 2, 5, 10, 15];

export function MixTimeline({
	waveA = EMPTY_WAVE, waveB = EMPTY_WAVE, secondsA, secondsB,
	cueOut, cueIn, overlap, rate, playhead, onCueOut, onCueIn, disabled,
}: {
	waveA?: number[];
	waveB?: number[];
	secondsA: number;
	secondsB: number;
	cueOut: number;
	cueIn: number;
	overlap: number;
	rate: number;
	playhead: number | null;
	onCueOut: (cue: number) => void;
	onCueIn: (cue: number) => void;
	disabled: boolean;
}) {
	const aCue = secondsA - cueOut - overlap;
	const bCue = cueIn;
	const bSpan = secondsB / rate;
	const left = -Math.max(aCue, bCue / rate);
	const right = Math.max(overlap + cueOut, bSpan - bCue / rate);
	const span = Math.max(1, right - left);
	const asPct = (time: number) => `${(time - left) / span * 100}%`;
	const step = RULER_STEPS.find((seconds) => seconds >= span / 7) ?? 20;
	const first = Math.ceil(left / step) * step;
	const ticks = Array.from({ length: Math.max(0, Math.floor((right - first) / step) + 1) }, (_, i) => first + i * step);
	const drag = useRef<{ id: number; x: number; value: number; secondsPerPixel: number } | null>(null);

	function start(event: PointerEvent<HTMLDivElement>, cue: number) {
		if (disabled || event.button !== 0 || drag.current) return;
		const width = event.currentTarget.getBoundingClientRect().width;
		if (!width) return;
		drag.current = { id: event.pointerId, x: event.clientX, value: cue, secondsPerPixel: span / width };
		event.currentTarget.setPointerCapture(event.pointerId);
	}
	function move(event: PointerEvent<HTMLDivElement>, speed: number, setCue: (cue: number) => void) {
		const active = drag.current;
		if (!active || active.id !== event.pointerId) return;
		setCue(active.value + (event.clientX - active.x) * active.secondsPerPixel * speed);
	}

	return (
		<div className="mix-timeline" role="img" aria-label="Duas formas de onda alinhadas pelo início da transição. Use os controles Cue de saída e Cue de entrada para ajustar pelo teclado.">
			<div className="mix-ruler" aria-hidden="true">
				{ticks.map((time) => (
					<span key={time} data-zero={time === 0} style={{ left: asPct(time) }}>
						{time > 0 ? `+${time}` : time} s
					</span>
				))}
			</div>
			<div className="mix-lanes" aria-hidden="true" style={{ "--mix-zero": asPct(0), "--mix-end": asPct(overlap) } as CSSProperties}>
				{([
					{ label: "A · Saída", samples: waveA, from: -aCue, length: secondsA, marker: overlap, cue: cueOut, setCue: onCueOut, speed: -1 },
					{ label: "B · Entrada", samples: waveB, from: -bCue / rate, length: bSpan, marker: 0, cue: cueIn, setCue: onCueIn, speed: rate },
				] as const).map(({ label, samples, from, length, marker, cue, setCue, speed }) => (
					<div className="mix-lane" key={label}
						onPointerDown={(event) => start(event, cue)}
						onPointerMove={(event) => move(event, speed, setCue)}
						onLostPointerCapture={() => { drag.current = null; }}>
						<span className="mix-lane-label">{label}</span>
						<svg aria-hidden="true" className="mix-wave" viewBox={`0 0 ${samples.length} 100`} preserveAspectRatio="none"
							style={{ left: asPct(from), width: `${length / span * 100}%` }}>
							<path d={samples.map((level, index) => `M${index + 0.5} ${50 - level * 42}v${Math.max(1, level * 84)}`).join(" ")} />
						</svg>
						<span className="mix-cue" style={{ left: asPct(marker) }} />
					</div>
				))}
				{playhead !== null && <span className="mix-playhead" style={{ left: asPct(Math.max(left, Math.min(right, playhead))) }} />}
			</div>
		</div>
	);
}
