import { useEffect, useMemo, useState } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import {
	activeModel, analyzeEntry, automixStats, buildCandidateInputs, candidateGain,
	exportVotesDataset, forwardProbs, MAX_MIX_CUE, MIX_STYLE_LABELS, MIX_STYLES,
	type MixPlan, type MixStyle, pairGroupHash, planMix, recordMixVote, type TrackProfile,
} from "./automix";
import { EDGE_SECONDS, measureLoudness } from "./automix-analysis";
import { PageHeading } from "./browse";
import { DownloadSimple, Play, Sparkle, SpinnerGap, Stop, ThumbsDown, ThumbsUp, UploadSimple } from "./icons";
import { useMixAudition } from "./mix-audition";
import { MixTimeline } from "./mix-timeline";
import { Art, useCatalog } from "./music";
import { bpmMatchRate, type MixTweaks } from "./transition";

const FX_CONTROLS = [
	{ key: "filterHz", name: "Frequência do filtro", min: 250, max: 18000, step: 50, initial: 18000, display: (value: number) => `${value} Hz` },
	{ key: "resonance", name: "Ressonância", min: 0.2, max: 4, step: 0.1, initial: 0.7, display: (value: number) => `Q ${value.toFixed(1)}` },
	{ key: "echo", name: "Envio de eco", min: 0, max: 0.4, step: 0.01, initial: 0, display: (value: number) => `${Math.round(value * 100)}%` },
	{ key: "reverb", name: "Cauda de reverb", min: 0, max: 0.45, step: 0.01, initial: 0, display: (value: number) => `${Math.round(value * 100)}%` },
] as const;

function useTrackAnalysis(track?: Entry) {
	const [result, setResult] = useState<{ track: Entry; profile: TrackProfile | null }>();
	useEffect(() => {
		if (!track) return;
		let current = true;
		void analyzeEntry(track).catch(() => null).then((profile) => {
			if (current) setResult({ track, profile });
		});
		return () => { current = false; };
	}, [track]);
	return { profile: result?.track === track ? result?.profile : undefined, loading: Boolean(track && track !== result?.track) };
}

function edgeSpan(profile: TrackProfile | null | undefined, track?: Entry) {
	return profile?.edgeSeconds ?? (track?.seconds ? Math.min(track.seconds, EDGE_SECONDS) : EDGE_SECONDS);
}

function MixDeck({ slot, track, analysis, candidates, onSelect }: {
	slot: "a" | "b";
	track?: Entry;
	analysis: ReturnType<typeof useTrackAnalysis>;
	candidates: Entry[];
	onSelect: (track: Entry) => void;
}) {
	const [searching, setSearching] = useState(false);
	const [input, setInput] = useState("");
	const [query, setQuery] = useState("");
	useEffect(() => {
		const timer = window.setTimeout(() => setQuery(input.trim()), 300);
		return () => window.clearTimeout(timer);
	}, [input]);
	const search = useCatalog(searching && query.length >= 2 ? new URLSearchParams({ q: query, kind: "song" }).toString() : null);
	const features = slot === "a" ? analysis.profile?.tail : analysis.profile?.head;
	const power = features?.edge?.weighted_power;
	const loudness = power ? measureLoudness(power, 0, power.length) : null;
	function choose(entry: Entry) {
		setSearching(false);
		setInput("");
		setQuery("");
		onSelect(entry);
	}
	return (
		<section className="settings-card mix-deck-card">
			<div className="mix-deck-head">
				<h2 className="kicker">{slot === "a" ? "Deck A · Saída" : "Deck B · Entrada"}</h2>
				<button type="button" className="text-link" aria-expanded={searching} onClick={() => setSearching(!searching)}>
					{searching ? "Fechar busca" : "Buscar faixa"}
				</button>
			</div>
			<div className="mix-deck-track">
				<Art entry={track} />
				<div className="names">
					<b>{track?.title ?? "Selecione uma faixa"}</b>
					<small>{track ? [track.artist, analysis.profile ? `${clock(Math.round(analysis.profile.duration))} de áudio` : track.seconds ? clock(track.seconds) : ""].filter(Boolean).join(" · ") : "Use a fila, a biblioteca ou a busca"}</small>
					<output className="mix-badges">
						{analysis.loading && <span className="mix-badge"><SpinnerGap className="spin" /> Analisando…</span>}
						{features && <>
							<span className="mix-badge">{Math.round(features.bpm)} BPM estimado</span>
							{loudness !== null && <span className="mix-badge">{loudness.toFixed(1)} LUFS</span>}
						</>}
						{analysis.profile === null && <span className="mix-badge mix-badge-warn">Sem análise automática · ajuste manual disponível</span>}
					</output>
				</div>
			</div>
			{candidates.length > 0 && <label className="mix-picker">
				<span>Fila e biblioteca</span>
				<select className="select-field" value={track?.id ?? ""} onChange={(event) => {
					const entry = candidates.find(({ id }) => id === event.target.value);
					if (entry) choose(entry);
				}}>
					<option value="">Escolher faixa…</option>
					{track && !candidates.some(({ id }) => id === track.id) && <option value={track.id}>{track.title}</option>}
					{candidates.map((entry) => <option key={entry.id} value={entry.id}>{entry.title} — {entry.artist}</option>)}
				</select>
			</label>}
			{searching && <div className="mix-search-box">
				<input type="search" className="mix-search-input" aria-label={`Buscar faixa para o deck ${slot.toUpperCase()}`} placeholder="Música ou artista" value={input} onChange={(event) => setInput(event.target.value)} />
				{search.loading && <output>Buscando…</output>}
				{search.error && <button type="button" className="text-link" onClick={search.retry}>Falha na busca · tentar novamente</button>}
				{query.length >= 2 && !search.loading && !search.error && !search.entries.length && <small>Nenhuma faixa encontrada.</small>}
				{search.entries.length > 0 && <ul className="mix-search-results">
					{search.entries.slice(0, 6).map((entry) => <li key={entry.id}>
						<button type="button" onClick={() => choose(entry)}><Art entry={entry} /><span className="names"><b>{entry.title}</b><small>{entry.artist}</small></span></button>
					</li>)}
				</ul>}
			</div>}
		</section>
	);
}

export function TransitionStudio({ candidates, defaultA, defaultB, onImportLocal, onModelUpdated, onNotice, volume, onAudition }: {
	candidates: Entry[];
	defaultA?: Entry;
	defaultB?: Entry;
	onImportLocal: () => void;
	onModelUpdated: () => void;
	onNotice: (message: string) => void;
	volume: number;
	onAudition: () => void;
}) {
	const [pickedA, setPickedA] = useState(defaultA);
	const [pickedB, setPickedB] = useState(defaultB);
	const trackA = pickedA ?? candidates[0];
	const trackB = pickedB ?? candidates.find((entry) => entry.id !== trackA?.id);
	const analysisA = useTrackAnalysis(trackA);
	const analysisB = useTrackAnalysis(trackB);
	const profileA = analysisA.profile;
	const profileB = analysisB.profile;
	const [suggestion, setSuggestion] = useState<{ a: Entry; b: Entry; plan: MixPlan }>();
	const aiPlan = suggestion?.a === trackA && suggestion?.b === trackB ? suggestion?.plan : undefined;
	const [style, setStyle] = useState<MixStyle>("bass_swap");
	const [cueOut, setCueOut] = useState(2);
	const [cueIn, setCueIn] = useState(1.5);
	const [overlap, setOverlap] = useState(6);
	const [bpmMatch, setBpmMatch] = useState(true);
	const [manualRate, setManualRate] = useState(1);
	const [loop, setLoop] = useState(false);
	const [bypass, setBypass] = useState(false);
	const [tweaks, setTweaks] = useState<MixTweaks>({});
	const [stats, setStats] = useState(automixStats);
	const [saving, setSaving] = useState(false);
	const audition = useMixAudition(loop, bypass, tweaks, volume);
	const secondsA = edgeSpan(profileA, trackA);
	const secondsB = edgeSpan(profileB, trackB);
	const maxOverlap = Math.min(12, secondsA, secondsB / manualRate);
	const length = Math.min(overlap, maxOverlap);
	const maxCueOut = Math.min(MAX_MIX_CUE, Math.max(0, secondsA - length));
	const maxCueIn = Math.min(MAX_MIX_CUE, Math.max(0, secondsB - length * manualRate));
	const out = Math.min(cueOut, maxCueOut);
	const incoming = Math.min(cueIn, maxCueIn);
	const detectedRate = profileA && profileB ? bpmMatchRate(profileA.tail.bpm, profileB.head.bpm) : 1;

	useEffect(() => {
		if (!trackA || !trackB || !profileA || !profileB) return;
		let current = true;
		void planMix(trackA, trackB).then((plan) => {
			if (current && plan) setSuggestion({ a: trackA, b: trackB, plan });
		}).catch(() => {});
		return () => { current = false; };
	}, [trackA, trackB, profileA, profileB]);

	const weights = activeModel().weights;
	const evaluation = useMemo(() => {
		if (!profileA || !profileB) return null;
		const inputs = buildCandidateInputs(profileA.tail, profileB.head, out, incoming, length);
		const scores = forwardProbs(weights, inputs.seq, inputs.glob);
		return { ...inputs, scores, gain: candidateGain(profileA.tail, profileB.head, out, incoming, length) };
	}, [profileA, profileB, out, incoming, length, weights]);

	function applySuggestion() {
		if (!aiPlan) return;
		setStyle(aiPlan.style);
		setCueOut(aiPlan.cue_out);
		setCueIn(aiPlan.cue_in);
		setOverlap(aiPlan.seconds);
		setBpmMatch(aiPlan.bpm_match);
		setManualRate(aiPlan.bpm_match ? detectedRate : 1);
		setTweaks({});
	}

	async function saveRecipe(rating: 0 | 1) {
		if (!trackA || !trackB || !evaluation || saving) return;
		setSaving(true);
		try {
			const promoted = await recordMixVote({ style, seq: evaluation.seq, glob: evaluation.glob, rating, bpm_match: bpmMatch, group: pairGroupHash(trackA.id, trackB.id), source: "studio" });
			setStats(automixStats());
			onModelUpdated();
			onNotice(promoted ? "Avaliação salva. O modelo atualizado passou na validação local." : "Avaliação salva neste dispositivo.");
		} catch {
			onNotice("Não foi possível concluir a avaliação.");
		} finally {
			setSaving(false);
		}
	}

	function startAudition() {
		if (!trackA || !trackB) return;
		onAudition();
		audition.start({ tracks: [trackA, trackB], cueOut: out, cueIn: incoming, overlap: length, style,
			gainB: evaluation?.gain ?? 1, beatMs: profileA ? 60_000 / profileA.tail.bpm : 500, rate: manualRate, returnToTempo: bpmMatch });
	}

	return (
		<div className="mix-studio">
			<PageHeading title="Transition Studio" description="Alinhe duas faixas, ouça a transição e ajuste a passagem de um deck para o outro.">
				<button type="button" className="pill" onClick={onImportLocal}><UploadSimple /> Importar áudio</button>
			</PageHeading>
			<div className="mix-decks">
				<MixDeck slot="a" track={trackA} analysis={analysisA} candidates={candidates} onSelect={(entry) => { if (audition.playing) audition.stop(); setPickedA(entry); }} />
				<MixDeck slot="b" track={trackB} analysis={analysisB} candidates={candidates} onSelect={(entry) => { if (audition.playing) audition.stop(); setPickedB(entry); }} />
			</div>
			<section className="settings-card mix-stage" aria-labelledby="mix-timeline-heading">
				<div className="mix-stage-head">
					<div><h2 id="mix-timeline-heading">Linha do tempo</h2><p className="settings-note">0 s marca a entrada do deck B. Arraste os cues nas duas faixas para ajustar a sobreposição.</p></div>
					<div className="connection-actions">
						{aiPlan && <button type="button" className="pill" disabled={audition.playing} onClick={applySuggestion}><Sparkle /> Aplicar sugestão</button>}
						<button type="button" className="pill accent" disabled={!trackA || !trackB} onClick={() => audition.playing ? audition.stop() : startAudition()}>
							{audition.playing ? <><Stop weight="fill" /> Parar prévia</> : <><Play weight="fill" /> Testar transição</>}
						</button>
					</div>
				</div>
				<MixTimeline waveA={profileA?.tailWave} waveB={profileB?.headWave} secondsA={secondsA} secondsB={secondsB}
					cueOut={out} cueIn={incoming} overlap={length} rate={manualRate} playhead={audition.playhead} disabled={audition.playing || !trackA || !trackB}
					onCueOut={(value) => setCueOut(Math.max(0, Math.min(maxCueOut, value)))} onCueIn={(value) => setCueIn(Math.max(0, Math.min(maxCueIn, value)))} />
				<div className="mix-monitor">
					<output aria-live="polite">{audition.status || (aiPlan ? `Sugestão: ${MIX_STYLE_LABELS[aiPlan.style]}` : "Prévia pronta ao selecionar duas faixas.")}</output>
					<fieldset className="segments mix-monitor-modes">
						<legend className="sr-only">Comparação A/B com ganho compensado</legend>
						<button type="button" aria-pressed={!bypass} onClick={() => setBypass(false)}>A · Com FX</button>
						<button type="button" aria-pressed={bypass} onClick={() => setBypass(true)}>B · Bypass</button>
					</fieldset>
					<button type="button" className="chip" aria-pressed={loop} onClick={() => setLoop(!loop)}>Repetir trecho</button>
				</div>
				<fieldset className="mix-sliders" disabled={audition.playing || !trackA || !trackB}>
					<legend className="sr-only">Cues, duração e tempo</legend>
					{[
						{ name: "Cue de saída", value: out, min: 0, max: maxCueOut, step: 0.01, unit: `−${out.toFixed(2)} s do fim`, change: setCueOut },
						{ name: "Cue de entrada", value: incoming, min: 0, max: maxCueIn, step: 0.01, unit: `+${incoming.toFixed(2)} s`, change: setCueIn },
						{ name: "Sobreposição", value: length, min: Math.min(0.2, maxOverlap), max: maxOverlap, step: 0.01, unit: `${length.toFixed(2)} s`, change: setOverlap },
						{ name: "Velocidade do deck B", value: manualRate, min: 0.92, max: 1.08, step: 0.001, unit: `${(manualRate * 100).toFixed(1)}%`, change: setManualRate },
					].map(({ name, value, min, max, step, unit, change }) => <label className="mix-slider" key={name}>
						<span>{name} <b>{unit}</b></span>
						<input type="range" min={min} max={max} step={step} value={value} disabled={max <= min} aria-valuetext={unit} onChange={(event) => change(Number(event.target.value))} />
					</label>)}
				</fieldset>
				<label className="setting">
					<span>Sincronizar BPM <small>Preserva o tom e volta à velocidade original depois da entrada.</small></span>
					<input type="checkbox" className="switch" disabled={audition.playing} checked={bpmMatch} onChange={(event) => { setBpmMatch(event.target.checked); setManualRate(event.target.checked ? detectedRate : 1); }} />
				</label>
			</section>
			<section className="settings-card mix-stage" aria-labelledby="mix-fx-heading">
				<div className="mix-stage-head"><h2 id="mix-fx-heading">Efeitos de transição</h2><button type="button" className="text-link" disabled={!Object.keys(tweaks).length} onClick={() => { if (audition.playing) audition.stop(); setTweaks({}); }}>Restaurar preset</button></div>
				<fieldset className="mix-styles" disabled={audition.playing}>
					<legend>Predefinições</legend>
					<div className="mix-style-grid">
						{MIX_STYLES.map((preset, index) => <button key={preset} type="button" className="mix-style-btn" aria-pressed={style === preset}
							onClick={() => { setStyle(preset); setTweaks({}); }}>
							<span className="mix-style-name">{MIX_STYLE_LABELS[preset]}</span>
							{evaluation && <small>{Math.round(evaluation.scores[index] * 100)}%</small>}
						</button>)}
					</div>
				</fieldset>
				<div className="mix-sliders">
					{FX_CONTROLS.map(({ key, name, min, max, step, initial, display }) => <label className="mix-slider" key={key}>
						<span>{name} <b>{tweaks[key] === undefined ? "Preset" : display(tweaks[key])}</b></span>
						<input type="range" min={min} max={max} step={step} value={tweaks[key] ?? initial} onChange={(event) => setTweaks((previous) => ({ ...previous, [key]: Number(event.target.value) }))} />
					</label>)}
				</div>
				<div className="mix-live-settings">
					<label className="setting"><span>Troca de graves</span><input type="checkbox" className="switch" checked={tweaks.bassSwap ?? style === "bass_swap"} onChange={(event) => setTweaks({ ...tweaks, bassSwap: event.target.checked })} /></label>
					<label className="setting"><span>Divisão do eco</span><select className="select-field" value={tweaks.echoBeats ?? 1} onChange={(event) => setTweaks({ ...tweaks, echoBeats: Number(event.target.value) })}><option value={0.25}>¼ de batida</option><option value={0.5}>½ batida</option><option value={0.75}>¾ de batida</option><option value={1}>1 batida</option></select></label>
				</div>
				{evaluation && <div className="mix-metrics">
					<span>Graves sobrepostos <b>{Math.round(evaluation.glob[7] * 100)}%</b></span>
					<span>Ganho do deck B <b>{(20 * Math.log10(evaluation.gain)).toFixed(1)} dB</b></span>
				</div>}
				<div className="connection-actions">
					<button type="button" className="pill" disabled={!evaluation || saving} onClick={() => void saveRecipe(1)}><ThumbsUp /> Boa transição</button>
					<button type="button" className="pill quiet" disabled={!evaluation || saving} onClick={() => void saveRecipe(0)}><ThumbsDown /> Marcar como ruim</button>
					<button type="button" className="pill quiet" disabled={!stats.votes} onClick={() => { if (exportVotesDataset()) onNotice("Dataset exportado."); }}><DownloadSimple /> Dataset ({stats.votes})</button>
				</div>
			</section>
		</div>
	);
}
