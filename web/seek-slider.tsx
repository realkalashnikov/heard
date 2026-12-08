import { type CSSProperties, useRef, useState } from "react";

type Props = { position: number; duration: number; onSeek: (seconds: number) => void; disabled?: boolean };

/** Preview a drag locally; only its release should request a new media segment. */
export function SeekSlider({ position, duration, onSeek, disabled }: Props) {
	const drag = useRef<{ pointerId: number; seconds?: number } | null>(null);
	const [preview, setPreview] = useState<number | null>(null);
	const max = duration || 1;
	const value = Math.min(preview ?? position, max);
	function finish(pointerId: number, commit: boolean) {
		if (drag.current?.pointerId !== pointerId) return;
		const { seconds } = drag.current;
		drag.current = null;
		setPreview(null);
		if (commit && seconds !== undefined) onSeek(seconds);
	}
	return <input type="range" aria-label="Posição da faixa" disabled={disabled}
		min="0" max={max} step="any" value={value} style={{ "--played": `${value * 100 / max}%` } as CSSProperties}
		onPointerDown={event => {
			if (!event.isPrimary || event.button !== 0) return;
			drag.current = { pointerId: event.pointerId };
			event.currentTarget.setPointerCapture(event.pointerId);
		}}
		onChange={event => {
			const seconds = event.currentTarget.valueAsNumber;
			if (!drag.current) { onSeek(seconds); return; } // Keyboard and assistive technology.
			drag.current.seconds = seconds;
			setPreview(seconds);
		}}
		onPointerUp={event => finish(event.pointerId, true)}
		onPointerCancel={event => finish(event.pointerId, false)}
		onLostPointerCapture={event => finish(event.pointerId, false)} />;
}
