import {
	useEffect,
	useRef,
	useState,
	type CSSProperties,
} from "react";
import {
	ArrowLeft,
	Books,
	CaretDown,
	CaretRight,
	GearSix,
	Heart,
	House,
	ListNumbers,
	MagnifyingGlass,
	MicrophoneStage,
	Pause,
	Play,
	Plus,
	Queue,
	Repeat,
	RepeatOnce,
	Shuffle,
	SidebarSimple,
	SkipBack,
	SkipForward,
	SpeakerHigh,
	SpeakerSlash,
	SpinnerGap,
	Trash,
	Waveform,
	X,
} from "@phosphor-icons/react";
import { clock, type Entry, type Kind } from "../packages/core/src/catalog";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORIES,
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
} from "../packages/core/src/sponsorblock";
import { MeshBackdrop, useArtworkGlow } from "./artwork";
import { importFile, localLibrary, readPreference, remember } from "./library";
import { Lyrics } from "./lyrics";
import type { Transition } from './transition';
import { LastfmSettings, LastfmTrack, useLastfm } from "./lastfm";
import { useMediaSession } from "./media-session";
import {
	Art,
	CatalogState,
	Feature,
	Rows,
	Shelf,
	names,
	useCatalog,
} from "./music";
import { AudioDeck, useQueue } from "./playback";
import { DiscordSettings, useDiscord } from "./presence";
import { fm } from "./scrobbles";
import "@fontsource-variable/inter";
import "./studio.css";

const destinations = [
	{ id: "home", name: "Ouvir agora", icon: House },
	{ id: "search", name: "Buscar", icon: MagnifyingGlass },
	{ id: "library", name: "Biblioteca", icon: Books },
	{ id: "queue", name: "Fila", icon: ListNumbers },
	{ id: "lyrics", name: "Letras", icon: MicrophoneStage },
	{ id: "lastfm", name: "Last.fm", icon: Waveform },
	{ id: "settings", name: "Ajustes", icon: GearSix },
] as const;

type Page = (typeof destinations)[number]["id"] | "detail" | "playing";

export function Studio() {
	const [page, setPage] = useState<Page>(() =>
		location.hash.startsWith("#lastfm=") ? "lastfm" : "home",
	);
	const [beforePlaying, setBeforePlaying] = useState<Page>("home");
	const [detail, setDetail] = useState<Entry>();
	const [beforeDetail, setBeforeDetail] = useState<Page>("home");
	const [text, setText] = useState("");
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<Kind>("song");
	const [locals, setLocals] = useState<Entry[]>([]);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
		readPreference("sidebar-collapsed", false),
	);
	const [nowLyrics, setNowLyrics] = useState(() =>
		readPreference("now-lyrics", true),
	);
	const [skipPromotions, setSkipPromotions] = useState(() =>
		readPreference("sponsorblock", true),
	);
	const [sponsorCategories, setSponsorCategories] = useState<SponsorCategory[]>(
		() => {
			const stored = readPreference<string[]>(
				"sponsorblock-categories",
				DEFAULT_SPONSOR_CATEGORIES,
			);
			const valid = stored.filter((item): item is SponsorCategory =>
				(SPONSOR_CATEGORIES as readonly string[]).includes(item),
			);
			return valid.length ? valid : DEFAULT_SPONSOR_CATEGORIES;
		},
	);
	const [saved, setSaved] = useState<Entry[]>(() =>
		readPreference("saved", []),
	);
	const [theme, setTheme] = useState(() => readPreference("theme", "auto"));
	const [mesh, setMesh] = useState(() => readPreference("mesh", true));
	const [volume, setVolume] = useState(() => readPreference("volume", 75));
	const [muted, setMuted] = useState(false);
	const [notice, setNotice] = useState("");
	const [dismissedError, setDismissedError] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);

	const player = useQueue();
	const [transition,setTransition] = useState<Transition>(() => readPreference('transition','gapless'));
	const track = player.current?.track;
	const glow = useArtworkGlow(track?.cover);
	const lastfm = useLastfm(player.current?.key, track, player.state);
	const discord = useDiscord(player.current?.key, track, player.state);
	useMediaSession(player);

	const playing = player.state.status === "playing";
	const loadingAudio = player.state.status === "loading" && Boolean(track);
	const home = useCatalog("home");
	const results = useCatalog(
		query ? new URLSearchParams({ q: query, kind }).toString() : null,
	);
	const collection = useCatalog(
		detail
			? new URLSearchParams({ id: detail.id, kind: detail.kind }).toString()
			: null,
	);
	const savedIds = new Set(saved.map((x) => x.id));
	const effectiveVolume = muted ? 0 : volume;
	const duration = player.state.duration || track?.seconds || 0;
	const canPrev =
		player.queue.length > 0 &&
		(player.index > 0 ||
			player.repeat === "all" ||
			player.state.position > 3);
	const canNext =
		player.queue.length > 0 &&
		(player.index + 1 < player.queue.length ||
			player.repeat === "all" ||
			(player.shuffle && player.queue.length > 1));

	useEffect(() => {
		void localLibrary()
			.then(setLocals)
			.catch(() => setNotice("Armazenamento local indisponível."));
	}, []);

	useEffect(() => {
		const timer = setTimeout(() => setQuery(text.trim()), 450);
		return () => clearTimeout(timer);
	}, [text]);

	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		remember("theme", theme);
	}, [theme]);

	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(""), 3800);
		return () => clearTimeout(timer);
	}, [notice]);

	useEffect(() => {
		if (player.state.status !== "error") setDismissedError("");
	}, [player.state.status]);

	function go(next: Page) {
		if (next === "playing" && page !== "playing") {
			setBeforePlaying(page);
		}
		setPage(next);
		window.scrollTo({ top: 0 });
		if (next === "search") requestAnimationFrame(() => search.current?.focus());
	}

	function open(entry: Entry) {
		if (entry.kind === "song") {
			player.append(entry, true);
			return;
		}
		setBeforeDetail(page === "detail" || page === "playing" ? "home" : page);
		setDetail(entry);
		go("detail");
	}

	function exploreTerm(term: string) {
		setText(term);
		setQuery(term);
		setKind("song");
		go("search");
	}

	function save(entry: Entry) {
		const list = savedIds.has(entry.id)
			? saved.filter((x) => x.id !== entry.id)
			: [entry, ...saved];
		remember(
			"saved",
			list.map((x) => (x.source === "local" ? { ...x, cover: undefined } : x)),
		);
		setSaved(list);
		if (lastfm.account && entry.artist)
			void fm(
				{
					action: savedIds.has(entry.id) ? "unlove" : "love",
					track: entry.title,
					artist: entry.artist,
				},
				lastfm.account,
			).catch(() =>
				setNotice(
					"Favorita salva neste dispositivo. Last.fm não confirmou a alteração.",
				),
			);
	}

	const actions = {
		open,
		save,
		add: (entry: Entry) => {
			player.append(entry, false);
			setNotice(`${entry.title} adicionada à fila.`);
		},
		saved: savedIds,
	};

	async function ingest(files: File[]) {
		let ok = 0;
		for (const file of files) {
			try {
				const entry = await importFile(file);
				setLocals((prior) => [entry, ...prior]);
				ok++;
			} catch {
				/* Report partial failure below. */
			}
		}
		setNotice(`${ok} de ${files.length} arquivo(s) importado(s).`);
		go("library");
	}

	function toggleSponsorCategory(category: SponsorCategory) {
		setSponsorCategories((prior) => {
			const exists = prior.includes(category);
			const next = exists
				? prior.filter((item) => item !== category)
				: [...prior, category];
			remember("sponsorblock-categories", next);
			return next;
		});
	}

	function updateVolume(value: number) {
		setMuted(false);
		setVolume(value);
		remember("volume", value);
		player.controls.current?.volume(value);
	}

	function toggleMute() {
		setMuted((wasMuted) => {
			const nextMuted = !wasMuted;
			player.controls.current?.volume(nextMuted ? 0 : volume);
			return nextMuted;
		});
	}

	function navButton(
		item: (typeof destinations)[number],
		compact = false,
	) {
		const Icon = item.icon;
		const active = page === item.id;
		return (
			<button
				type="button"
				key={item.id}
				aria-current={active ? "page" : undefined}
				aria-label={compact ? item.name : undefined}
				title={sidebarCollapsed && !compact ? item.name : undefined}
				onClick={() => go(item.id)}
			>
				<Icon weight={active ? "fill" : "regular"} />
				<span>{item.name}</span>
			</button>
		);
	}

	const featured = home.entries[0];
	const activeError =
		player.state.message && player.state.message !== dismissedError
			? player.state.message
			: "";
	const toastText = notice || activeError;

	const studioStyle = glow
		? ({ "--glow": glow } as CSSProperties)
		: undefined;

	const RepeatIcon = player.repeat === "one" ? RepeatOnce : Repeat;

	return (
		<div
			className={`studio ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${page === "playing" ? "is-playing" : ""}`}
			style={studioStyle}
		>
			<div className="ambient-glow" aria-hidden="true" />
			<aside
				className="rail"
				aria-label="Barra lateral"
			>
				<div className="rail-head">
					<button type="button" className="wordmark" onClick={() => go("home")}>
						<Waveform weight="bold" />
						<span className="wordmark-label">
							heard<span>music</span>
						</span>
					</button>
					<button
						type="button"
						className="icon rail-toggle"
						aria-label={
							sidebarCollapsed
								? "Expandir barra lateral"
								: "Recolher barra lateral"
						}
						aria-pressed={sidebarCollapsed}
						onClick={() => {
							const next = !sidebarCollapsed;
							setSidebarCollapsed(next);
							remember("sidebar-collapsed", next);
						}}
					>
						<SidebarSimple />
					</button>
				</div>
				<nav aria-label="Navegação principal">
					{destinations.map((item) => navButton(item))}
				</nav>
			</aside>

			<div className="center">
				{page !== "playing" && (
					<header className="topbar">
						<form
							onSubmit={(e) => {
								e.preventDefault();
								setQuery(text.trim());
								go("search");
							}}
						>
							<MagnifyingGlass />
							<input
								ref={search}
								type="search"
								aria-label="Buscar no YouTube Music"
								placeholder="Músicas, artistas e álbuns"
								value={text}
								onFocus={() => setPage("search")}
								onChange={(e) => {
									setText(e.target.value);
									setPage("search");
								}}
							/>
							{text && (
								<button
									type="button"
									className="search-clear"
									aria-label="Limpar busca"
									onClick={() => {
										setText("");
										setQuery("");
										search.current?.focus();
									}}
								>
									<X size={15} />
								</button>
							)}
						</form>
						<div className="topbar-actions">
							{track && (
								<button
									type="button"
									className="pill topbar-now"
									onClick={() => go("playing")}
									aria-label="Abrir Tocando agora"
								>
									<span className={`dot ${playing ? "live" : ""}`} />
									<span>Tocando agora</span>
								</button>
							)}
							<button
								type="button"
								className="icon"
								aria-label="Ajustes"
								aria-current={page === "settings" ? "page" : undefined}
								onClick={() => go("settings")}
							>
								<GearSix weight={page === "settings" ? "fill" : "regular"} />
							</button>
						</div>
					</header>
				)}

				<main className={`content ${page === "playing" ? "content-playing" : ""}`}>
					{page === "home" && (
						<>
							<div className="home-heading">
								<span className="kicker">SUA MÚSICA</span>
								<h1>Para você</h1>
								<p>Recomendações do YouTube Music. Escolha uma faixa para ouvir.</p>
							</div>
							<CatalogState catalog={home} />
							{home.sections?.length ? (
								home.sections.map((section) => (
									<section className="home-shelf" key={section.title}>
										<div className="section-heading">
											<h2>{section.title}</h2>
											<button
												type="button"
												className="text-link"
												onClick={() => {
													const term =
														section.entries[0]?.artist
															.split(/[,•]/)[0]
															?.trim() || section.title;
													exploreTerm(term);
												}}
											>
												Explorar
											</button>
										</div>
										<Shelf entries={section.entries} onOpen={open} />
									</section>
								))
							) : (
								featured && (
									<section className="home-shelf">
										<Shelf entries={home.entries} onOpen={open} />
									</section>
								)
							)}
							{saved.length > 0 && (
								<section className="home-shelf">
									<div className="section-heading">
										<h2>Suas favoritas</h2>
										<button
											type="button"
											className="text-link"
											onClick={() => go("library")}
										>
											Ver biblioteca
										</button>
									</div>
									<Shelf
										entries={saved
											.slice(0, 12)
											.map((x) => locals.find((y) => y.id === x.id) ?? x)}
										onOpen={open}
									/>
								</section>
							)}
						</>
					)}

					{page === "search" && (
						<>
							<span className="kicker">YOUTUBE MUSIC</span>
							<h1>{query ? "Resultados" : "Buscar"}</h1>
							<div className="segments">
								{(["song", "artist", "album"] as const).map((k) => (
									<button
										type="button"
										key={k}
										aria-pressed={kind === k}
										onClick={() => setKind(k)}
									>
										{names[k]}
									</button>
								))}
							</div>
							{!query ? (
								<p className="empty">
									Digite uma música, artista ou álbum na busca acima.
								</p>
							) : (
								<>
									<CatalogState catalog={results} />
									{results.entries[0] && (
										<Feature
											entry={results.entries[0]}
											open={() => open(results.entries[0])}
										/>
									)}
									<h2 className="list-title">{names[kind]}</h2>
									<Rows entries={results.entries} actions={actions} />
								</>
							)}
						</>
					)}

					{page === "detail" && detail && (
						<>
							<button
								type="button"
								className="back"
								onClick={() => go(beforeDetail)}
							>
								<ArrowLeft /> Voltar
							</button>
							<div className="detail-head glass-card">
								<Art entry={detail} large />
								<div>
									<span className="kicker">
										{detail.kind === "artist"
											? "ARTISTA"
											: detail.playlistId
												? "PLAYLIST"
												: "ÁLBUM"}{" "}
										· YOUTUBE MUSIC
									</span>
									<h1>{detail.title}</h1>
									<p>{detail.artist}</p>
									{collection.entries.length > 0 && (
										<div className="detail-actions">
											<button
												className="pill accent"
												type="button"
												onClick={() => player.replaceQueue(collection.entries, 0)}
											>
												<Play weight="fill" size={15} /> Ouvir sequência
											</button>
											<button
												className="pill"
												type="button"
												onClick={() => {
													for (const t of collection.entries) {
														player.append(t, false);
													}
													setNotice(
														`${collection.entries.length} faixa(s) adicionada(s) à fila.`,
													);
												}}
											>
												<Queue size={16} /> Adicionar tudo à fila
											</button>
										</div>
									)}
								</div>
							</div>
							<CatalogState catalog={collection} />
							<Rows entries={collection.entries} actions={actions} />
						</>
					)}

					{page === "library" && (
						<>
							<div className="page-head">
								<div>
									<span className="kicker">SUA COLEÇÃO</span>
									<h1>Biblioteca</h1>
								</div>
								<button
									type="button"
									className="pill accent"
									onClick={() => fileInput.current?.click()}
								>
									<Plus weight="bold" size={15} /> Importar áudio
								</button>
							</div>
							<input
								ref={fileInput}
								type="file"
								hidden
								accept="audio/*,.flac,.m4a,.opus"
								multiple
								onChange={(e) => {
									const files = Array.from(e.target.files ?? []);
									e.target.value = "";
									if (files.length) void ingest(files);
								}}
							/>
							<h2 className="list-title">Favoritas</h2>
							{!saved.length && (
								<p className="empty">
									Use o coração de uma faixa para guardá-la aqui.
								</p>
							)}
							{saved.length > 0 && (
								<Rows
									entries={saved.map(
										(x) => locals.find((y) => y.id === x.id) ?? x,
									)}
									actions={actions}
								/>
							)}
							<h2 className="list-title">Neste dispositivo</h2>
							{!locals.length && (
								<p className="empty">
									Os arquivos importados permanecem neste navegador.
								</p>
							)}
							<Rows entries={locals} actions={actions} />
						</>
					)}

					{page === "queue" && (
						<>
							<div className="page-head">
								<div>
									<span className="kicker">SEQUÊNCIA</span>
									<h1>Fila de reprodução</h1>
								</div>
								{player.queue.length > 0 && (
									<button
										type="button"
										className="pill quiet"
										onClick={player.clear}
									>
										<Trash size={15} /> Limpar fila
									</button>
								)}
							</div>
							{!player.queue.length && (
								<p className="empty">
									Escolha uma faixa na busca e use “Adicionar à fila”.
								</p>
							)}
							<ul className="songs">
								{player.queue.map((item) => (
									<li key={item.key}>
										<button
											type="button"
											className="song-link"
											aria-current={
												item.key === player.current?.key ? "true" : undefined
											}
											onClick={() => player.select(item.key)}
										>
											<Art entry={item.track} />
											<span className="names">
												<b>{item.track.title}</b>
												<small>{item.track.artist}</small>
											</span>
										</button>
										<span className="time">
											{item.track.seconds ? clock(item.track.seconds) : "—"}
										</span>
										<button
											type="button"
											className="icon"
											aria-label={`Remover ${item.track.title}`}
											onClick={() => player.remove(item.key)}
										>
											<Trash />
										</button>
									</li>
								))}
							</ul>
						</>
					)}

					{page === "lyrics" && (
						<Lyrics
							controls={player.controls} playing={playing}
							track={track}
							position={player.state.position}
							onSeek={(sec) => player.controls.current?.seek(sec)}
						/>
					)}

					{page === "playing" && (
						<section className={`now ${mesh ? "mesh" : "plain-surface"}`}>
							<MeshBackdrop cover={track?.cover} active={mesh} />
							<div className="now-chrome">
								<button
									type="button"
									className="pill now-back"
									onClick={() =>
										go(beforePlaying === "playing" ? "home" : beforePlaying)
									}
								>
									<CaretDown weight="bold" size={20} /> Voltar
								</button>
								<span className="sheet-handle" aria-hidden="true" />
								<button
									type="button"
									className="pill now-lyrics-toggle"
									aria-pressed={nowLyrics}
									onClick={() => {
										const next = !nowLyrics;
										setNowLyrics(next);
										remember("now-lyrics", next);
									}}
								>
									<MicrophoneStage weight={nowLyrics ? "fill" : "regular"} size={15} />
									Letras
								</button>
							</div>

							<div className={`now-grid ${nowLyrics ? "with-lyrics" : ""}`}>
								<div className="now-player">
									<div className="now-art-wrap">
										<Art entry={track} large />
									</div>
									<div className="now-meta">
										<h1>{track?.title ?? "Nenhuma faixa"}</h1>
										<p>
											{track?.artist || "Escolha uma faixa para começar"}
											{track?.album ? ` · ${track.album}` : ""}
										</p>
									</div>

									<div className="now-controls">
										<label className="timeline now-timeline">
											<span>{clock(player.state.position)}</span>
											<input
												type="range"
												aria-label="Posição da faixa"
												min="0"
												max={duration || 1}
												value={Math.min(player.state.position, duration || 1)}
												disabled={!track}
												onChange={(e) =>
													player.controls.current?.seek(Number(e.target.value))
												}
											/>
												<span>−{clock(duration-player.state.position)}</span>
										</label>

										<div className="buttons now-buttons">
											<button
												type="button"
												className={`icon ot-toggle ${player.shuffle ? "is-on" : ""}`}
												aria-label="Ordem aleatória"
												aria-pressed={player.shuffle}
												onClick={player.toggleShuffle}
											>
												<Shuffle weight={player.shuffle ? "bold" : "regular"} />
											</button>
											<button
												type="button"
												className="icon"
												aria-label="Faixa anterior"
												disabled={!canPrev}
												onClick={() => player.step(-1)}
											>
												<SkipBack weight="fill" />
											</button>
											<button
												type="button"
												className="play-button now-play-button"
												aria-label={playing ? "Pausar" : "Reproduzir"}
												disabled={!player.queue.length}
												onClick={player.toggle}
											>
												{loadingAudio ? (
													<SpinnerGap className="spin" />
												) : playing ? (
													<Pause weight="fill" />
												) : (
													<Play weight="fill" />
												)}
											</button>
											<button
												type="button"
												className="icon"
												aria-label="Próxima faixa"
												disabled={!canNext}
												onClick={() => player.step(1)}
											>
												<SkipForward weight="fill" />
											</button>
											<button
												type="button"
												className={`icon ot-toggle ${player.repeat !== "off" ? "is-on" : ""}`}
												aria-label={
													player.repeat === "one"
														? "Repetir faixa"
														: player.repeat === "all"
															? "Repetir fila"
															: "Ativar repetição"
												}
												aria-pressed={player.repeat !== "off"}
												onClick={player.cycleRepeat}
											>
												<RepeatIcon
													weight={player.repeat !== "off" ? "bold" : "regular"}
												/>
											</button>
										</div>

										<div className="now-bottom-row">
											<label className="volume now-volume">
												<button
													type="button"
													className="icon"
													aria-label={muted ? "Ativar som" : "Silenciar"}
													onClick={toggleMute}
												>
													{effectiveVolume === 0 ? (
														<SpeakerSlash />
													) : (
														<SpeakerHigh />
													)}
												</button>
												<input
													type="range"
													aria-label="Volume"
													min="0"
													max="100"
													value={effectiveVolume}
													onChange={(e) => updateVolume(Number(e.target.value))}
												/>
											</label>

											{track && (
												<div className="now-actions">
													<button
														type="button"
														className="pill"
														onClick={() => save(track)}
														aria-pressed={savedIds.has(track.id)}
													>
														<Heart
															weight={savedIds.has(track.id) ? "fill" : "regular"}
														/>
														Favorita
													</button>
													<button
														type="button"
														className="pill"
														onClick={() => go("queue")}
													>
														<ListNumbers /> Fila
													</button>
													{track.source === "youtube" && (
														<a
															className="pill quiet"
															href={`https://music.youtube.com/watch?v=${track.id}`}
															target="_blank"
															rel="noreferrer"
														>
															YouTube Music
														</a>
													)}
												</div>
											)}
										</div>
									</div>
								</div>

								{nowLyrics && (
									<div className="now-lyrics-panel">
										<Lyrics
											controls={player.controls} playing={playing}
											compact
											track={track}
											position={player.state.position}
											onSeek={(sec) => player.controls.current?.seek(sec)}
										/>
									</div>
								)}
							</div>

						</section>
					)}
					{page === 'lastfm' && <div className="fm-page">
						<LastfmSettings integration={lastfm} />
						{lastfm.account && track?.artist && (
								<details className="fm-track"><summary>Sobre a faixa · {track.title}</summary>
									<LastfmTrack
										key={track.id}
										account={lastfm.account}
										track={track}
										search={exploreTerm}
									/>
								</details>
							)}
					</div>}

					{page === "settings" && (
						<div className="settings-page">
							<span className="kicker">PREFERÊNCIAS</span>
							<h1>Ajustes</h1>

							<section className="settings-card">
								<h3>Aparência</h3>
								<label className="setting">
									<span>Tema</span>
									<select
										className="select-field"
										value={theme}
										onChange={(e) => setTheme(e.target.value)}
									>
										<option value="auto">Sistema</option>
										<option value="light">Claro</option>
										<option value="dark">Escuro</option>
									</select>
								</label>
								<label className="setting">
									<span>Fundo dinâmico da capa em Tocando agora</span>
									<input
										type="checkbox"
										className="switch"
										checked={mesh}
										onChange={(e) => {
											setMesh(e.target.checked);
											remember("mesh", e.target.checked);
										}}
									/>
								</label>
							</section>

							<section className="settings-card">
								<h3>Reprodução</h3>
								<label className="setting"><span>Transição entre faixas</span><select className="select-field" value={transition} onChange={e=>{ const mode=e.target.value as Transition; setTransition(mode); remember('transition',mode); }}><option value="gapless">Sem intervalo</option><option value="crossfade">Crossfade · 4 s</option><option value="automix">Automix</option></select></label>
								<label className="setting">
									<span>
										Pular segmentos da comunidade (SponsorBlock)
										<small>
											Usa dados de{" "}
											<a
												href="https://sponsor.ajay.app/"
												target="_blank"
												rel="noreferrer"
											>
												SponsorBlock
											</a>
											, licenciados sob{" "}
											<a
												href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
												target="_blank"
												rel="noreferrer"
											>
												CC BY-NC-SA 4.0
											</a>
											.
										</small>
									</span>
									<input
										type="checkbox"
										className="switch"
										checked={skipPromotions}
										onChange={(event) => {
											setSkipPromotions(event.target.checked);
											remember("sponsorblock", event.target.checked);
										}}
									/>
								</label>
								<div className={`category-group ${skipPromotions ? "" : "is-disabled"}`}>
									<small>Categorias ignoradas automaticamente</small>
									<div className="connection-chips">
										{SPONSOR_CATEGORIES.map((category) => {
											const active = sponsorCategories.includes(category);
											return (
												<button
													key={category}
													type="button"
													className="chip"
													disabled={!skipPromotions}
													aria-pressed={active}
													onClick={() => toggleSponsorCategory(category)}
												>
													{SPONSOR_CATEGORY_LABELS[category]}
												</button>
											);
										})}
									</div>
								</div>
							</section>

							<button type="button" className="text-link" onClick={()=>go('lastfm')}>Abrir Last.fm</button>
							<DiscordSettings presence={discord} />
						</div>
					)}
				</main>
			</div>

			{player.current && track && (
				<AudioDeck
					itemKey={player.current.key}
					next={player.next} transition={transition} onAdvance={player.advance}
					track={track}
					controls={player.controls}
					onEvent={player.onEvent}
					onNotice={setNotice}
					volume={effectiveVolume}
					skipPromotions={skipPromotions}
					sponsorCategories={sponsorCategories}
				/>
			)}

			{page !== "playing" && (
				<footer className="bar">
					<button
						type="button"
						className="current"
						disabled={!track}
						onClick={() => go("playing")}
						aria-label="Abrir Tocando agora"
					>
						<Art entry={track} />
						<span className="names">
							<b>{track?.title ?? "Nenhuma faixa"}</b>
							<small>
								{loadingAudio
									? "Carregando áudio…"
									: track?.artist || "Heard Music"}
							</small>
						</span>
						<CaretRight className="current-chevron" />
					</button>

					<div className="transport">
						<div className="buttons">
							<button
								type="button"
								className={`icon ot-toggle desktop-only ${player.shuffle ? "is-on" : ""}`}
								aria-label="Ordem aleatória"
								aria-pressed={player.shuffle}
								onClick={player.toggleShuffle}
							>
								<Shuffle weight={player.shuffle ? "bold" : "regular"} />
							</button>
							<button
								type="button"
								className="icon"
								aria-label="Faixa anterior"
								disabled={!canPrev}
								onClick={() => player.step(-1)}
							>
								<SkipBack weight="fill" />
							</button>
							<button
								type="button"
								className="play-button"
								aria-label={playing ? "Pausar" : "Reproduzir"}
								disabled={!player.queue.length}
								onClick={player.toggle}
							>
								{loadingAudio ? (
									<SpinnerGap className="spin" />
								) : playing ? (
									<Pause weight="fill" />
								) : (
									<Play weight="fill" />
								)}
							</button>
							<button
								type="button"
								className="icon"
								aria-label="Próxima faixa"
								disabled={!canNext}
								onClick={() => player.step(1)}
							>
								<SkipForward weight="fill" />
							</button>
							<button
								type="button"
								className={`icon ot-toggle desktop-only ${player.repeat !== "off" ? "is-on" : ""}`}
								aria-label={
									player.repeat === "one"
										? "Repetir faixa"
										: player.repeat === "all"
											? "Repetir fila"
											: "Ativar repetição"
								}
								aria-pressed={player.repeat !== "off"}
								onClick={player.cycleRepeat}
							>
								<RepeatIcon
									weight={player.repeat !== "off" ? "bold" : "regular"}
								/>
							</button>
						</div>
						<label className="timeline">
							<span>{clock(player.state.position)}</span>
							<input
								type="range"
								aria-label="Posição da faixa"
								min="0"
								max={duration || 1}
								value={Math.min(player.state.position, duration || 1)}
								disabled={!track}
								onChange={(e) =>
									player.controls.current?.seek(Number(e.target.value))
								}
							/>
							<span>{clock(duration)}</span>
						</label>
					</div>

					<div className="bar-right">
						<button
							type="button"
							className="icon desktop-only"
							aria-label="Abrir letras"
							aria-current={page === "lyrics" ? "page" : undefined}
							onClick={() => go("lyrics")}
						>
							<MicrophoneStage weight={page === "lyrics" ? "fill" : "regular"} />
						</button>
						<button
							type="button"
							className="icon queue-shortcut"
							aria-label="Abrir fila"
							aria-current={page === "queue" ? "page" : undefined}
							onClick={() => go("queue")}
						>
							<Queue weight={page === "queue" ? "fill" : "regular"} />
						</button>
						<label className="volume">
							<button
								type="button"
								className="icon"
								aria-label={muted ? "Ativar som" : "Silenciar"}
								onClick={toggleMute}
							>
								{effectiveVolume === 0 ? <SpeakerSlash /> : <SpeakerHigh />}
							</button>
							<input
								type="range"
								aria-label="Volume"
								min="0"
								max="100"
								value={effectiveVolume}
								onChange={(e) => updateVolume(Number(e.target.value))}
							/>
						</label>
					</div>
				</footer>
			)}

			<nav className="mobile-nav" aria-label="Navegação móvel">
				{destinations
					.filter((x) =>
						["home", "search", "library", "queue", "lyrics", "lastfm"].includes(x.id),
					)
					.map((item) => navButton(item, true))}
			</nav>

			{toastText && (
				<output className="toast" aria-live="polite">
					<span>{toastText}</span>
					{!notice && activeError && track?.source === "youtube" && (
						<a
							href={`https://music.youtube.com/watch?v=${track.id}`}
							target="_blank"
							rel="noreferrer"
						>
							Abrir no YouTube Music
						</a>
					)}
					{!notice && activeError && (
						<button
							type="button"
							className="toast-close"
							aria-label="Fechar aviso"
							onClick={() => setDismissedError(activeError)}
						>
							<X size={14} />
						</button>
					)}
				</output>
			)}
		</div>
	);
}
