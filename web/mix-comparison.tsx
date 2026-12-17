import { useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { type MixPlan, referenceMix, type TrackProfile } from "./automix";
import { Play, Stop } from "./icons";
import type { Preview, useMixAudition } from "./mix-audition";
import { bpmMatchRate } from "./transition";

type Version = { name: string; preview: Preview };

export function comparisonVersions(tracks: [Entry, Entry], profiles: [TrackProfile, TrackProfile], plan: MixPlan) {
	const [a, b] = profiles;
	function fromPlan(name: string, p: MixPlan, reference: boolean): Version {
		return {
			name,
			preview: {
				preserveAttack: 'reason' in p && p.reason === 'tail',
				tracks, reference, style: p.style, cueOut: p.cue_out, cueIn: p.cue_in, overlap: p.seconds,
				gainB: p.gain_b, beatMs: p.beat_ms, returnToTempo: p.bpm_match,
				rate: p.bpm_match ? bpmMatchRate(p.bpm_a, p.bpm_b) : 1,
			},
		};
	}
	const versions: Version[] = [
		fromPlan("Automix atual", plan, false),
		fromPlan("Automix anterior", referenceMix(a.tail, b.head), true),
		{ name: "Crossfade", preview: {
			tracks, cueOut: 0, cueIn: 0, overlap: Math.min(4, a.duration / 3, b.duration - 0.15),
			gainB: 1, beatMs: 500, rate: 1, returnToTempo: false,
		} },
	];
	for (let i = versions.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[versions[i], versions[j]] = [versions[j], versions[i]];
	}
	return versions;
}

export function MixComparison({ versions, audition, onAudition, onClose }: {
	versions: Version[];
	audition: ReturnType<typeof useMixAudition>;
	onAudition: () => void;
	onClose: () => void;
}) {
	const [current, setCurrent] = useState<number>();
	const [heard, setHeard] = useState<Set<number>>(new Set());
	const [revealed, setRevealed] = useState(false);
	const ready = heard.size === versions.length;
	function listen(index: number) {
		if (audition.playing && current === index) return audition.stop();
		setCurrent(index);
		onAudition();
		audition.start({ ...versions[index].preview, onCompared: () => setHeard(previous => new Set(previous).add(index)) });
	}
	return <section className="settings-card mix-stage" aria-labelledby="mix-blind-title">
		<div className="mix-stage-head">
			<div><h2 id="mix-blind-title">Teste cego</h2>
				<p className="settings-note">Ouça as três passagens até o fim. Qual delas soa melhor para você?</p></div>
			<button className="text-link" type="button" onClick={onClose}>Voltar aos ajustes</button>
		</div>
		<div className="mix-versions">
			{versions.map(({ name }, i) => {
				const active = audition.playing && current === i;
				return <button type="button" className="pill" aria-pressed={active} key={name} onClick={() => listen(i)}>
					{active ? <Stop weight="fill" /> : <Play weight="fill" />}
					{active ? "Parar" : "Ouvir"} {"ABC"[i]}{revealed ? ` · ${name}` : heard.has(i) ? " · ouvida" : ""}
				</button>;
			})}
		</div>
		<div className="mix-monitor">
			<output aria-live="polite">{heard.size} de 3 ouvidas. {current !== undefined && audition.status}</output>
			{!revealed && <button type="button" className="pill accent" disabled={!ready || audition.playing} onClick={() => setRevealed(true)}>Revelar versões</button>}
		</div>
	</section>;
}
