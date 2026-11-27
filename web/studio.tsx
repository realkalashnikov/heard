import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
	ArrowLeft,
	ArrowUpRight,
	Books,
	CaretRight,
	Disc,
	GearSix,
	Heart,
	House,
	ListNumbers,
	MagnifyingGlass,
	MicrophoneStage,
	Pause,
	Play,
	Plus,
	SkipBack,
	SkipForward,
	SpeakerHigh,
	Trash,
	Waveform,
} from "@phosphor-icons/react";
import { clock, type Entry, type Kind } from "../packages/core/src/catalog";
import {
	Art,
	Albums,
	CatalogState,
	Feature,
	Rows,
	names,
	useCatalog,
} from "./music";
import { importFile, localLibrary, readPreference, remember } from "./library";
import { Lyrics } from "./lyrics";
import { LastfmSettings, LastfmTrack, useLastfm } from "./lastfm";
import { fm } from "./scrobbles";
import { DiscordSettings, useDiscord } from './presence';
import { useMediaSession } from './media-session';
import { LocalDeck, YouTubeDeck, useQueue } from "./playback";
import "@fontsource-variable/inter";
import "./studio.css";

const destinations = [
	{ id: "home", name: "Ouvir agora", icon: House },
	{ id: "search", name: "Buscar", icon: MagnifyingGlass },
	{ id: "library", name: "Biblioteca", icon: Books },
	{ id: "queue", name: "Fila", icon: ListNumbers },
	{ id: "lyrics", name: "Letras", icon: MicrophoneStage },
	{ id: "settings", name: "Ajustes", icon: GearSix },
] as const;
type Page = (typeof destinations)[number]["id"] | "detail" | "playing";

export function Studio() {
	const [page, setPage] = useState<Page>(() =>
		location.hash.startsWith("#lastfm=") ? "settings" : "home",
	);
	const [detail, setDetail] = useState<Entry>();
	const [beforeDetail, setBeforeDetail] = useState<Page>("home");
	const [text, setText] = useState("");
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<Kind>("song");
	const [locals, setLocals] = useState<Entry[]>([]);
	const [saved, setSaved] = useState<Entry[]>(() =>
		readPreference("saved", []),
	);
	const [theme, setTheme] = useState(() => readPreference("theme", "auto"));
	const [mesh, setMesh] = useState(() => readPreference("mesh", true));
	const [volume, setVolume] = useState(() => readPreference("volume", 75));
	const [notice, setNotice] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const player = useQueue();
	const track = player.current?.track;
	const lastfm = useLastfm(player.current?.key, track, player.state);
	const discord = useDiscord(player.current?.key, track, player.state);
	useMediaSession(player);
	const playing = player.state.status === "playing";
	const newReleases = useCatalog("kind=album");
	const results = useCatalog(
		query ? new URLSearchParams({ q: query, kind }).toString() : null,
	);
	const collection = useCatalog(
		detail
			? new URLSearchParams({ id: detail.id, kind: detail.kind }).toString()
			: null,
	);
	const savedIds = new Set(saved.map((x) => x.id));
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
	function go(next: Page) {
		setPage(next);
		window.scrollTo({ top: 0 });
		if (next === "search") requestAnimationFrame(() => search.current?.focus());
	}
	function open(entry: Entry) {
		if (entry.kind === "song") {
			player.append(entry, true);
			return;
		}
		setBeforeDetail(page === "detail" ? "home" : page);
		setDetail(entry);
		go("detail");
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
	function navButton(item: (typeof destinations)[number]) {
		const Icon = item.icon;
		return (
			<button
				type="button"
				key={item.id}
				aria-current={page === item.id ? "page" : undefined}
				onClick={() => go(item.id)}
			>
				<Icon weight={page === item.id ? "fill" : "regular"} />
				<span>{item.name}</span>
			</button>
		);
	}
	const top = newReleases.entries[0];
	return (
		<div
			className={`studio ${track?.source === "youtube" ? "with-video" : ""}`}
		>
			<aside className="rail">
				<button type="button" className="wordmark" onClick={() => go("home")}>
					<Waveform weight="bold" />
					heard<span>music</span>
				</button>
				<nav aria-label="Navegação principal">
					{destinations.map(navButton)}
				</nav>
				<div className="rail-note">
					<span className="dot" /> HEARD · OPEN SOURCE
				</div>
			</aside>
			<div className="center">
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
					</form>
					<button
						type="button"
						className="icon"
						aria-label="Ajustes"
						onClick={() => go("settings")}
					>
						<GearSix />
					</button>
				</header>
				<main className="content">
					{page === "home" && (
						<>
							<span className="kicker">A SELEÇÃO DE HOJE</span>
							<h1>Ouvir agora</h1>
							<article className="cover-story">
								<div className="story-wash" aria-hidden="true" />
								<div>
									<span className="story-tag">
										<Disc /> EM ROTAÇÃO
									</span>
									<h2>
										Som do
										<br />
										<em>momento.</em>
									</h2>
									<p>Lançamentos do YouTube Music.</p>
									{top && (
										<button
											type="button"
											className="pill"
											onClick={() => open(top)}
										>
											Explorar lançamento <ArrowUpRight size={16} />
										</button>
									)}
								</div>
								{top && (
									<div className="sleeves" aria-hidden="true">
										<Art entry={newReleases.entries[1]} large />
										<Art entry={top} large />
									</div>
								)}
							</article>
							<div className="section-heading">
								<div>
									<span className="kicker">NO CATÁLOGO</span>
									<h2>Álbuns e singles</h2>
								</div>
								<Disc size={24} />
							</div>
							<CatalogState catalog={newReleases} />
							<Albums entries={newReleases.entries} onOpen={open} />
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
							<div className="detail-head">
								<Art entry={detail} large />
								<div>
									<span className="kicker">
										{detail.kind === "artist" ? "ARTISTA" : "ÁLBUM"} · YOUTUBE
										MUSIC
									</span>
									<h1>{detail.title}</h1>
									<p>{detail.artist}</p>
									{collection.entries.length > 0 && (
										<button
											className="pill"
											type="button"
											onClick={() => {
												player.append(collection.entries[0], true);
												for (const t of collection.entries.slice(1))
													player.append(t, false);
											}}
										>
											{" "}
											<Play weight="fill" /> Ouvir sequência
										</button>
									)}
								</div>
							</div>
							<CatalogState catalog={collection} />
							<Rows entries={collection.entries} actions={actions} />
						</>
					)}
					{page === "library" && (
						<>
							<span className="kicker">SUA COLEÇÃO</span>
							<h1>Biblioteca</h1>
							<button
								type="button"
								className="pill"
								onClick={() => fileInput.current?.click()}
							>
								<Plus /> Importar áudio
							</button>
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
							<Rows
								entries={saved.map(
									(x) => locals.find((y) => y.id === x.id) ?? x,
								)}
								actions={actions}
							/>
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
							<span className="kicker">SEQUÊNCIA</span>
							<h1>Fila de reprodução</h1>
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
						<Lyrics track={track} position={player.state.position} />
					)}
					{page === "playing" && (
						<section
							className={`now ${mesh ? "mesh" : ""}`}
							style={
								{
									"--cover": track?.cover
										? `url(${JSON.stringify(track.cover)})`
										: "none",
								} as CSSProperties
							}
						>
							<span className="kicker">TOCANDO AGORA</span>
							<Art entry={track} large />
							<h1>{track?.title ?? "Nenhuma faixa"}</h1>
							<p>{track?.artist}</p>
							{track && (
								<div className="now-actions">
									<button
										type="button"
										onClick={() => save(track)}
										aria-pressed={savedIds.has(track.id)}
									>
										<Heart
											weight={savedIds.has(track.id) ? "fill" : "regular"}
										/>{" "}
										Favorita
									</button>
									<button type="button" onClick={() => go("lyrics")}>
										<MicrophoneStage /> Letras
									</button>
									<button type="button" onClick={() => go("queue")}>
										<ListNumbers /> Fila
									</button>
								</div>
							)}
							{lastfm.account && track?.artist && <LastfmTrack key={track.id} account={lastfm.account} track={track} search={value=>{setText(value);setQuery(value);setKind('song');go('search');}}/>}
						</section>
					)}
					{page === "settings" && (
						<>
							<span className="kicker">PREFERÊNCIAS</span>
							<h1>Ajustes</h1>
							<h2 className="list-title">Aparência</h2>
							<label className="setting">
								Tema
								<select
									value={theme}
									onChange={(e) => setTheme(e.target.value)}
								>
									<option value="auto">Sistema</option>
									<option value="light">Claro</option>
									<option value="dark">Escuro</option>
								</select>
							</label>
							<label className="setting">
								Gradiente da capa em Tocando agora
								<input
									type="checkbox"
									checked={mesh}
									onChange={(e) => {
										setMesh(e.target.checked);
										remember("mesh", e.target.checked);
									}}
								/>
							</label>
							<h2 className="list-title">Integrações</h2>
							<LastfmSettings integration={lastfm} />
							<DiscordSettings presence={discord}/>
						</>
					)}
				</main>
			</div>
			{player.current && (
				<aside
					className={track?.source === "youtube" ? "video-dock" : "local-deck"}
					aria-label="Reprodutor de mídia"
				>
					{track?.source === "youtube" ? (
						<>
							<div className="dock-title">
								<span className="dot" /> YouTube <span>PLAYER OFICIAL</span>
							</div>
							<YouTubeDeck
								key={player.current.key}
								track={track}
								controls={player.controls}
								onEvent={player.onEvent}
								volume={volume}
							/>
						</>
					) : (
						track && (
							<LocalDeck
								key={player.current.key}
								track={track}
								controls={player.controls}
								onEvent={player.onEvent}
								volume={volume}
							/>
						)
					)}
				</aside>
			)}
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
						<small>{track?.artist || "Heard Music"}</small>
					</span>
					<CaretRight />
				</button>
				<div className="transport">
					<div className="buttons">
						<button
							type="button"
							className="icon"
							aria-label="Faixa anterior"
							disabled={player.index <= 0}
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
							{playing ? <Pause weight="fill" /> : <Play weight="fill" />}
						</button>
						<button
							type="button"
							className="icon"
							aria-label="Próxima faixa"
							disabled={player.index + 1 >= player.queue.length}
							onClick={() => player.step(1)}
						>
							<SkipForward weight="fill" />
						</button>
					</div>
					<label className="timeline">
						<span>{clock(player.state.position)}</span>
						<input
							type="range"
							aria-label="Posição da faixa"
							min="0"
							max={player.state.duration || 1}
							value={Math.min(
								player.state.position,
								player.state.duration || 1,
							)}
							disabled={!track}
							onChange={(e) =>
								player.controls.current?.seek(Number(e.target.value))
							}
						/>
						<span>{clock(player.state.duration || track?.seconds || 0)}</span>
					</label>
				</div>
				<label className="volume">
					<SpeakerHigh />
					<input
						type="range"
						aria-label="Volume"
						min="0"
						max="100"
						value={volume}
						onChange={(e) => {
							const value = Number(e.target.value);
							setVolume(value);
							remember("volume", value);
							player.controls.current?.volume(value);
						}}
					/>
				</label>
				<button
					type="button"
					className="icon queue-shortcut"
					aria-label="Abrir fila"
					onClick={() => go("queue")}
				>
					<ListNumbers />
				</button>
			</footer>
			<nav className="mobile-nav" aria-label="Navegação móvel">
				{destinations
					.filter((x) => ["home", "search", "library", "queue"].includes(x.id))
					.map(navButton)}
			</nav>
			{(notice || player.state.message) && (
				<div className="toast" aria-live="polite">
					{notice || player.state.message}
					{!notice && track?.source === "youtube" && (
						<a
							href={`https://music.youtube.com/watch?v=${track.id}`}
							target="_blank"
							rel="noreferrer"
						>
							Abrir no YouTube Music
						</a>
					)}
				</div>
			)}
		</div>
	);
}
