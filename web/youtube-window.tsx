import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Minus, Plus, X } from "./icons";

type Point = { x: number; y: number };
export type VideoLayout = "floating" | "wide" | "compact";
// Keep the chosen spot across the intervening audio attempts, even when a
// different song mounts a new iframe. Fractions also survive a viewport resize.
const placements: Partial<Record<VideoLayout, Point>> = {};

function bounds(panel: HTMLElement) {
	return {
		x: Math.max(1, document.documentElement.clientWidth - panel.offsetWidth - 16),
		y: Math.max(1, window.innerHeight - panel.offsetHeight - 16),
	};
}

function move(panel: HTMLElement, layout: VideoLayout, x: number, y: number) {
	const limit = bounds(panel);
	const left = Math.round(Math.max(0, Math.min(x - 8, limit.x)));
	const top = Math.round(Math.max(0, Math.min(y - 8, limit.y)));
	placements[layout] = { x: left / limit.x, y: top / limit.y };
	panel.dataset.moved = "true";
	panel.style.left = `${left + 8}px`;
	panel.style.top = `${top + 8}px`;
	panel.style.bottom = "auto";
	panel.style.right = "auto";
}

export function YouTubeWindow({ title, layout, onClose, children }: {
	title: string;
	layout: VideoLayout;
	onClose: () => void;
	children: ReactNode;
}) {
	const panel = useRef<HTMLElement>(null);
	const drag = useRef<Point | null>(null);
	const [expanded, setExpanded] = useState(false);
	useLayoutEffect(() => {
		const node = panel.current;
		if (!node) return;
		function reposition() {
			if (!node) return;
			const placement = placements[layout];
			if (!placement) {
				delete node.dataset.moved;
				node.style.removeProperty("inset");
				return;
			}
			const limit = bounds(node);
			move(node, layout, placement.x * limit.x + 8, placement.y * limit.y + 8);
		}
		reposition();
		const observer = new ResizeObserver(reposition);
		observer.observe(node);
		window.addEventListener("resize", reposition);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", reposition);
		};
	}, [layout]);
	const sizeLabel = expanded ? "Reduzir vídeo" : "Ampliar vídeo";
	return <section ref={panel} className="official-player" data-expanded={expanded} aria-label={`YouTube · ${title}`}>
		<header>
			<button type="button" className="official-grip" title="Arraste ou use as setas para mover"
				aria-label="Mover vídeo do YouTube" aria-describedby="move-video-hint"
				onPointerDown={event => {
					if (event.button !== 0 || !event.isPrimary || !panel.current) return;
					const rect = panel.current.getBoundingClientRect();
					drag.current = { x: event.clientX - rect.left, y: event.clientY - rect.top };
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={event => {
					if (!drag.current || !event.isPrimary || !panel.current) return;
					move(panel.current, layout, event.clientX - drag.current.x, event.clientY - drag.current.y);
				}}
				onLostPointerCapture={() => { drag.current = null; }}
				onKeyDown={event => {
					if (!panel.current || !event.key.startsWith("Arrow")) return;
					event.preventDefault();
					event.stopPropagation();
					const { left, top } = panel.current.getBoundingClientRect();
					const dx = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
					const dy = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
					move(panel.current, layout, left + dx * 32, top + dy * 32);
				}}
				onClick={event => {
					if (event.detail || !panel.current) return;
					const rect = panel.current.getBoundingClientRect();
					move(panel.current, layout, rect.left < innerWidth / 2 ? innerWidth : 0, rect.top);
				}}>
				<svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
					<path d="M4 1h2v2H4zm4 0h2v2H8zM4 6h2v2H4zm4 0h2v2H8zm-4 5h2v2H4zm4 0h2v2H8z" />
				</svg>YouTube
			</button>
			<span className="sr-only" id="move-video-hint">Arraste, use as setas ou pressione Enter para trocar de lado.</span>
			<button type="button" className="icon" title={sizeLabel} aria-label={sizeLabel} onClick={() => setExpanded(v => !v)}>{expanded ? <Minus /> : <Plus />}</button>
			<button type="button" className="icon" onClick={onClose} aria-label="Fechar player do YouTube" title="Fechar vídeo e pausar"><X /></button>
		</header>
		{children}
	</section>;
}
