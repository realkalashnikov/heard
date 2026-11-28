import { invoke, isTauri } from "@tauri-apps/api/core";
import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
} from "react";
import {
	ArrowLeft,
	Faders,
	Infinity as InfinityIcon,
	MagnifyingGlass,
	Minus,
	Play,
	Queue,
	Square,
	Trash,
	X,
} from "@phosphor-icons/react";
import { clock, type Entry, type Kind } from "../packages/core/src/catalog";
import {
	DEFAULT_LYRIC_PREFS,
	type LyricPrefs,
} from "../packages/core/src/lyrics";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORIES,
	SPONSOR_CATEGORY_LABELS,
	type SponsorCategory,
} from "../packages/core/src/sponsorblock";
import { useArtworkTheme } from "./artwork";
import { openExternalUrl } from "./external";
import {
	importFile,
	localLibrary,
	type PlayRecord,
	readPreference,
	readRecentPlays,
	recordListen,
	remember,
} from "./library";
import { BrowseGenres, LibraryView, PageHeading, PlaybackEmpty } from "./browse";
import { Navigation, type Page } from "./navigation";
import { NowPlaying } from "./now-playing";
import { PlayerBar } from "./player-bar";
import {
	exportProfileCode,
	importProfileCode,
	onProfileSync,
	pullLocalProfile,
} from "./sync";
import {
	automixStats,
	exportVotesDataset,
	exportWeights,
	type HeardMix,
	importWeights,
	MIX_STYLE_LABELS,
	nativeMix,
	resetWeights,
	voteMix,
} from "./automix";
import type { Transition } from "./transition";
import { LastfmSettings, LastfmTrack, useLastfm } from "./lastfm";
import { useMediaSession } from "./media-session";
import {
	Art,
	Albums,
	backend,
	CatalogState,
	Feature,
	Rows,
	Shelf,
	names,
	useCatalog,
} from "./music";
import { AudioDeck, useQueue } from "./playback";
import { DiscordSettings, useDiscord } from "./presence";
import { JamPanel, useJam } from "./jam";
import { fm } from "./scrobbles";
import { TransitionStudio } from "./studio-mix";
import {
	APP_VERSION,
	checkForUpdates,
	type UpdateStatus,
} from "./updater";
import "@fontsource-variable/inter";
import "./studio.css";
import "./stage.css";

type BackdropMaterial = "mica" | "acrylic" | "mica-alt" | "none";

export function Studio() {
	const [page, setPage] = useState<Page>(() =>
		location.hash.startsWith("#lastfm=")
			? "lastfm"
			: location.hash.startsWith("#jam=")
				? "jam"
				: "home",
	);
	const [beforePlaying, setBeforePlaying] = useState<Page>("home");
	const [detail, setDetail] = useState<Entry>();
	const [beforeDetail, setBeforeDetail] = useState<Page>("home");
	const [text, setText] = useState("");
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<Kind>("song");
	const [locals, setLocals] = useState<Entry[]>([]);
	const [showLocal, setShowLocal] = useState(false);
	const [recentPlays, setRecentPlays] = useState<PlayRecord[]>(() =>
		readRecentPlays(),
	);
	const [tasteIndex, setTasteIndex] = useState(0);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
		readPreference("sidebar-collapsed", false),
	);
	const [nowLyrics, setNowLyrics] = useState(() =>
		readPreference("now-lyrics", true),
	);
	const [lyricPrefs, setLyricPrefs] = useState<LyricPrefs>(() => ({
		...DEFAULT_LYRIC_PREFS,
		...readPreference<Partial<LyricPrefs>>("lyrics-prefs", {}),
	}));
	const [vocalLevel, setVocalLevel] = useState(1);
	const [karaokeOpen, setKaraokeOpen] = useState(false);
	const [settingsTab, setSettingsTab] = useState<
		"general" | "lyrics" | "accounts" | "updates"
	>("general");
	const [autoUpdate, setAutoUpdate] = useState(() =>
		readPreference("auto-update", true),
	);
	const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({
		state: "idle",
	});
	const [syncAvailable, setSyncAvailable] = useState<boolean | null>(null);
	const [syncCode, setSyncCode] = useState("");
	const [includeLastfmCode, setIncludeLastfmCode] = useState(false);
	const autoSeedRef = useRef("");

	function patchLyricPrefs(patch: Partial<LyricPrefs>) {
		setLyricPrefs((prev) => {
			const next = { ...prev, ...patch };
			remember("lyrics-prefs", next);
			return next;
		});
	}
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
	const [backdrop, setBackdrop] = useState<BackdropMaterial>(() =>
		readPreference<BackdropMaterial>("backdrop", "mica"),
	);
	const [mesh, setMesh] = useState(() => readPreference("mesh", true));
	const [volume, setVolume] = useState(() => readPreference("volume", 75));
	const [muted, setMuted] = useState(false);
	const [notice, setNotice] = useState("");
	const [dismissedError, setDismissedError] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);
	const weightsInput = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);

	const player = useQueue();
	const [lastMix, setLastMix] = useState<HeardMix | null>(null);
	const [mixInfo, setMixInfo] = useState(() => automixStats());
	function rateMix(rating: 0 | 1) {
		if (!lastMix) return;
		const sample = lastMix;
		setLastMix(null);
		void voteMix(sample, rating)
			.then((promoted) => {
				setMixInfo(automixStats());
				setNotice(
					promoted
						? "Avaliação salva e novos pesos validados promovidos."
						: "Avaliação salva neste dispositivo.",
				);
			})
			.catch(() => setNotice("Não foi possível concluir o treino local."));
	}
	const [transition, setTransition] = useState<Transition>(() =>
		readPreference("transition", "automix"),
	);
	const track = player.current?.track;
	const stageTheme = useArtworkTheme(track?.cover);
	const glow = stageTheme?.glow;
	const lastfm = useLastfm(player.current?.key, track, player.state);
	const discord = useDiscord(player.current?.key, track, player.state, {
		page,
		karaokeActive: vocalLevel < 0.85,
		lastfmUser: lastfm.account?.user,
		queueCount: player.queue.length,
		detailTitle: detail?.title,
	});
	const jam = useJam({
		defaultName:
			discord.user?.display_name ||
			discord.user?.username ||
			lastfm.account?.user ||
			"Ouvinte",
		avatar: discord.user?.avatar ?? undefined,
		track,
		position: player.state.position,
		playing: player.state.status === "playing",
		queueEntries: player.queue
			.slice(Math.max(0, player.index + 1))
			.map((item) => item.track),
		onRemoteSync: (remoteTrack, remotePos, remotePlaying) => {
			if (track?.id !== remoteTrack.id) {
				player.append(remoteTrack, true);
				window.setTimeout(() => {
					player.controls.current?.seek(remotePos);
					if (!remotePlaying) player.controls.current?.pause();
				}, 700);
			} else {
				const drift = Math.abs(
					(player.controls.current?.position() ?? player.state.position) -
						remotePos,
				);
				if (drift > 2.2) player.controls.current?.seek(remotePos);
				if (remotePlaying && player.state.status === "paused") {
					player.controls.current?.resume();
				} else if (!remotePlaying && player.state.status === "playing") {
					player.controls.current?.pause();
				}
			}
		},
		onRemoteQueueAdd: (entry) => {
			if (!player.queue.some((q) => q.track.id === entry.id)) {
				player.append(entry, false);
			}
		},
	});

	useMediaSession(player);

	useEffect(() => {
		const refreshFromStore = () => {
			setSaved(readPreference("saved", []));
			setTheme(readPreference("theme", "auto"));
			setBackdrop(readPreference<BackdropMaterial>("backdrop", "mica"));
			setMesh(readPreference("mesh", true));
			setTransition(readPreference("transition", "automix"));
			setLyricPrefs({
				...DEFAULT_LYRIC_PREFS,
				...readPreference<Partial<LyricPrefs>>("lyrics-prefs", {}),
			});
			setSkipPromotions(readPreference("sponsorblock", true));
		};
		const stopListen = onProfileSync(refreshFromStore);
		const syncNow = () => {
			void pullLocalProfile(false).then((res) => {
				setSyncAvailable(res.available);
			});
		};
		syncNow();
		window.addEventListener("focus", syncNow);
		return () => {
			stopListen();
			window.removeEventListener("focus", syncNow);
		};
	}, []);

	const playing = player.state.status === "playing";
	const loadingAudio = player.state.status === "loading" && Boolean(track);
	const lastRecordedRef = useRef("");
	useEffect(() => {
		if (!playing || !track || track.kind !== "song") return;
		const token = `${player.current?.key ?? ""}:${track.id}`;
		if (lastRecordedRef.current === token) return;
		lastRecordedRef.current = token;
		setRecentPlays(recordListen(track));
	}, [playing, track, player.current?.key]);

	const tasteSeeds = useMemo(() => {
		const seen = new Set<string>();
		const list: Entry[] = [];
		for (const item of recentPlays) {
			if (item.entry.source === "youtube" && !seen.has(item.entry.id)) {
				seen.add(item.entry.id);
				list.push(item.entry);
			}
		}
		for (const item of saved) {
			if (item.source === "youtube" && !seen.has(item.id)) {
				seen.add(item.id);
				list.push(item);
			}
		}
		return list.slice(0, 8);
	}, [recentPlays, saved]);

	const homeSeed = tasteSeeds.length
		? tasteSeeds[tasteIndex % tasteSeeds.length]
		: undefined;
	const forYou = useCatalog(
		page === "home" && homeSeed
			? `next=${encodeURIComponent(homeSeed.id)}`
			: null,
	);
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
		remember("backdrop", backdrop);
		if (!isTauri()) {
			delete document.documentElement.dataset.desktop;
			return;
		}
		const mq = window.matchMedia("(prefers-color-scheme: dark)");
		const sync = () => {
			const dark = theme === "dark" || (theme === "auto" && mq.matches);
			void invoke<boolean>("set_window_backdrop", {
				dark,
				material: backdrop,
			})
				.then((applied) => {
					if (applied) document.documentElement.dataset.desktop = backdrop;
					else delete document.documentElement.dataset.desktop;
				})
				.catch(() => {
					delete document.documentElement.dataset.desktop;
				});
		};
		sync();
		mq.addEventListener("change", sync);
		return () => mq.removeEventListener("change", sync);
	}, [theme, backdrop]);

	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => setNotice(""), 3800);
		return () => clearTimeout(timer);
	}, [notice]);

	useEffect(() => {
		if (player.state.status !== "error") setDismissedError("");
	}, [player.state.status]);

	// Automatic Queue Recommendations (Autoplay): keep at least 5 upcoming tracks filled seamlessly without repeats
	useEffect(() => {
		if (!player.autoplay || !track || player.index < 0) return;
		const remaining = player.queue.length - 1 - player.index;
		if (remaining >= 5) return;
		const seedTrack =
			remaining === 0 && track.source === "youtube"
				? track
				: [...player.queue]
						.reverse()
						.find((item) => item.track.source === "youtube")?.track;
		if (!seedTrack) return;
		const seedKey = `${seedTrack.id}:${player.queue.length}`;
		if (autoSeedRef.current === seedKey) return;
		autoSeedRef.current = seedKey;
		const controller = new AbortController();
		const recentIds = new Set(recentPlays.slice(0, 30).map((r) => r.entry.id));
		void fetch(
			`${backend}/api/music?next=${encodeURIComponent(seedTrack.id)}`,
			{ signal: controller.signal },
		)
			.then((res) => (res.ok ? res.json() : null))
			.then((data: { entries?: Entry[] } | null) => {
				if (controller.signal.aborted) return;
				if (!data?.entries?.length) {
					if (autoSeedRef.current === seedKey) autoSeedRef.current = "";
					return;
				}
				player.appendAuto(data.entries, recentIds);
			})
			.catch(() => {
				if (autoSeedRef.current === seedKey) autoSeedRef.current = "";
			});
		return () => {
			controller.abort();
			if (autoSeedRef.current === seedKey) autoSeedRef.current = "";
		};
	}, [
		player.autoplay,
		player.index,
		player.queue,
		player.appendAuto,
		recentPlays,
		track,
	]);

	// Automatic background update check (desktop + web)
	useEffect(() => {
		if (!autoUpdate) return;
		let cancelled = false;
		const run = () => {
			void checkForUpdates((st) => {
				if (!cancelled) setUpdateStatus(st);
			}).then((st) => {
				if (!cancelled && st.state === "available") {
					setNotice(`Atualização disponível: ${st.version}`);
				}
			});
		};
		const initTimer = window.setTimeout(run, 4000);
		const interval = window.setInterval(run, 30 * 60 * 1000);
		return () => {
			cancelled = true;
			window.clearTimeout(initTimer);
			window.clearInterval(interval);
		};
	}, [autoUpdate]);

	function go(next: Page) {
		if (next === "lyrics" && track) {
			if (page !== "playing") setBeforePlaying(page);
			setNowLyrics(true);
			remember("now-lyrics", true);
			setPage("playing");
			window.scrollTo({ top: 0 });
			return;
		}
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
			if (jam.room) void jam.enqueueTrack(entry);
			setNotice(
				jam.room
					? `${entry.title} adicionada à fila da Jam.`
					: `${entry.title} adicionada à fila.`,
			);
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
		if (page !== "mix") {
			setShowLocal(true);
			go("library");
		}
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

	const featured = forYou.entries[0] ?? home.entries[0];
	const mixCandidates = useMemo(() => {
		const seen = new Set<string>();
		const out: Entry[] = [];
		const push = (item: Entry) => {
			if (item.kind !== "song" || seen.has(item.id)) return;
			seen.add(item.id);
			out.push(item);
		};
		for (const q of player.queue) push(q.track);
		for (const item of locals) push(item);
		for (const item of saved) push(locals.find((y) => y.id === item.id) ?? item);
		for (const item of home.entries) push(item);
		for (const sec of home.sections ?? []) {
			for (const item of sec.entries) push(item);
		}
		return out;
	}, [player.queue, locals, saved, home.entries, home.sections]);
	const activeError =
		player.state.message && player.state.message !== dismissedError
			? player.state.message
			: "";
	const toastText = notice || activeError;

	useEffect(() => {
		if (!nativeMix) return;
		const onMouseDown = (e: MouseEvent) => {
			if (e.button !== 0) return;
			const target = e.target as HTMLElement | null;
		if (!target?.closest(".window-bar, .now-chrome, .rail-head")) return;
			if (
				target.closest("button, input, select, a, label, summary, [role='button']")
			) {
				return;
			}
			if (e.detail === 2) {
				void invoke("window_toggle_maximize");
			} else {
				void invoke("window_start_drag");
			}
		};
		document.addEventListener("mousedown", onMouseDown);
		return () => document.removeEventListener("mousedown", onMouseDown);
	}, []);

	const windowControls = nativeMix ? (
		<div className="window-controls">
			<button
				type="button"
				className="win-btn"
				aria-label="Minimizar janela"
				onClick={() => void invoke("window_minimize")}
			>
				<Minus size={14} weight="bold" />
			</button>
			<button
				type="button"
				className="win-btn"
				aria-label="Maximizar ou restaurar janela"
				onClick={() => void invoke("window_toggle_maximize")}
			>
				<Square size={12} weight="bold" />
			</button>
			<button
				type="button"
				className="win-btn win-close"
				aria-label="Fechar janela"
				onClick={() => void invoke("window_close")}
			>
				<X size={14} weight="bold" />
			</button>
		</div>
	) : null;

	return (
		<div
			className={`studio ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${page === "playing" ? "is-playing" : ""}`}
			data-has-track={Boolean(track)}
			style={
				stageTheme
					? ({
							"--ambient-accent": stageTheme.glow,
							"--ambient-tint": stageTheme.tint,
							"--c1": stageTheme.palette[0],
							"--c2": stageTheme.palette[1],
							"--c3": stageTheme.palette[2],
							"--c4": stageTheme.palette[3],
						} as CSSProperties)
					: undefined
			}
		>
			{page !== "playing" && (
				<div className="app-ambient" aria-hidden="true">
					{(stageTheme?.blurThumb || stageTheme?.thumb) && (
						<img
							className="app-ambient-photo"
							alt=""
							src={stageTheme.blurThumb ?? stageTheme.thumb}
						/>
					)}
					<div className="app-ambient-orbs">
						<span className="ambient-orb orb-a" />
						<span className="ambient-orb orb-b" />
						<span className="ambient-orb orb-c" />
					</div>
					<div className="app-ambient-veil" />
				</div>
			)}

			{page !== "playing" && (
				<Navigation
					page={page}
					go={go}
					collapsed={sidebarCollapsed}
					onCollapse={() => {
						setSidebarCollapsed(!sidebarCollapsed);
						remember("sidebar-collapsed", !sidebarCollapsed);
					}}
				/>
			)}

			<div className="center">
				{page !== "playing" && windowControls && <div className="window-bar">{windowControls}</div>}

				<main data-page={page} className={`content ${page === "playing" ? "content-playing" : ""}`}>
					{page === "home" && (
						<>
							<PageHeading title="Início"><span className="edition-date">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</span></PageHeading>
							{featured && <Feature entry={featured} label={forYou.entries.length ? "Escolha para você" : "Em destaque"} open={() => open(featured)} />}
							{recentPlays.length > 0 && (
								<section className="home-shelf">
									<div className="section-heading">
										<h2>Tocar novamente</h2>
									</div>
									<Shelf
										entries={recentPlays.slice(0, 12).map((r) => r.entry)}
										onOpen={open}
									/>
								</section>
							)}
							{homeSeed && forYou.entries.length > 0 && (
								<section className="home-shelf">
									<div className="section-heading">
										<h2>
											Porque você ouviu{" "}
											{homeSeed.artist.split(/[,•]/)[0]?.trim() ||
												homeSeed.title}
										</h2>
										{tasteSeeds.length > 1 && (
											<button
												type="button"
												className="text-link"
												onClick={() => setTasteIndex((n) => n + 1)}
											>
												Variar
											</button>
										)}
									</div>
									<Shelf entries={forYou.entries} onOpen={open} />
								</section>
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
						</>
					)}

					{page === "search" && (
						<>
							<PageHeading title="Buscar" />
							<search>
								<form
									className="catalog-search"
									onSubmit={(e) => {
										e.preventDefault();
										setQuery(text.trim());
									}}
								>
									<MagnifyingGlass aria-hidden="true" />
									<input
										type="search"
										ref={search}
										aria-label="Buscar no YouTube Music"
										placeholder="Músicas, artistas e álbuns"
										value={text}
										onChange={(e) => setText(e.target.value)}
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
											<X />
										</button>
									)}
								</form>
							</search>
							{query && (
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
							</div>)}
							{!query ? (
								<BrowseGenres onSearch={exploreTerm} />
							) : (
								<>
									<CatalogState catalog={results} />
									{results.entries[0] && (
										<Feature
											entry={results.entries[0]}
											open={() => open(results.entries[0])}
										/>
									)}
									{results.entries.length > 0 && <><h2 className="list-title">{names[kind]}</h2>{kind === "song" ? <Rows entries={results.entries} actions={actions} /> : <Albums entries={results.entries} onOpen={open} />}</>}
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
										{detail.kind === "artist"
											? "ARTISTA"
											: detail.playlistId
												? "PLAYLIST"
												: "ÁLBUM"}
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
						<LibraryView saved={saved} locals={locals} local={showLocal} setLocal={setShowLocal} actions={actions} onImport={() => fileInput.current?.click()} onSearch={() => go("search")} />
					)}

					{page === "queue" && (
						<>
							<PageHeading title="Fila de reprodução">
								<div className="connection-actions">
									<button
										type="button"
										className={`pill ${player.autoplay ? "accent" : "quiet"}`}
										aria-pressed={player.autoplay}
										onClick={player.toggleAutoplay}
									>
										<InfinityIcon size={16} weight="bold" />
										{player.autoplay ? "Autoplay ligado" : "Autoplay desligado"}
									</button>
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
							</PageHeading>
							{!player.queue.length && <PlaybackEmpty onSearch={() => go("search")} />}
							{(() => {
								const curIdx = player.index;
								const nowItem = curIdx >= 0 ? player.queue[curIdx] : undefined;
								const upcoming =
									curIdx >= 0 ? player.queue.slice(curIdx + 1) : player.queue;
								const renderRow = (item: (typeof player.queue)[number]) => (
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
												<b>
													{item.track.title}
													{item.auto && (
														<span className="queue-auto-tag">Auto</span>
													)}
												</b>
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
								);
								return (
									<>
										{nowItem && (
											<>
												<h2 className="list-title">Tocando agora</h2>
												<ul className="songs">{renderRow(nowItem)}</ul>
											</>
										)}
										{upcoming.length > 0 && (
											<>
												<h2 className="list-title">A seguir</h2>
												<ul className="songs">{upcoming.map(renderRow)}</ul>
											</>
										)}
									</>
								);
							})()}
						</>
					)}

					{page === "lyrics" && (
						<>
							<PageHeading title="Letras" />
							<PlaybackEmpty lyrics onSearch={() => go("search")} />
						</>
					)}

					{page === "mix" && (
						<TransitionStudio
							candidates={mixCandidates}
							defaultA={track}
							defaultB={player.next?.track}
							onImportLocal={() => fileInput.current?.click()}
							onModelUpdated={() => setMixInfo(automixStats())}
							onNotice={setNotice}
						/>
					)}

					{page === "jam" && (
						<JamPanel
							jam={jam}
							currentTrack={track}
							onOpenKaraoke={() => {
								setNowLyrics(true);
								setKaraokeOpen(true);
								if (vocalLevel >= 0.99) setVocalLevel(0.18);
								go("playing");
							}}
							onNotice={setNotice}
						/>
					)}

					{page === "playing" && (
						<NowPlaying
							track={track}
							mesh={mesh}
							stageTheme={stageTheme}
							glow={glow ?? "#ab214c"}
							windowControls={windowControls}
							nowLyrics={nowLyrics}
							onToggleLyrics={() => {
								const next = !nowLyrics;
								setNowLyrics(next);
								remember("now-lyrics", next);
							}}
							onBack={() =>
								go(beforePlaying === "playing" ? "home" : beforePlaying)
							}
							onNavigate={go}
							saved={Boolean(track && savedIds.has(track.id))}
							onToggleSave={save}
							onAddToQueue={(entry) => actions.add(entry)}
							hasLastfm={Boolean(lastfm.account)}
							hasJamRoom={Boolean(jam.room)}
							transition={transition}
							mixLabel={
								lastMix
									? `Automix · ${MIX_STYLE_LABELS[lastMix.style]}`
									: undefined
							}
							position={player.state.position}
							duration={duration}
							playing={playing}
							loadingAudio={loadingAudio}
							canPrev={canPrev}
							canNext={canNext}
							queueCount={player.queue.length}
							shuffle={player.shuffle}
							repeat={player.repeat}
							onToggleShuffle={player.toggleShuffle}
							onCycleRepeat={player.cycleRepeat}
							onStep={player.step}
							onTogglePlay={player.toggle}
							onSeek={(sec) => player.controls.current?.seek(sec)}
							controls={player.controls}
							muted={muted}
							effectiveVolume={effectiveVolume}
							onToggleMute={toggleMute}
							onChangeVolume={updateVolume}
							lyricPrefs={lyricPrefs}
							karaokeOpen={karaokeOpen}
							vocalLevel={vocalLevel}
							onSetKaraokeOpen={setKaraokeOpen}
							onSetVocalLevel={setVocalLevel}
						/>
					)}
					{page === "lastfm" && (
						<div className="fm-page">
							<LastfmSettings integration={lastfm} onExplore={exploreTerm} />
							{lastfm.account && track?.artist && (
								<details className="fm-track">
									<summary>Sobre a faixa · {track.title}</summary>
									<LastfmTrack
										key={track.id}
										account={lastfm.account}
										track={track}
										search={exploreTerm}
									/>
								</details>
							)}
						</div>
					)}

					{page === "settings" && (
						<div className="settings-page">
							<PageHeading title="Ajustes" />

							<div className="segments settings-tabs">
								{(
									[
										["general", "Geral"],
										["lyrics", "Letras"],
										["accounts", "Contas"],
										["updates", "Atualizações"],
									] as const
								).map(([id, label]) => (
									<button
										key={id}
										type="button"
										aria-pressed={settingsTab === id}
										onClick={() => setSettingsTab(id)}
									>
										{label}
									</button>
								))}
							</div>

							{settingsTab === "general" && (
								<>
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
										{nativeMix && (
											<label className="setting">
												<span>
													Vidro da janela
													<small>Windows 11 DWM</small>
												</span>
												<select
													className="select-field"
													value={backdrop}
													onChange={(e) =>
														setBackdrop(e.target.value as BackdropMaterial)
													}
												>
													<option value="mica">Mica</option>
													<option value="acrylic">Acrylic</option>
													<option value="mica-alt">Mica Alt</option>
													<option value="none">Sólido</option>
												</select>
											</label>
										)}
										<label className="setting">
											<span>
												Fundo da capa
												<small>Capa desfocada no player</small>
											</span>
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
										<label className="setting">
											<span>
												Autoplay
												<small>Continua com faixas parecidas</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={player.autoplay}
												onChange={player.toggleAutoplay}
											/>
										</label>
										<label className="setting">
											<span>Transição</span>
											<select
												className="select-field"
												value={transition}
												onChange={(e) => {
													const mode = e.target.value as Transition;
													setTransition(mode);
													remember("transition", mode);
												}}
											>
												<option value="gapless">Sem intervalo</option>
												<option value="crossfade">Crossfade (4 s)</option>
												<option value="automix">Automix (IA)</option>
											</select>
										</label>
										{transition === "automix" && (
											<div className="automix-box">
												{lastMix && (
													<div className="connection-actions">
														<span>
															Última ({MIX_STYLE_LABELS[lastMix.style]} ·{" "}
															{lastMix.seconds}s)
														</span>
														<button
															type="button"
															className="chip"
															onClick={() => rateMix(1)}
														>
															Boa
														</button>
														<button
															type="button"
															className="chip"
															onClick={() => rateMix(0)}
														>
															Ruim
														</button>
													</div>
												)}
												<div className="connection-actions">
													<button
														type="button"
														className="pill accent"
														onClick={() => go("mix")}
													>
														<Faders size={16} /> Transition Studio
													</button>
												</div>
												<details className="settings-advanced">
													<summary>
														Modelo IA ({mixInfo.votes} avaliações)
													</summary>
													<div className="connection-actions">
														<button
															type="button"
															className="pill"
															onClick={() => weightsInput.current?.click()}
														>
															Importar pesos
														</button>
														<button
															type="button"
															className="pill quiet"
															onClick={() => {
																exportWeights();
																setNotice("Pesos exportados.");
															}}
														>
															Exportar pesos
														</button>
														<button
															type="button"
															className="pill quiet"
															disabled={mixInfo.votes === 0}
															onClick={() => {
																if (exportVotesDataset())
																	setNotice("Dataset exportado.");
															}}
														>
															Dataset Colab
														</button>
														{mixInfo.custom && (
															<button
																type="button"
																className="text-link"
																onClick={() => {
																	resetWeights();
																	setMixInfo(automixStats());
																	setNotice("Pesos restaurados.");
																}}
															>
																Restaurar
															</button>
														)}
													</div>
												</details>
												<input
													ref={weightsInput}
													type="file"
													hidden
													accept="application/json,.json"
													onChange={(e) => {
														const file = e.target.files?.[0];
														e.target.value = "";
														if (!file) return;
														void file.text().then((content) => {
															if (importWeights(content)) {
																setMixInfo(automixStats());
																setNotice("Pesos importados.");
															} else {
																setNotice("JSON inválido.");
															}
														});
													}}
												/>
											</div>
										)}
										<label className="setting">
											<span>
												SponsorBlock
												<small>Pula trechos sem música</small>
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
										{skipPromotions && (
											<details className="settings-advanced">
												<summary>
													Categorias ({sponsorCategories.length} ativas)
												</summary>
												<div className="connection-chips">
													{SPONSOR_CATEGORIES.map((category) => {
														const active = sponsorCategories.includes(category);
														return (
															<button
																key={category}
																type="button"
																className="chip"
																aria-pressed={active}
																onClick={() => toggleSponsorCategory(category)}
															>
																{SPONSOR_CATEGORY_LABELS[category]}
															</button>
														);
													})}
												</div>
											</details>
										)}
									</section>
								</>
							)}

							{settingsTab === "lyrics" && (
								<section className="settings-card">
									<h3>Sincronização</h3>
										<label className="setting">
											<span>Letras em tempo real</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.enabled}
												onChange={(e) =>
													patchLyricPrefs({ enabled: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>Tradução</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.translation}
												onChange={(e) =>
													patchLyricPrefs({ translation: e.target.checked })
												}
											/>
										</label>
										{lyricPrefs.translation && (
											<>
												<label className="setting">
													<span>Idioma principal</span>
													<select
														className="select-field"
														value={lyricPrefs.translationLang}
														onChange={(e) =>
															patchLyricPrefs({
																translationLang: e.target.value,
															})
														}
													>
														<option value="pt">Português</option>
														<option value="en">Inglês</option>
														<option value="es">Espanhol</option>
													</select>
												</label>
												<label className="setting">
													<span>Idioma secundário</span>
													<select
														className="select-field"
														value={lyricPrefs.secondaryTranslation}
														onChange={(e) =>
															patchLyricPrefs({
																secondaryTranslation: e.target.value,
															})
														}
													>
														<option value="">Desligado</option>
														<option value="pt">Português</option>
														<option value="en">Inglês</option>
														<option value="es">Espanhol</option>
													</select>
												</label>
											</>
										)}
										<label className="setting">
											<span>
												Romanização
												<small>Pronúncia para letras não latinas.</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.romanization}
												onChange={(e) =>
													patchLyricPrefs({ romanization: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>
												Vocais de apoio
												<small>Linhas de backing vocal.</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.backingVocals}
												onChange={(e) =>
													patchLyricPrefs({ backingVocals: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>
												Reduzir movimento
												<small>Destaque por linha inteira</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.reducedMotion}
												onChange={(e) =>
													patchLyricPrefs({ reducedMotion: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>
												Adiantar 0,35 s
												<small>Antecipa a próxima linha</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.leadTime}
												onChange={(e) =>
													patchLyricPrefs({ leadTime: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>
												Modo foco
												<small>Isola o verso atual</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.focusMode}
												onChange={(e) =>
													patchLyricPrefs({ focusMode: e.target.checked })
												}
											/>
										</label>
										<label className="setting">
											<span>
												Repetições
												<small>Marca versos seguidos com 2×, 3×</small>
											</span>
											<input
												type="checkbox"
												className="switch"
												checked={lyricPrefs.repeatCount}
												onChange={(e) =>
													patchLyricPrefs({ repeatCount: e.target.checked })
												}
											/>
										</label>
								</section>
							)}

							{settingsTab === "accounts" && (
								<>
									<section className="settings-card">
										<div className="account-head">
											<div className="account-identity">
												<div>
													<div className="account-title-row">
														<h3>Last.fm</h3>
														<span
															className={`status-pill ${lastfm.account ? "is-live" : ""}`}
														>
															<span
																className="status-dot"
																aria-hidden="true"
															/>
															{lastfm.account
																? `@${lastfm.account.user}`
																: "Desconectado"}
														</span>
													</div>
													<p className="account-sub">
														{lastfm.account
															? "Scrobbles e histórico ativos."
															: "Conecte para registrar suas músicas."}
													</p>
												</div>
											</div>
											<button
												type="button"
												className={`pill ${lastfm.account ? "" : "accent"}`}
												onClick={() => go("lastfm")}
											>
												{lastfm.account ? "Abrir perfil" : "Conectar"}
											</button>
										</div>
									</section>
									<DiscordSettings presence={discord} />
									<section className="settings-card">
										<div className="account-head">
											<div className="account-identity">
												<div>
													<div className="account-title-row">
														<h3>Sincronização</h3>
														<span
															className={`status-pill ${syncAvailable ? "is-live" : ""}`}
														>
															<span
																className="status-dot"
																aria-hidden="true"
															/>
															{syncAvailable ? "Automática" : "Manual"}
														</span>
													</div>
													<p className="account-sub">
														{syncAvailable
															? "Navegador ↔ App Windows neste PC."
															: "Transfira preferências com chave HEARD1."}
													</p>
												</div>
											</div>
											{syncAvailable && (
												<button
													type="button"
													className="pill"
													onClick={() => {
														void pullLocalProfile(true).then((res) => {
															setNotice(
																res.changed
																	? "Perfil atualizado."
																	: "Já sincronizado.",
															);
														});
													}}
												>
													Sincronizar
												</button>
											)}
										</div>
										<details className="settings-advanced">
											<summary>Transferir para outro dispositivo</summary>
											<label className="setting">
												<span>
													Incluir sessão do Last.fm
													<small>Apenas para dispositivos seus</small>
												</span>
												<input
													type="checkbox"
													className="switch"
													checked={includeLastfmCode}
													onChange={(e) =>
														setIncludeLastfmCode(e.target.checked)
													}
												/>
											</label>
											<div className="connection-actions">
												<button
													type="button"
													className="pill"
													onClick={() => {
														const code = exportProfileCode(includeLastfmCode);
														void navigator.clipboard
															?.writeText(code)
															.then(() => setNotice("Chave copiada."))
															.catch(() => setSyncCode(code));
													}}
												>
													Copiar chave
												</button>
												<input
													className="field"
													type="text"
													placeholder="Colar chave HEARD1:..."
													value={syncCode}
													onChange={(e) => setSyncCode(e.target.value)}
												/>
												<button
													type="button"
													className="pill accent"
													disabled={!syncCode.trim()}
													onClick={() => {
														if (importProfileCode(syncCode)) {
															setSyncCode("");
															setNotice("Perfil importado.");
														} else {
															setNotice("Chave inválida.");
														}
													}}
												>
													Importar
												</button>
											</div>
										</details>
									</section>
								</>
							)}

							{settingsTab === "updates" && (
								<section className="settings-card">
									<div className="account-head">
										<div className="account-identity">
											<div>
												<div className="account-title-row">
													<h3>Heard v{APP_VERSION}</h3>
													<span className="status-pill">
														{nativeMix ? "Windows" : "Web"}
													</span>
												</div>
												<p className="account-sub">
													{updateStatus.state === "up-to-date"
														? "Tudo atualizado."
														: updateStatus.state === "available"
															? `Versão ${updateStatus.version} disponível.`
															: updateStatus.state === "error"
																? updateStatus.message
																: "Atualizações automáticas."}
												</p>
											</div>
										</div>
										<button
											type="button"
											className="pill"
											disabled={
												updateStatus.state === "checking" ||
												updateStatus.state === "downloading"
											}
											onClick={() => {
												void checkForUpdates(setUpdateStatus);
											}}
										>
											{updateStatus.state === "checking"
												? "Verificando…"
												: "Verificar"}
										</button>
									</div>
									<label className="setting">
										<span>Verificar automaticamente</span>
										<input
											type="checkbox"
											className="switch"
											checked={autoUpdate}
											onChange={(e) => {
												setAutoUpdate(e.target.checked);
												remember("auto-update", e.target.checked);
											}}
										/>
									</label>
									{updateStatus.state === "available" && (
										<div className="connection-actions">
											{updateStatus.install ? (
												<button
													type="button"
													className="pill accent"
													onClick={() => void updateStatus.install?.()}
												>
													Atualizar agora
												</button>
											) : updateStatus.url ? (
												<button
													type="button"
													className="pill accent"
													onClick={() => {
														if (updateStatus.url) {
															void openExternalUrl(updateStatus.url);
														}
													}}
												>
													Baixar {updateStatus.version}
												</button>
											) : null}
										</div>
									)}
									{updateStatus.state === "downloading" && (
										<p className="settings-note">
											Baixando atualização
											{typeof updateStatus.progress === "number"
												? ` (${updateStatus.progress}%)`
												: "…"}
										</p>
									)}
								</section>
							)}
						</div>
					)}
				</main>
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

			{player.current && track && (
				<AudioDeck
					itemKey={player.current.key}
					onMix={(mix) => {
						setLastMix(mix);
						setNotice(
							`Automix · ${MIX_STYLE_LABELS[mix.style]} (${Math.round(mix.bpm_a)}→${Math.round(mix.bpm_b)} BPM · ${mix.seconds}s)`,
						);
					}}
					next={player.next}
					transition={transition}
					onAdvance={player.advance}
					track={track}
					controls={player.controls}
					onEvent={player.onEvent}
					onNotice={setNotice}
					volume={effectiveVolume}
					vocalLevel={vocalLevel}
					skipPromotions={skipPromotions}
					sponsorCategories={sponsorCategories}
				/>
			)}

			{page !== "playing" && track && (
				<PlayerBar
					track={track}
					page={page}
					playing={playing}
					loadingAudio={loadingAudio}
					position={player.state.position}
					duration={duration}
					canPrev={canPrev}
					canNext={canNext}
					queueCount={player.queue.length}
					muted={muted}
					effectiveVolume={effectiveVolume}
					onOpenStage={() => go("playing")}
					onOpenLyrics={() => {
						setNowLyrics(true);
						remember("now-lyrics", true);
						go("playing");
					}}
					onOpenQueue={() => go("queue")}
					onStep={player.step}
					onTogglePlay={player.toggle}
					onSeek={(sec) => player.controls.current?.seek(sec)}
					onToggleMute={toggleMute}
					onChangeVolume={updateVolume}
				/>
			)}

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
