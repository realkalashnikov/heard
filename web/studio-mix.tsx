import {
	DownloadSimple,
	Faders,
	Play,
	Sparkle,
	SpinnerGap,
	Stop,
	ThumbsDown,
	ThumbsUp,
	UploadSimple,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, type Entry } from "../packages/core/src/catalog";
import {
	activeModel,
	analyzeEntry,
	automixStats,
	buildCandidateInputs,
	exportVotesDataset,
	forwardProbs,
	MIX_STYLE_LABELS,
	MIX_STYLES,
	type MixPlan,
	type MixStyle,
	pairGroupHash,
	planMix,
	recordMixVote,
	type TrackProfile,
} from "./automix";
import { Art, backend } from "./music";
import { type PreparedDeck, prepare } from "./transition";

type TransitionStudioProps = {
	candidates: Entry[];
	defaultA?: Entry;
	defaultB?: Entry;
	onImportLocal: () => void;
	onModelUpdated: () => void;
	onNotice: (message: string) => void;
};

const SLICE_SEC = 16;

function bpmMatchRate(bpmA: number, bpmB: number) {
	if (!bpmA || !bpmB) return 1;
	const options = [bpmA / bpmB, (2 * bpmA) / bpmB, bpmA / (2 * bpmB)];
	let best = options[0];
	for (const r of options) {
		if (Math.abs(r - 1) < Math.abs(best - 1)) best = r;
	}
	return Math.max(0.92, Math.min(1.08, best));
}

function waitReady(audio: HTMLAudioElement, timeoutMs = 9000): Promise<void> {
	if (audio.readyState >= 2) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => {
			cleanup();
			reject(new Error("Tempo esgotado ao carregar áudio."));
		}, timeoutMs);
		const onReady = () => {
			cleanup();
			resolve();
		};
		const onErr = () => {
			cleanup();
			reject(new Error("Não foi possível carregar o áudio da faixa."));
		};
		const cleanup = () => {
			window.clearTimeout(timer);
			audio.removeEventListener("canplay", onReady);
			audio.removeEventListener("loadeddata", onReady);
			audio.removeEventListener("error", onErr);
		};
		audio.addEventListener("canplay", onReady);
		audio.addEventListener("loadeddata", onReady);
		audio.addEventListener("error", onErr);
	});
}

export function TransitionStudio({
	candidates,
	defaultA,
	defaultB,
	onImportLocal,
	onModelUpdated,
	onNotice,
}: TransitionStudioProps) {
	const [trackA, setTrackA] = useState<Entry | undefined>(
		() => defaultA ?? candidates[0],
	);
	const [trackB, setTrackB] = useState<Entry | undefined>(
		() =>
			defaultB ??
			candidates.find((c) => c.id !== (defaultA ?? candidates[0])?.id) ??
			candidates[1],
	);
	const [profileA, setProfileA] = useState<TrackProfile | null>(null);
	const [profileB, setProfileB] = useState<TrackProfile | null>(null);
	const [analyzingA, setAnalyzingA] = useState(false);
	const [analyzingB, setAnalyzingB] = useState(false);
	const [errorA, setErrorA] = useState(false);
	const [errorB, setErrorB] = useState(false);
	const [canvasSize, setCanvasSize] = useState(0);
	const [aiPlan, setAiPlan] = useState<MixPlan | null>(null);

	const [style, setStyle] = useState<MixStyle>("bass_swap");
	const [cueOut, setCueOut] = useState(2);
	const [cueIn, setCueIn] = useState(1.5);
	const [overlap, setOverlap] = useState(6);
	const [bpmMatch, setBpmMatch] = useState(true);
	const [manualRate, setManualRate] = useState(1);

	const [searchDeck, setSearchDeck] = useState<"a" | "b" | null>(null);
	const [searchText, setSearchText] = useState("");
	const [searchHits, setSearchHits] = useState<Entry[]>([]);
	const [searching, setSearching] = useState(false);

	const [auditioning, setAuditioning] = useState(false);
	const [auditionStatus, setAuditionStatus] = useState("");
	const [playhead, setPlayhead] = useState<number | null>(null);
	const [stats, setStats] = useState(() => automixStats());

	const canvasRef = useRef<HTMLCanvasElement>(null);
	const dragLaneRef = useRef<"a" | "b" | null>(null);
	const auditionRef = useRef<{
		deckA: PreparedDeck;
		deckB: PreparedDeck;
		raf: number;
		stopped: boolean;
	} | null>(null);

	// Keep default selections hydrated if queue/library populates later
	useEffect(() => {
		if (!trackA && candidates[0]) setTrackA(candidates[0]);
		if (!trackB && candidates.length > 1) {
			setTrackB(candidates.find((c) => c.id !== trackA?.id) ?? candidates[1]);
		}
	}, [candidates, trackA, trackB]);

	// Analyze Deck A
	useEffect(() => {
		let active = true;
		setProfileA(null);
		setErrorA(false);
		if (!trackA) return;
		setAnalyzingA(true);
		void analyzeEntry(trackA)
			.then((prof) => {
				if (!active) return;
				setProfileA(prof);
				setErrorA(!prof);
			})
			.catch(() => {
				if (!active) return;
				setProfileA(null);
				setErrorA(true);
			})
			.finally(() => {
				if (active) setAnalyzingA(false);
			});
		return () => {
			active = false;
		};
	}, [trackA]);

	// Analyze Deck B
	useEffect(() => {
		let active = true;
		setProfileB(null);
		setErrorB(false);
		if (!trackB) return;
		setAnalyzingB(true);
		void analyzeEntry(trackB)
			.then((prof) => {
				if (!active) return;
				setProfileB(prof);
				setErrorB(!prof);
			})
			.catch(() => {
				if (!active) return;
				setProfileB(null);
				setErrorB(true);
			})
			.finally(() => {
				if (active) setAnalyzingB(false);
			});
		return () => {
			active = false;
		};
	}, [trackB]);

	// Run AI suggestion when both tracks are selected and analyzed
	useEffect(() => {
		let active = true;
		setAiPlan(null);
		if (!trackA || !trackB || !profileA || !profileB) return;
		void planMix(trackA, trackB)
			.then((plan) => {
				if (!active || !plan) return;
				setAiPlan(plan);
				setStyle(plan.style);
				setCueOut(plan.cue_out);
				setCueIn(plan.cue_in);
				setOverlap(plan.seconds);
				setBpmMatch(plan.bpm_match);
				setManualRate(
					plan.bpm_match ? bpmMatchRate(plan.bpm_a, plan.bpm_b) : 1,
				);
			})
			.catch(() => {});
		return () => {
			active = false;
		};
	}, [trackA, trackB, profileA, profileB]);

	// Live neural evaluation for current slider positions (< 0.2 ms)
	const liveEval = useMemo(() => {
		if (!profileA || !profileB) return null;
		const { seq, glob } = buildCandidateInputs(
			profileA.tail,
			profileB.head,
			cueOut,
			cueIn,
			overlap,
		);
		const probs = forwardProbs(activeModel().weights, seq, glob);
		return {
			seq,
			glob,
			styleScores: probs.slice(0, 7),
			quality: probs[7],
			bpmProb: probs[8],
			harmCompat: Math.max(glob[5], 0.92 * glob[6]),
			bassClash: glob[7],
			bpmGap: glob[2],
		};
	}, [profileA, profileB, cueOut, cueIn, overlap]);

	// Inline search for picking any YouTube Music track into Deck A / B
	useEffect(() => {
		const q = searchText.trim();
		if (!searchDeck || q.length < 2) {
			setSearchHits([]);
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(() => {
			setSearching(true);
			void fetch(
				`${backend}/api/music?q=${encodeURIComponent(q)}&kind=song`,
				{ signal: controller.signal },
			)
				.then((r) => (r.ok ? r.json() : { entries: [] }))
				.then((data: { entries?: Entry[] }) => {
					setSearchHits((data.entries ?? []).slice(0, 6));
				})
				.catch(() => {})
				.finally(() => setSearching(false));
		}, 320);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [searchText, searchDeck]);

	const stopAudition = useCallback(() => {
		const cur = auditionRef.current;
		if (cur) {
			cur.stopped = true;
			cancelAnimationFrame(cur.raf);
			cur.deckA.close();
			cur.deckB.close();
			auditionRef.current = null;
		}
		setAuditioning(false);
		setPlayhead(null);
	}, []);

	useEffect(() => () => stopAudition(), [stopAudition]);

	async function startAudition() {
		if (!trackA || !trackB) return;
		stopAudition();
		setAuditioning(true);
		setAuditionStatus("Preparando decks de áudio…");

		const deckA = prepare(trackA);
		const deckB = prepare(trackB);
		const session = { deckA, deckB, raf: 0, stopped: false };
		auditionRef.current = session;

		try {
			await Promise.all([waitReady(deckA.audio), waitReady(deckB.audio)]);
			if (session.stopped) return;

			const durA =
				Number.isFinite(deckA.audio.duration) && deckA.audio.duration > 0
					? deckA.audio.duration
					: (profileA?.duration ?? trackA.seconds ?? 60);
			const durB =
				Number.isFinite(deckB.audio.duration) && deckB.audio.duration > 0
					? deckB.audio.duration
					: (profileB?.duration ?? trackB.seconds ?? 60);

			const safeOverlap = Math.min(overlap, Math.max(1.5, durA * 0.45));
			const safeCueOut = Math.min(cueOut, Math.max(0, durA - safeOverlap - 2));
			const safeCueIn = Math.min(cueIn, Math.max(0, durB - safeOverlap - 2));

			const leadIn = 2.2;
			const mixStartA = Math.max(0, durA - safeCueOut - safeOverlap);
			const startA = Math.max(0, mixStartA - leadIn);
			const mixEndA = mixStartA + safeOverlap;
			const beatMs = profileA
				? Math.max(320, Math.min(950, 60_000 / profileA.tail.bpm))
				: 500;

			deckA.audio.currentTime = startA;
			deckB.audio.currentTime = safeCueIn;
			deckA.setGain(0.85);
			deckB.setGain(0);

			let startedB = false;
			setAuditionStatus("Tocando trecho de saída (Deck A)…");
			await deckA.audio.play();

			const tick = () => {
				if (session.stopped) return;
				const tA = deckA.audio.currentTime;
				const sliceOriginA = Math.max(0, durA - SLICE_SEC);
				setPlayhead(Math.max(0, Math.min(SLICE_SEC, tA - sliceOriginA)));

				if (!startedB && tA >= mixStartA) {
					startedB = true;
					setAuditionStatus(
						`Misturando (${MIX_STYLE_LABELS[style]} · ${safeOverlap.toFixed(1)}s)…`,
					);
					deckA.applyMixEffect("outgoing", style, safeOverlap, beatMs, 0.85);
					deckB.applyMixEffect("incoming", style, safeOverlap, beatMs, 0.85);
					if (bpmMatch && style !== "vinyl_brake") {
						deckB.rampRate(manualRate, 1, safeOverlap + 1.4, true);
					} else if (Math.abs(manualRate - 1) > 0.005) {
						deckB.rampRate(manualRate, manualRate, 0.1, true);
					}
					void deckB.audio.play().catch(() => {});
				}

				if (startedB) {
					const frac = Math.max(
						0,
						Math.min(1, (tA - mixStartA) / Math.max(0.2, safeOverlap)),
					);
					const vol = 0.85;
					deckA.setGain(vol * Math.cos((frac * Math.PI) / 2));
					deckB.setGain(vol * Math.sin((frac * Math.PI) / 2));

					if (tA >= mixEndA + 2.4 || deckB.audio.currentTime >= safeCueIn + safeOverlap + 2.4) {
						setAuditionStatus("Prévia concluída.");
						stopAudition();
						return;
					}
					if (frac >= 1 && !deckA.audio.paused) {
						deckA.audio.pause();
						deckB.clearMixEffect();
						deckB.setGain(vol);
						setAuditionStatus("Deck B assumiu.");
					}
				}

				session.raf = requestAnimationFrame(tick);
			};

			session.raf = requestAnimationFrame(tick);
		} catch (err) {
			if (!session.stopped) {
				setAuditionStatus(
					err instanceof Error ? err.message : "Erro ao reproduzir prévia.",
				);
				stopAudition();
			}
		}
	}

	// Redraw waveform cleanly whenever container resizes
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver((entries) => {
			const w = Math.round(entries[0]?.contentRect.width ?? 0);
			if (w > 0) setCanvasSize(w);
		});
		ro.observe(canvas);
		return () => ro.disconnect();
	}, []);

	// Render Dual Waveform Canvas
	// biome-ignore lint/correctness/useExhaustiveDependencies: canvasSize triggers crisp redraw on resize
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const rect = canvas.getBoundingClientRect();
		const width = Math.max(280, Math.round(rect.width));
		const height = 204;
		canvas.width = width * dpr;
		canvas.height = height * dpr;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.scale(dpr, dpr);

		const readColor = (cssExpr: string, fallback: string) => {
			const probe = document.createElement("span");
			probe.style.color = cssExpr;
			probe.style.display = "none";
			canvas.parentElement?.appendChild(probe);
			const resolved = getComputedStyle(probe).color || fallback;
			probe.remove();
			return resolved;
		};

		const accent = readColor("var(--accent)", "#f06292");
		const ink = readColor("var(--ink)", "#f5f5f7");
		const soft = readColor("var(--soft)", "rgba(255,255,255,0.62)");

		ctx.clearRect(0, 0, width, height);

		const padX = 12;
		const innerW = width - padX * 2;
		const laneH = 70;
		const topY = 26;
		const botY = 118;

		// Subtle center divider between decks
		ctx.save();
		ctx.globalAlpha = 0.12;
		ctx.fillStyle = ink;
		ctx.fillRect(padX, 102, innerW, 1);
		ctx.restore();

		// Overlap region on Deck A (top)
		const aEndX = padX + ((SLICE_SEC - cueOut) / SLICE_SEC) * innerW;
		const aStartX = Math.max(
			padX,
			padX + ((SLICE_SEC - cueOut - overlap) / SLICE_SEC) * innerW,
		);
		ctx.save();
		ctx.globalAlpha = 0.16;
		ctx.fillStyle = accent;
		ctx.beginPath();
		ctx.roundRect(aStartX, topY - 4, Math.max(4, aEndX - aStartX), laneH + 8, 8);
		ctx.fill();

		// Overlap region on Deck B (bottom)
		const bStartX = padX + (cueIn / SLICE_SEC) * innerW;
		const bEndX = Math.min(
			padX + innerW,
			padX + ((cueIn + overlap) / SLICE_SEC) * innerW,
		);
		ctx.beginPath();
		ctx.roundRect(bStartX, botY - 4, Math.max(4, bEndX - bStartX), laneH + 8, 8);
		ctx.fill();
		ctx.restore();

		const drawWave = (
			wave: number[] | undefined,
			y: number,
			hiStart: number,
			hiEnd: number,
			label: string,
		) => {
			ctx.fillStyle = soft;
			ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Inter Variable", sans-serif';
			ctx.fillText(label, padX, y - 8);

			const bars = wave?.length ? wave : Array.from({ length: 96 }, (_, idx) => 0.12 + 0.08 * Math.sin(idx * 0.45));
			const step = innerW / bars.length;
			const barW = Math.max(2, step - 1.5);
			const mid = y + laneH / 2;
			for (let i = 0; i < bars.length; i++) {
				const x = padX + i * step;
				const amp = Math.max(2.5, bars[i] * (laneH * 0.44));
				const inside = x >= hiStart && x <= hiEnd;
				ctx.save();
				ctx.fillStyle = inside ? accent : ink;
				ctx.globalAlpha = inside ? 0.92 : wave?.length ? 0.34 : 0.18;
				ctx.beginPath();
				ctx.roundRect(x, mid - amp, barW, amp * 2, 2);
				ctx.fill();
				ctx.restore();
			}
		};

		drawWave(
			profileA?.tailWave,
			topY,
			aStartX,
			aEndX,
			`Deck A · últimos ${SLICE_SEC}s (Cue saída −${cueOut.toFixed(1)}s)`,
		);
		drawWave(
			profileB?.headWave,
			botY,
			bStartX,
			bEndX,
			`Deck B · primeiros ${SLICE_SEC}s (Cue entrada +${cueIn.toFixed(1)}s)`,
		);

		// Cue marker lines
		ctx.strokeStyle = accent;
		ctx.lineWidth = 2;
		ctx.beginPath();
		ctx.moveTo(aEndX, topY - 4);
		ctx.lineTo(aEndX, topY + laneH + 4);
		ctx.moveTo(bStartX, botY - 4);
		ctx.lineTo(bStartX, botY + laneH + 4);
		ctx.stroke();

		// Playhead
		if (playhead !== null) {
			const px = padX + (playhead / SLICE_SEC) * innerW;
			ctx.strokeStyle = ink;
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo(px, 8);
			ctx.lineTo(px, height - 8);
			ctx.stroke();
		}
	}, [profileA, profileB, cueOut, cueIn, overlap, playhead, canvasSize]);

	function updateCueFromPointer(clientX: number, lane: "a" | "b") {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const rect = canvas.getBoundingClientRect();
		const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		const sec = frac * SLICE_SEC;
		if (lane === "a") {
			const nextCueOut = Math.round(Math.max(0, Math.min(6, SLICE_SEC - sec)) * 2) / 2;
			setCueOut(nextCueOut);
		} else {
			const nextCueIn = Math.round(Math.max(0, Math.min(6, sec)) * 2) / 2;
			setCueIn(nextCueIn);
		}
	}

	async function saveRecipe(rating: 0 | 1) {
		if (!trackA || !trackB || !liveEval) return;
		try {
			const promoted = await recordMixVote({
				style,
				seq: liveEval.seq,
				glob: liveEval.glob,
				rating,
				bpm_match: bpmMatch,
				group: pairGroupHash(trackA.id, trackB.id),
				source: "studio",
			});
			setStats(automixStats());
			onModelUpdated();
			onNotice(
				promoted
					? "Receita salva e cabeça da IA atualizada com validação local!"
					: rating === 1
						? "Receita salva no dataset local do Transition Studio."
						: "Feedback negativo salvo para refinar a IA.",
			);
		} catch {
			onNotice("Não foi possível salvar a receita agora.");
		}
	}

	function applyAiSuggestion() {
		if (!aiPlan) return;
		setStyle(aiPlan.style);
		setCueOut(aiPlan.cue_out);
		setCueIn(aiPlan.cue_in);
		setOverlap(aiPlan.seconds);
		setBpmMatch(aiPlan.bpm_match);
		setManualRate(
			aiPlan.bpm_match ? bpmMatchRate(aiPlan.bpm_a, aiPlan.bpm_b) : 1,
		);
		onNotice(`Sugestão da IA aplicada: ${MIX_STYLE_LABELS[aiPlan.style]}.`);
	}

	function selectDeckTrack(deck: "a" | "b", entry: Entry) {
		stopAudition();
		if (deck === "a") setTrackA(entry);
		else setTrackB(entry);
		setSearchDeck(null);
		setSearchText("");
		setSearchHits([]);
	}

	const detectedRate =
		profileA && profileB
			? bpmMatchRate(profileA.tail.bpm, profileB.head.bpm)
			: 1;

	return (
		<div className="mix-studio">
			<div className="page-head">
				<div>
					<span className="kicker">
						<Faders size={14} weight="bold" /> AUTOMIX
					</span>
					<h1>Transition Studio</h1>
					<p className="queue-recs-sub">
						Teste efeitos, cues e BPM e salve votos para treinar o modelo.
					</p>
				</div>
				<div className="connection-actions">
					<button
						type="button"
						className="pill quiet"
						onClick={onImportLocal}
					>
						<UploadSimple size={16} /> Importar áudio
					</button>
					<button
						type="button"
						className="pill"
						disabled={stats.votes === 0}
						onClick={() => {
							if (exportVotesDataset()) {
								onNotice("Dataset exportado.");
							}
						}}
					>
						<DownloadSimple size={16} /> Exportar dataset ({stats.votes})
					</button>
				</div>
			</div>

			<div className="mix-decks">
				{(["a", "b"] as const).map((slot) => {
					const entry = slot === "a" ? trackA : trackB;
					const prof = slot === "a" ? profileA : profileB;
					const busy = slot === "a" ? analyzingA : analyzingB;
					const failed = slot === "a" ? errorA : errorB;
					const bpm = prof
						? Math.round(slot === "a" ? prof.tail.bpm : prof.head.bpm)
						: null;
					const beatConf = prof
						? Math.round(
								(slot === "a" ? prof.tail.beat_conf : prof.head.beat_conf) *
									100,
							)
						: null;

					return (
						<section className="settings-card mix-deck-card" key={slot}>
							<div className="mix-deck-head">
								<span className="kicker">
									{slot === "a" ? "DECK A · SAÍDA" : "DECK B · ENTRADA"}
								</span>
								<button
									type="button"
									className="text-link"
									onClick={() =>
										setSearchDeck(searchDeck === slot ? null : slot)
									}
								>
									{searchDeck === slot ? "Fechar busca" : "Buscar faixa"}
								</button>
							</div>

							<div className="mix-deck-track">
								<Art entry={entry} />
								<div className="names">
									<b>{entry?.title ?? "Selecione uma faixa"}</b>
									<small>
										{entry
											? `${entry.artist}${entry.seconds ? ` · ${clock(entry.seconds)}` : ""}`
											: "Use a fila, biblioteca ou busca rápida"}
									</small>
									<div className="mix-badges">
										{busy && (
											<span className="mix-badge">
												<SpinnerGap size={12} className="spin" /> Analisando…
											</span>
										)}
										{!busy && bpm !== null && (
											<>
												<span className="mix-badge">{bpm} BPM</span>
												<span className="mix-badge">
													Pulso {beatConf}%
												</span>
											</>
										)}
										{!busy && failed && entry && (
											<span className="mix-badge mix-badge-warn">
												Áudio sem análise automática · ajuste manual disponível
											</span>
										)}
									</div>
								</div>
							</div>

							{candidates.length > 0 && (
								<label className="mix-picker">
									<span>Trocar faixa da fila / biblioteca</span>
									<select
										className="select-field"
										value={entry?.id ?? ""}
										onChange={(e) => {
											const picked = candidates.find(
												(c) => c.id === e.target.value,
											);
											if (picked) selectDeckTrack(slot, picked);
										}}
									>
										<option value="">Escolher faixa…</option>
										{candidates.map((c) => (
											<option key={`${slot}-${c.id}`} value={c.id}>
												{c.title} — {c.artist}
											</option>
										))}
									</select>
								</label>
							)}

							{searchDeck === slot && (
								<div className="mix-search-box">
									<input
										type="search"
										className="mix-search-input"
										placeholder="Digite música ou artista…"
										value={searchText}
										onChange={(e) => setSearchText(e.target.value)}
									/>
									{searching && <small>Buscando…</small>}
									{searchHits.length > 0 && (
										<ul className="mix-search-results">
											{searchHits.map((hit) => (
												<li key={hit.id}>
													<button
														type="button"
														onClick={() => selectDeckTrack(slot, hit)}
													>
														<Art entry={hit} />
														<span className="names">
															<b>{hit.title}</b>
															<small>{hit.artist}</small>
														</span>
													</button>
												</li>
											))}
										</ul>
									)}
								</div>
							)}
						</section>
					);
				})}
			</div>

			<section className="settings-card mix-stage">
				<div className="mix-stage-head">
					<div>
						<h3>Linha do tempo e formas de onda</h3>
						<p className="settings-note">
							Arraste na faixa superior para mover o Cue de saída e na inferior
							para o Cue de entrada.
						</p>
					</div>
					<div className="connection-actions">
						{aiPlan && (
							<button
								type="button"
								className="pill quiet"
								onClick={applyAiSuggestion}
							>
								<Sparkle size={16} /> Sugestão IA:{" "}
								{MIX_STYLE_LABELS[aiPlan.style]} ({Math.round(aiPlan.confidence * 100)}%)
							</button>
						)}
						<button
							type="button"
							className="pill accent"
							disabled={!trackA || !trackB}
							onClick={() => {
								if (auditioning) stopAudition();
								else void startAudition();
							}}
						>
							{auditioning ? (
								<>
									<Stop size={16} weight="fill" /> Parar prévia
								</>
							) : (
								<>
									<Play size={16} weight="fill" /> Testar transição
								</>
							)}
						</button>
					</div>
				</div>

				<canvas
					ref={canvasRef}
					className="mix-canvas"
					onPointerDown={(e) => {
						const rect = e.currentTarget.getBoundingClientRect();
						const lane = e.clientY - rect.top < rect.height / 2 ? "a" : "b";
						dragLaneRef.current = lane;
						e.currentTarget.setPointerCapture(e.pointerId);
						updateCueFromPointer(e.clientX, lane);
					}}
					onPointerMove={(e) => {
						if (!dragLaneRef.current) return;
						updateCueFromPointer(e.clientX, dragLaneRef.current);
					}}
					onPointerUp={() => {
						dragLaneRef.current = null;
					}}
				/>

				{auditionStatus && (
					<output className="fm-sync-status">{auditionStatus}</output>
				)}

				<div className="mix-sliders">
					<label className="mix-slider">
						<span>
							Cue saída (antes do fim) <b>-{cueOut.toFixed(1)} s</b>
						</span>
						<input
							type="range"
							min={0}
							max={6}
							step={0.5}
							value={cueOut}
							onChange={(e) => setCueOut(Number(e.target.value))}
						/>
					</label>
					<label className="mix-slider">
						<span>
							Cue entrada (início B) <b>+{cueIn.toFixed(1)} s</b>
						</span>
						<input
							type="range"
							min={0}
							max={6}
							step={0.5}
							value={cueIn}
							onChange={(e) => setCueIn(Number(e.target.value))}
						/>
					</label>
					<label className="mix-slider">
						<span>
							Sobreposição <b>{overlap.toFixed(1)} s</b>
						</span>
						<input
							type="range"
							min={2}
							max={12}
							step={0.5}
							value={overlap}
							onChange={(e) => setOverlap(Number(e.target.value))}
						/>
					</label>
					<label className="mix-slider">
						<span>
							Taxa BPM Deck B <b>{Math.round(manualRate * 100)}%</b>
						</span>
						<input
							type="range"
							min={0.92}
							max={1.08}
							step={0.01}
							value={manualRate}
							onChange={(e) => setManualRate(Number(e.target.value))}
						/>
					</label>
				</div>

				<label className="setting">
					<span>
						Sincronizar BPM com preservação de tom (preservesPitch)
						<small>
							Taxa automática sugerida: {Math.round(detectedRate * 100)}% (glides
							suave até 100% após a entrada).
						</small>
					</span>
					<input
						type="checkbox"
						className="switch"
						checked={bpmMatch}
						onChange={(e) => {
							const on = e.target.checked;
							setBpmMatch(on);
							setManualRate(on ? detectedRate : 1);
						}}
					/>
				</label>

				<fieldset className="mix-styles" aria-label="Estilo de transição">
					<legend>Estilo de transição e avaliação neural automix-v3</legend>
					<div className="mix-style-grid">
						{MIX_STYLES.map((s, idx) => {
							const score = liveEval ? liveEval.styleScores[idx] : null;
							return (
								<button
									key={s}
									type="button"
									className={`mix-style-btn ${style === s ? "is-selected" : ""}`}
									aria-pressed={style === s}
									onClick={() => setStyle(s)}
								>
									<span className="mix-style-name">{MIX_STYLE_LABELS[s]}</span>
									{score !== null && (
										<span className="mix-style-meter">
											<span style={{ width: `${Math.round(score * 100)}%` }} />
										</span>
									)}
									<small>
										{score !== null ? `${Math.round(score * 100)}%` : "—"}
									</small>
								</button>
							);
						})}
					</div>
				</fieldset>

				{liveEval && (
					<div className="mix-metrics">
						<span>
							Harmonia: <b>{Math.round(liveEval.harmCompat * 100)}%</b>
						</span>
						<span>
							Choque de graves: <b>{Math.round(liveEval.bassClash * 100)}%</b>
						</span>
						<span>
							Diferença BPM: <b>{Math.round(liveEval.bpmGap * 100)}%</b>
						</span>
						<span>
							Qualidade IA: <b>{Math.round(liveEval.quality * 100)}%</b>
						</span>
					</div>
				)}

				<div className="connection-actions">
					<button
						type="button"
						className="pill"
						disabled={!liveEval}
						onClick={() => void saveRecipe(1)}
					>
						<ThumbsUp size={16} /> Salvar como boa receita
					</button>
					<button
						type="button"
						className="pill quiet"
						disabled={!liveEval}
						onClick={() => void saveRecipe(0)}
					>
						<ThumbsDown size={16} /> Marcar como ruim
					</button>
					<span className="settings-note">
						{stats.studioCount} receitas do estúdio · {stats.votes} totais neste
						dispositivo (sem áudio bruto)
					</span>
				</div>
			</section>
		</div>
	);
}
