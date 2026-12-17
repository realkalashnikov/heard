import { useEffect, useState } from 'react';
import type { HeardMix } from './automix';
import { ThumbsUp, ThumbsDown, X } from './icons';

export type MixReceipt = { id: string; owner: string; from: string; to: string; key: string; mix: HeardMix; time: number };

export function MixFeedback({ receipt, onRate }: { receipt: MixReceipt; onRate: (rating: 0 | 1) => void }) {
	const [hidden, setHidden] = useState(false);
	const [focused, setFocused] = useState(false);
	useEffect(() => {
		if (focused) return;
		const timer = window.setTimeout(() => setHidden(true), Math.max(0, receipt.time + 14000 - Date.now()));
		return () => clearTimeout(timer);
	}, [receipt.time, focused]);
	if (hidden) return null;
	return <section className="mix-feedback" aria-label="Avaliar transição" onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
		<div><small>Como foi a transição?</small><strong>{receipt.from} ⇢ {receipt.to}</strong></div>
		<button type="button" className="icon" aria-label="Boa transição" onClick={() => onRate(1)}><ThumbsUp /></button>
		<button type="button" className="icon" aria-label="Transição ruim" onClick={() => onRate(0)}><ThumbsDown /></button>
		<button type="button" className="icon" aria-label="Dispensar avaliação" onClick={() => setHidden(true)}><X /></button>
	</section>;
}
