import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import {
	activeModel, analyzeEntry, type automixStats, buildCandidateInputs, candidateGain, nativeMix,
	exportVotesDataset, forwardProbs, MAX_MIX_CUE, MIX_STYLE_LABELS, MIX_STYLES,
	type AdaptivePlan, type MixStyle, recordingGroup, planMixLocal, recordMixVote, type TrackProfile,
} from "./automix";
import { EDGE_SECONDS, measureLoudness } from "./automix-analysis";
import { PageHeading } from "./browse";
import { DownloadSimple, Play, Sparkle, SpinnerGap, Stop, ThumbsDown, ThumbsUp, UploadSimple } from "./icons";
import { useMixAudition } from "./mix-audition";
import { comparisonVersions, MixComparison } from "./mix-comparison";
import { communityStatus, pairFingerprint } from "./mix-community";
import { MIX_BACKBONE, ORIGINAL_HEAD } from '../packages/core/src/mix-learning';
import type { Taste } from '../packages/core/src/mix-taste';
import { MixTimeline } from "./mix-timeline";
import { Art, useCatalog } from "./music";
import { bpmMatchRate, type MixTweaks } from "./transition";

const REASONS: Record<AdaptivePlan["reason"], string> = {
	end: "Sem sobreposição · uma faixa de cada vez",
	silence: "Sem sobreposição · encurta só o silêncio",
	fade: "Transição limpa · acompanha a queda de volume",
	tail: 'Saída suave · preserva o primeiro ataque da próxima faixa',
	pulse: "Transição limpa · batidas alinhadas",
	bass: "Troca de graves · batidas alinhadas",
};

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
	const duration = analysis.profile ? `${clock(Math.round(analysis.profile.duration))} de áudio` : track?.seconds ? clock(track.seconds) : "";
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
					<small>{track ? [track.artist, duration].filter(Boolean).join(" · ") : "Use a fila, a biblioteca ou a busca"}</small>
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

type ModelStats = ReturnType<typeof automixStats>;

function ModelReport({ stats, learning, preferences }: { stats: ModelStats; learning: boolean; preferences: number }) {
	const { meta, release, votes } = stats;
	const base = release === 'bundled' || release === ORIGINAL_HEAD;
	const origin = stats.custom ? stats.trainedLocally ? 'Treinado neste dispositivo' : 'Pesos importados' : base ? 'Original' : 'Coletivo';
	const { enabled, waiting, sent } = communityStatus();
	const count = (n?: number) => n?.toLocaleString('pt-BR') ?? '—';
	return <details className="model-report">
		<summary>Modelo e treino · {stats.version} · {origin} · {votes} {votes === 1 ? 'voto local' : 'votos locais'}</summary>
		<p>{stats.custom ? stats.version : MIX_BACKBONE} · {meta?.dataset?.toUpperCase() ?? 'Dataset não informado'}{!stats.custom && ` · ${release === 'bundled' ? 'embutido' : release.slice(0,12)}`}</p>
		<div className="mix-metrics">
			<span>Treino <b>{count(meta?.train_candidates)}</b></span><span>Validação <b>{count(meta?.val_candidates)}</b></span>
			<span>Perda de validação <b>{meta?.val_loss?.toFixed(4) ?? '—'}</b></span>
			{meta?.val_top1_style !== undefined && <span>Acerto de estilo <b>{(100 * meta.val_top1_style).toFixed(1)}%</b></span>}
		</div>
		<p>Essas métricas são do modelo ativo. Acertar o estilo do conjunto de validação não mede se a mistura soou bem. Use o teste cego para comparar o Automix atual, o anterior e o crossfade.</p>
		<p><b>Seu perfil:</b> {learning ? `${preferences} preferências na classificação. ${stats.studioCount} votos no Studio e ${votes-stats.studioCount} na fila. ${nativeMix ? 'O app pode treinar localmente a partir de 12 votos.' : 'O navegador personaliza a escolha, sem treinar novos pesos.'}` : 'Personalização desativada.'}</p>
		<p><b>Treino coletivo:</b> {enabled ? `${sent} envios confirmados neste dispositivo · ${waiting} pendentes.` : 'Contribuição desativada neste dispositivo.'} Apenas avaliações elegíveis de arquivos locais autorizados. O treino semanal exige pelo menos 96 exemplos de treino e 24 de validação, com notas positivas e negativas.</p>
		<a className="text-link" href="https://github.com/realkalashnikov/heard/actions/workflows/automix.yml" target="_blank" rel="noreferrer">Ver execuções e logs do treino ↗</a>
	</details>;
}

type Suggestion = { track: Entry; plan: AdaptivePlan };

export function TransitionStudio({ candidates, defaultA, defaultB, onImportLocal, onModelUpdated, onNotice, volume, onAudition, taste, stats, learning, mode, onEnable, lastHandoff }: {
	taste: Taste[];
	stats: ModelStats;
	learning: boolean;
	mode: string;
	onEnable: () => void;
	lastHandoff?: string;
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
	const model = activeModel();
	const aiPlan = useMemo(() => profileA && profileB && trackA && trackB ? planMixLocal(profileA.tail, profileB.head, model, { rows: taste, group: recordingGroup(trackA,trackB) }) : null, [profileA, profileB, model, taste, trackA, trackB]);
	const [matches,setMatches] = useState<Suggestion[]>([]);
	const [progress,setProgress] = useState('');
	const [searching,setSearching] = useState(false);
	const scan = useRef(0);
	useEffect(() => () => { scan.current++; }, []);
	async function recommend() {
		if (!profileA || !trackA) return;
		const id = ++scan.current;
		const pool = candidates.filter(t => t.id !== trackA.id && t.id !== trackB?.id).slice(0, 5);
		const results: Suggestion[] = [];
		let analyzed = 0;
		setMatches([]);
		setSearching(true);
		for (const [i,track] of pool.entries()) {
			setProgress(`Analisando ${i+1} de ${pool.length} · ${track.title}`);
			const profile = await analyzeEntry(track).catch(() => null);
			if (id !== scan.current) return;
			if (!profile) continue;
			analyzed++;
			const plan = planMixLocal(profileA.tail, profile.head, model, { rows:taste, group:recordingGroup(trackA,track) });
			if (plan.seconds) results.push({ track, plan });
		}
		setMatches(results.sort((a,b) => b.plan.confidence-a.plan.confidence).slice(0,3));
		setProgress(pool.length ? `${analyzed} de ${pool.length} analisadas · ${results.length} com sobreposição segura` : 'Adicione mais faixas à fila ou à biblioteca.');
		setSearching(false);
	}
	const [versions, setVersions] = useState<ReturnType<typeof comparisonVersions>>();
	const edited = useRef(false);
	const [style, setStyle] = useState<MixStyle>("clean");
	const [cueOut, setCueOut] = useState(0);
	const [cueIn, setCueIn] = useState(0);
	const [overlap, setOverlap] = useState(4);
	const [bpmMatch, setBpmMatch] = useState(false);
	const [manualRate, setManualRate] = useState(1);
	const [loop, setLoop] = useState(false);
	const [bypass, setBypass] = useState(false);
	const [tweaks, setTweaks] = useState<MixTweaks>({});
	const [saving, setSaving] = useState(false);
	const audition = useMixAudition(loop, bypass, tweaks, volume);
	const secondsA = edgeSpan(profileA, trackA);
	const secondsB = edgeSpan(profileB, trackB);
	const maxOverlap = Math.min(12, secondsA, secondsB / manualRate);
	const length = Math.min(overlap < 0.16 ? 0 : overlap, maxOverlap);
	const rate = length ? manualRate : 1;
	const maxCueOut = Math.min(MAX_MIX_CUE, Math.max(0, secondsA - length));
	const maxCueIn = Math.min(MAX_MIX_CUE, Math.max(0, secondsB - length * rate));
	const out = Math.min(cueOut, maxCueOut);
	const incoming = Math.min(cueIn, maxCueIn);
	const detectedRate = profileA && profileB ? bpmMatchRate(profileA.tail.bpm, profileB.head.bpm) : 1;

	const suggested = aiPlan && aiPlan.cue_out === out && aiPlan.cue_in === incoming && aiPlan.seconds === length &&
		aiPlan.style === style && bpmMatch === aiPlan.bpm_match && manualRate === (bpmMatch ? detectedRate : 1) && !Object.keys(tweaks).length;
	function changePair() {
		scan.current++;
		setProgress('');
		setMatches([]);
		setSearching(false);
		audition.stop("");
		setVersions(undefined);
		edited.current = false;
		setStyle("clean");
		setCueOut(0);
		setCueIn(0);
		setOverlap(4);
		setManualRate(1);
		setBpmMatch(false);
		setTweaks({});
	}

	const weights = model.weights;
	const evaluation = useMemo(() => {
		if (!profileA || !profileB || !length) return null;
		const inputs = buildCandidateInputs(profileA.tail, profileB.head, out, incoming, length);
		const scores = forwardProbs(weights, inputs.seq, inputs.glob);
		const gain = suggested && aiPlan ? aiPlan.gain_b : candidateGain(profileA.tail, profileB.head, out, incoming, length);
		return { ...inputs, scores, gain };
	}, [profileA, profileB, out, incoming, length, weights, suggested, aiPlan]);

	const applySuggestion = useCallback(() => {
		if (!aiPlan) return;
		edited.current = false;
		setStyle(aiPlan.style);
		setCueOut(aiPlan.cue_out);
		setCueIn(aiPlan.cue_in);
		setOverlap(aiPlan.seconds);
		setBpmMatch(aiPlan.bpm_match);
		setManualRate(aiPlan.bpm_match ? detectedRate : 1);
		setTweaks({});
	}, [aiPlan, detectedRate]);
	useEffect(() => {
		if (!edited.current && !audition.playing) applySuggestion();
	}, [applySuggestion, audition.playing]);

	function compare() {
		if (!trackA || !trackB || !profileA || !profileB || !aiPlan) return;
		setVersions(comparisonVersions([trackA, trackB], [profileA, profileB], aiPlan));
	}

	async function saveRecipe(rating: 0 | 1) {
		if (!trackA || !trackB || !profileA || !profileB || !evaluation || saving) return;
		setSaving(true);
		try {
			const pair = suggested && aiPlan?.reason === 'tail' ? undefined : await pairFingerprint(profileA, profileB);
			const promoted = await recordMixVote({
				style, seq: evaluation.seq, glob: evaluation.glob, rating, bpm_match: bpmMatch,
				group: recordingGroup(trackA, trackB), source: "studio",
				recipe: { cueOut: out, cueIn: incoming, seconds: length, gainB: evaluation.gain, rate, tweaks },
			}, pair);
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
			preserveAttack: Boolean(suggested && aiPlan?.reason === 'tail'),
			gainB: evaluation?.gain ?? 1, beatMs: profileA ? 60_000 / profileA.tail.bpm : 500, rate, returnToTempo: bpmMatch });
	}

	return (
		<div className="mix-studio">
			<PageHeading title="Transition Studio" description="Alinhe duas faixas, ouça a transição e ajuste a passagem de um deck para o outro.">
				<button type="button" className="pill" onClick={onImportLocal}><UploadSimple /> Importar áudio</button>
			</PageHeading>
			{!versions && <section className="settings-card studio-advice" aria-label="Recomendação do Automix">
				<div className="mix-stage-head">
					<div><h2><Sparkle /> Recomendação do Automix</h2>
					<p aria-live="polite">{aiPlan ? <><strong>{REASONS[aiPlan.reason]}</strong>{aiPlan.seconds > 0 && ` · ${aiPlan.seconds.toFixed(2)} s`}</> : !trackA || !trackB ? 'Escolha duas faixas para calcular a passagem.' : analysisA.loading || analysisB.loading ? 'Analisando as duas gravações…' : 'Faltou áudio integral para analisar o par. Na fila, o Automix espera o fim da faixa.'}</p></div>
					{aiPlan && <button type="button" className="pill" disabled={Boolean(suggested) || audition.playing} onClick={applySuggestion}>{suggested ? 'Aplicada no Studio' : 'Aplicar recomendação'}</button>}
				</div>
				{aiPlan && <p className="settings-note">{!aiPlan.seconds && 'Não foi encontrada uma janela de mistura segura. '}Saída a {aiPlan.cue_out.toFixed(2)} s do fim · Entrada em {aiPlan.cue_in.toFixed(2)} s · {aiPlan.bpm_match ? 'Tempo sincronizado' : 'Velocidade original'}</p>}
				{mode !== 'automix' && <div className="connection-actions">{mode === 'video' ? 'O vídeo oficial não permite misturar os decks.' : <><span>Fila em {mode === 'gapless' ? 'Sem intervalo' : 'Crossfade'}</span><button type="button" className="chip" onClick={onEnable}>Ativar Automix na fila</button></>}</div>}
				{lastHandoff && <p className="settings-note">Última passagem na fila: {lastHandoff}</p>}
				<div className="connection-actions">
					<button type="button" className="chip" disabled={!profileA || audition.playing} onClick={() => { if (searching) { scan.current++; setSearching(false); setProgress('Busca interrompida.'); } else void recommend(); }}>{searching ? 'Parar busca' : 'Sugerir próxima faixa'}</button>
					<output className="settings-note">{progress || 'Compara até 5 faixas da fila, biblioteca e catálogo.'}</output>
				</div>
				{matches.map(({track,plan}) => <button className="studio-match" type="button" key={track.id} disabled={audition.playing} onClick={() => { changePair(); setPickedB(track); }}><strong>{track.title}</strong><span>{REASONS[plan.reason]} · {plan.seconds.toFixed(2)} s · Usar no B</span></button>)}
				<ModelReport stats={stats} learning={learning} preferences={taste.length}/>
			</section>}
			<div className="mix-decks">
				<MixDeck slot="a" track={trackA} analysis={analysisA} candidates={candidates} onSelect={(entry) => { if (entry !== trackA) { changePair(); setPickedA(entry); } }} />
				<MixDeck slot="b" track={trackB} analysis={analysisB} candidates={candidates} onSelect={(entry) => { if (entry !== trackB) { changePair(); setPickedB(entry); } }} />
			</div>
			{versions ? <MixComparison versions={versions} audition={audition} onAudition={onAudition} onClose={() => { audition.stop(""); setVersions(undefined); }} /> : <>
			<section className="settings-card mix-stage" aria-labelledby="mix-timeline-heading" onChangeCapture={() => { edited.current = true; }}>
				<div className="mix-stage-head">
					<div><h2 id="mix-timeline-heading">Linha do tempo</h2><p className="settings-note">{aiPlan ? `${suggested ? "Automix" : "Sugestão"}: ${REASONS[aiPlan.reason]}` : "Arraste os marcadores para ajustar a passagem."}</p></div>
					<div className="connection-actions">
						{aiPlan && <button type="button" className="pill" disabled={audition.playing} onClick={compare}>Teste cego</button>}
						<button type="button" className="pill accent" disabled={!trackA || !trackB} onClick={() => audition.playing ? audition.stop() : startAudition()}>
							{audition.playing ? <><Stop weight="fill" /> Parar prévia</> : <><Play weight="fill" /> Testar transição</>}
						</button>
					</div>
				</div>
				<MixTimeline waveA={profileA?.tailWave} waveB={profileB?.headWave} secondsA={secondsA} secondsB={secondsB}
					cueOut={out} cueIn={incoming} overlap={length} rate={rate} playhead={audition.playhead} disabled={audition.playing || !trackA || !trackB}
					onCueOut={(value) => { edited.current = true; setCueOut(Math.max(0, Math.min(maxCueOut, value))); }} onCueIn={(value) => { edited.current = true; setCueIn(Math.max(0, Math.min(maxCueIn, value))); }} />
				<div className="mix-monitor">
					<output aria-live="polite">{audition.status || (trackA && trackB ? "0 s marca a entrada do deck B." : "Selecione duas faixas para ouvir a prévia.")}</output>
					<fieldset className="segments mix-monitor-modes" disabled={!length}>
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
						{ name: "Sobreposição", value: length, min: 0, max: maxOverlap, step: 0.01, unit: `${length.toFixed(2)} s`, change: (value: number) => setOverlap(value > 0 && value < 0.16 ? (length ? 0 : 0.16) : value) },
						{ name: "Velocidade do deck B", value: rate, min: 0.92, max: 1.08, step: 0.001, unit: `${(rate * 100).toFixed(1)}%`, change: setManualRate, disabled: !length },
					].map(({ name, value, min, max, step, unit, change, disabled }) => <label className="mix-slider" key={name}>
						<span>{name} <b>{unit}</b></span>
						<input type="range" min={min} max={max} step={step} value={value} disabled={disabled || max <= min} aria-valuetext={unit} onChange={(event) => change(Number(event.target.value))} />
					</label>)}
				</fieldset>
				<label className="setting">
					<span>Sincronizar BPM <small>Preserva o tom e volta à velocidade original depois da entrada.</small></span>
					<input type="checkbox" className="switch" disabled={audition.playing || !length} checked={!!length && bpmMatch} onChange={(event) => { setBpmMatch(event.target.checked); setManualRate(event.target.checked ? detectedRate : 1); }} />
				</label>
			</section>
			<section className="settings-card mix-stage" aria-labelledby="mix-fx-heading" onChangeCapture={() => { edited.current = true; }}>
				<div className="mix-stage-head"><h2 id="mix-fx-heading">Efeitos de transição</h2><button type="button" className="text-link" disabled={!Object.keys(tweaks).length} onClick={() => { if (audition.playing) audition.stop(); setTweaks({}); }}>Restaurar preset</button></div>
				{!length && <p className="settings-note">Aumente a sobreposição para usar efeitos e avaliar a mistura.</p>}
				<fieldset className="mix-styles" disabled={audition.playing || !length}>
					<legend>Predefinições</legend>
					<div className="mix-style-grid">
						{MIX_STYLES.map((preset, index) => <button key={preset} type="button" className="mix-style-btn" aria-pressed={style === preset}
							onClick={() => { edited.current = true; setStyle(preset); setTweaks({}); }}>
							<span className="mix-style-name">{MIX_STYLE_LABELS[preset]}</span>
							{evaluation && <small>{Math.round(evaluation.scores[index] * 100)}%</small>}
						</button>)}
					</div>
				</fieldset>
				<fieldset className="mix-sliders" disabled={!length}>
					<legend className="sr-only">Ajustes dos efeitos</legend>
					{FX_CONTROLS.map(({ key, name, min, max, step, initial, display }) => <label className="mix-slider" key={key}>
						<span>{name} <b>{tweaks[key] === undefined ? "Preset" : display(tweaks[key])}</b></span>
						<input type="range" min={min} max={max} step={step} value={tweaks[key] ?? initial} onChange={(event) => setTweaks((previous) => ({ ...previous, [key]: Number(event.target.value) }))} />
					</label>)}
				</fieldset>
				<fieldset className="mix-live-settings" disabled={!length}>
					<legend className="sr-only">Graves e eco</legend>
					<label className="setting"><span>Troca de graves</span><input type="checkbox" className="switch" checked={tweaks.bassSwap ?? style === "bass_swap"} onChange={(event) => setTweaks({ ...tweaks, bassSwap: event.target.checked })} /></label>
					<label className="setting"><span>Divisão do eco</span><select className="select-field" value={tweaks.echoBeats ?? 1} onChange={(event) => setTweaks({ ...tweaks, echoBeats: Number(event.target.value) })}><option value={0.25}>¼ de batida</option><option value={0.5}>½ batida</option><option value={0.75}>¾ de batida</option><option value={1}>1 batida</option></select></label>
				</fieldset>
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
			</>}
		</div>
	);
}
