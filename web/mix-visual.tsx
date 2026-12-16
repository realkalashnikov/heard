import { useLayoutEffect, useRef } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { MIX_STYLE_LABELS } from "./automix";
import { Art } from "./music";
import type { ActiveMix, QueueItem } from "./playback";

function useMixProgress<T extends HTMLElement>(mix: ActiveMix | null) {
	const element = useRef<T>(null);
	useLayoutEffect(() => {
		const node = element.current;
		if (!mix || !node) return;
		const { elapsed, duration } = mix;
		const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
		let frame = 0;
		const update = () => {
			const progress = Math.min(1, elapsed() / duration);
			node.style.setProperty("--mix-progress", String(progress));
			if (progress < 1) frame = requestAnimationFrame(update);
		};
		const syncMotion = () => {
			cancelAnimationFrame(frame);
			if (!motion.matches) update();
		};
		syncMotion();
		motion.addEventListener("change", syncMotion);
		return () => {
			motion.removeEventListener("change", syncMotion);
			cancelAnimationFrame(frame);
			node.style.removeProperty("--mix-progress");
		};
	}, [mix]);
	return element;
}

export function MixBadge({ mix }: { mix: ActiveMix }) {
	const progress = useMixProgress<HTMLSpanElement>(mix);
	const mode = mix.mode === "automix" ? "Automix" : "Crossfade";
	const style = mix.style && MIX_STYLE_LABELS[mix.style];
	const title = mix.manual ? `${mode} · Troca rápida` : style ? `${mode} · ${style}` : mode;
	return (
		<span ref={progress} className="playback-mix" title={title}>
			<svg viewBox="0 0 28 16" fill="none" className="playback-mix-rings" aria-hidden="true">
				<circle cx="9" cy="8" r="5.4" />
				<circle cx="19" cy="8" r="5.4" />
				<circle className="playback-mix-out" cx="9" cy="8" r="5.4" pathLength="1" />
				<circle className="playback-mix-in" cx="19" cy="8" r="5.4" pathLength="1" />
			</svg>
			<span aria-hidden="true">{mode}</span>
			<span className="sr-only">Mixando · {title}</span>
		</span>
	);
}

export function MixArtwork({
	current,
	next,
	previousTrack,
	mix,
	compact = false,
}: {
	current?: QueueItem;
	next?: QueueItem;
	previousTrack?: Entry;
	mix: ActiveMix | null;
	compact?: boolean;
}) {
	const progress = useMixProgress<HTMLSpanElement>(mix);
	const covers = [{ key: current?.key ?? "", track: current?.track, layer: "in" }];
	if (mix) covers.unshift({ key: mix.from.key, track: previousTrack ?? mix.from.track, layer: "out" });
	if (next?.track.cover && next.key !== mix?.from.key) covers.push({ ...next, layer: "preload" });
	return (
		<span ref={progress} className={compact ? "bar-art-wrap" : "now-art-wrap"} data-mixing={mix ? mix.manual ? 'quick' : true : undefined}>
			{covers.map(({ key, track, layer }) => (
				<span key={key} className={`mix-cover-${layer}`} aria-hidden={layer !== "in" || undefined}>
					<Art entry={track} large={!compact} />
				</span>
			))}
			{mix && <span className="mix-cover-wave" aria-hidden="true" />}
			{mix && !compact && <output className="now-mix-tag"><MixBadge mix={mix} /></output>}
		</span>
	);
}
