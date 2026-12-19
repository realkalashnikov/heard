import { invoke, isTauri } from "@tauri-apps/api/core";
import {
	useCallback,
	useLayoutEffect,
	useEffect,
	useMemo,
	useRef,
	useState,
	type CSSProperties,
} from "react";
import { Minus, Playlist, Square, X } from "./icons";
import { clock, type Entry } from "../packages/core/src/catalog";
import {
	DEFAULT_LYRIC_PREFS,
	type LyricPrefs,
} from "../packages/core/src/lyrics";
import {
	DEFAULT_SPONSOR_CATEGORIES,
	SPONSOR_CATEGORIES,
	type SponsorCategory,
} from "../packages/core/src/sponsorblock";
import { useArtworkTheme } from "./artwork";
import { useAmbientMotion } from './ambient-motion';
import {
	importFile,
	type ImportedPlaylist,
	importedPlaylists,
	linkedFileId,
	localLibrary,
	type PlayRecord,
	readPreference,
	readRecentPlays,
	recordListen,
	remember,
	unlinkFile,
	writePlaylist,
} from "./library";
import { EmptyState, LibraryView, PageHeading } from "./browse";
import { IntegrationsView } from "./integrations";
import { CollectionView, HomeView, PlaylistView, SearchView } from "./listen-pages";
import { LyricsPage } from "./lyrics-page";
import { Navigation } from "./navigation";
import { NowPlaying } from "./now-playing";
import { PlayerBar } from "./player-bar";
import { YouTubePlayer } from "./youtube-player";
import { QueueView } from "./queue-view";
import { type MainPage, type Route, routeHref, useRoute } from "./routes";
import { onProfileSync, pullLocalProfile } from "./sync";
import {
	automixStats,
	selectMixProfile,
	checkMixParity,
	voteMix,
} from "./automix";
import { followCommunity } from "./mix-community";
import { MixFeedback, type MixReceipt } from './mix-feedback';
import { MixHistory, useMixMemory } from './mix-memory';
import type { Transition } from "./transition";
import { useLastfm } from "./lastfm";
import { useHeardAccount } from "./account";
import { useMediaSession } from "./media-session";
import { backend, useCatalog } from "./music";
import { AudioDeck, useQueue } from "./playback";
import { windowsDownloadForStreamError } from "./stream-failure";
import { useDiscord } from "./presence";
import { useJam } from "./jam";
import { fm } from "./scrobbles";
import { TransitionStudio } from "./studio-mix";
import { type BackdropMaterial, SettingsView, useUpdatePreferences } from "./settings";
import "./studio.css";
import "./stage.css";
import "./integrations.css";

const desktopWindow = isTauri() && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
	&& !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const windowsBackdrop = desktopWindow && /Windows/i.test(navigator.userAgent);

export function Studio() {
	const { route, navigate, back } = useRoute();
	const { page } = route;
	const isStage = page === "playing" || page === "lyrics";
	const closeStage = useCallback(() => back({ page: "home" }), [back]);
	const text = route.page === "search" ? route.query : "";
	const query = text.trim();
	const kind = route.page === "search" ? route.kind : "song";
	const [lastSearch, setLastSearch] = useState<Extract<Route, { page: "search" }>>({ page: "search", query: text, kind });
	const [detailHint, setDetailHint] = useState<Entry>();
	const [searchHistory, setSearchHistory] = useState(() => readPreference<string[]>("search-history", []));
	const [locals, setLocals] = useState<Entry[]>([]);
	const [playlists, setPlaylists] = useState<ImportedPlaylist[]>([]);
	const [showLocal, setShowLocal] = useState(route.page === "library" && route.local);
	const [playlistState, setPlaylistState] = useState<"loading" | "ready" | "error">("loading");
	const [recentPlays, setRecentPlays] = useState<PlayRecord[]>(() =>
		readRecentPlays(),
	);
	const [tasteIndex, setTasteIndex] = useState(0);
	const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
		readPreference("sidebar-collapsed", false),
	);
	const [lyricsChoice, setLyricsChoice] = useState(() =>
		readPreference<boolean | null>("now-lyrics", null),
	);
	const [wideStage, setWideStage] = useState(() => matchMedia("(min-width: 901px)").matches);
	useEffect(() => {
		const wide = matchMedia("(min-width: 901px)");
		const resize = () => setWideStage(wide.matches);
		wide.addEventListener("change", resize);
		return () => wide.removeEventListener("change", resize);
	}, []);
	const [lyricPrefs, setLyricPrefs] = useState<LyricPrefs>(() => ({
		...DEFAULT_LYRIC_PREFS,
		...readPreference<Partial<LyricPrefs>>("lyrics-prefs", {}),
	}));
	const nowLyrics = lyricsChoice ?? (wideStage && lyricPrefs.enabled);
	const [vocalLevel, setVocalLevel] = useState(() => {
		const level = readPreference("vocals", 1);
		return Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 1;
	});
	const [syncAvailable, setSyncAvailable] = useState<boolean | null>(null);
	const autoSeedRef = useRef("");

	function patchLyricPrefs(patch: Partial<LyricPrefs>) {
		setLyricPrefs((prev) => {
			const next = { ...prev, ...patch };
			remember("lyrics-prefs", next);
			return next;
		});
	}
	function changeVocals(level: number) {
		player.controls.current?.vocals(level);
		setVocalLevel(level);
		remember("vocals", level);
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
	const account = useHeardAccount();
	const [guestSaved, setGuestSaved] = useState<Entry[]>(() =>
		readPreference("saved", []),
	);
	const saved = account.signedIn ? account.favorites : guestSaved;
	const [theme, setTheme] = useState(() => readPreference("theme", "auto"));
	const [backdrop, setBackdrop] = useState<BackdropMaterial>(() =>
		readPreference<BackdropMaterial>("backdrop", "mica"),
	);
	const [mesh, setMesh] = useState(() => readPreference("mesh", true));
	const [volume, setVolume] = useState(() => readPreference("volume", 75));
	const [muted, setMuted] = useState(false);
	const [notice, setNotice] = useState("");
	const updates = useUpdatePreferences(setNotice);
	const [postponed, postpone] = useState('');
	const [dismissedError, setDismissedError] = useState("");
	const fileInput = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);

	const player = useQueue();
	const currentPlayer = useRef(player);
	currentPlayer.current = player;
	const bindingInput = useRef<HTMLInputElement>(null);
	const bindingTarget = useRef<typeof player.current | undefined>(undefined);
	const bindingBusy = useRef(false);
	const owner = account.signedIn ? account.id : 'guest';
	const memory = useMixMemory(owner);
	const [lastHandoff, setLastHandoff] = useState<{owner?:string; message:string}>();
	const [receipt, setReceipt] = useState<MixReceipt | null>(null);
	const lastMix = receipt?.owner === owner ? receipt?.mix ?? null : null;
	const [mixInfo, setMixInfo] = useState(() => automixStats());
	useLayoutEffect(() => {
		selectMixProfile(owner, memory.options.learn);
		setMixInfo(automixStats());
	}, [owner, memory.options.learn]);
	useEffect(() => followCommunity(checkMixParity, () => setMixInfo(automixStats())), []);
	function rateMix(rating: 0 | 1, row = receipt) {
		if (!row || row.owner !== owner) return;
		const sample = row.mix;
		const existing = memory.rows.find(r => r.id === row.id);
		if (!existing || existing.rating === rating) return;
		memory.change(row.id, { rating, reason: undefined });
		if (row.id === receipt?.id) setReceipt(null);
		void voteMix(sample, rating, row.id, existing.rating !== undefined)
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
	const linkedFile = track?.source === 'youtube' && Boolean(linkedFileId(track.id));
	const atmos = player.state.audioFormat === 'ec3-joc' ? player.state.spatialOutput ?? 'unknown' : undefined;
	const localById = useMemo(() => new Map(locals.map((entry) => [entry.id, entry])), [locals]);
	const currentTrack = track && (localById.get(track.id) ?? track);
	const upcoming = player.next;
	const outgoing = player.mix?.from.track;
	const stageTheme = useArtworkTheme(currentTrack?.cover);
	const glow = stageTheme?.glow;
	const collection = useCatalog(route.page === "detail"
		? new URLSearchParams({ id: route.id, kind: route.kind }).toString() : null);
	const detail = route.page === "detail" ? collection.collection
		?? (detailHint?.id === route.id && detailHint.kind === route.kind ? detailHint : undefined)
		?? {
			id: route.id, kind: route.kind, artist: collection.entries[0]?.artist ?? "", source: "youtube" as const, seconds: 0,
			title: route.kind === "artist" ? collection.entries[0]?.artist || "Artista" : collection.entries[0]?.album || "Álbum",
			cover: route.kind === "album" ? collection.entries[0]?.cover : undefined,
			playlistId: route.kind === "album" && route.id.startsWith("VL") ? route.id : undefined,
		} : undefined;
	const lastfm = useLastfm(player.current?.key, track, player.state);
	const [confirmedSearch, setConfirmedSearch] = useState('');
	const [jamInfo, setJamInfo] = useState({ jamCount: 0, jamHost: false });
	useEffect(() => { if (page !== 'search') setConfirmedSearch(''); }, [page]);
	const discord = useDiscord(player.current?.key, track, player.state, {
		...jamInfo,
		confirmedSearch: confirmedSearch === query ? query : undefined,
		mixingFrom: player.mix?.from.track.title,
		page: page === "playlist" ? "library" : page === "playing" && nowLyrics ? "lyrics" : page,
		karaokeActive: !player.official && !atmos && vocalLevel < 0.85,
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
				if (remotePlaying && player.state.status === "paused" && !player.state.needsGesture) {
					player.controls.current?.resume();
				} else if (!remotePlaying && (player.state.status === "playing" || player.state.status === "loading" || player.state.needsGesture)) {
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

	const jamCount = jam.room?.members.length ?? 0;
	useEffect(() => { setJamInfo({ jamCount, jamHost: jam.isHost }); }, [jamCount, jam.isHost]);
	useMediaSession(player);

	useEffect(() => {
		const refreshFromStore = () => {
			setGuestSaved(readPreference("saved", []));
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
	const home = useCatalog(page === "home" || page === "mix" ? "home" : null);
	const results = useCatalog(
		query ? new URLSearchParams({ q: query, kind }).toString() : null,
		450,
	);
	const savedEntries = useMemo(() => {
		return saved.map((entry) => localById.get(entry.id) ?? entry);
	}, [localById, saved]);
	const savedIds = new Set(saved.map((x) => x.id));
	const imported = route.page === "playlist" ? playlists.find(({ id }) => id === route.id) : undefined;
	const playlist = useMemo(() => imported && { ...imported, entries: imported.entries.map(entry => localById.get(entry.id) ?? entry) }, [imported, localById]);
	const effectiveVolume = muted ? 0 : volume;
	const duration = player.state.duration || track?.seconds || 0;
	const canPrev =
		player.queue.length > 0 &&
		(Boolean(player.previous) || player.state.position > 3);
	const canNext =
		player.queue.length > 0 &&
		(player.index + 1 < player.queue.length ||
			player.repeat === "all" ||
			(player.shuffle && player.queue.length > 1));

	useEffect(() => {
		void localLibrary()
			.then(setLocals)
			.catch(() => setNotice("Armazenamento local indisponível."));
		void importedPlaylists().then((items) => {
			setPlaylists(items);
			setPlaylistState("ready");
		}).catch(() => {
			setPlaylistState("error");
			setNotice("Não foi possível ler as playlists neste dispositivo.");
		});
	}, []);

	useEffect(() => {
		if (route.page === "search") setLastSearch(route);
		if (route.page === "library") setShowLocal(route.local);
	}, [route]);

	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		remember("theme", theme);
	}, [theme]);

	useEffect(() => {
		remember("backdrop", backdrop);
		if (!windowsBackdrop) {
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
		const timer = setTimeout(() => setNotice(""), 8000);
		return () => clearTimeout(timer);
	}, [notice]);

	useEffect(() => {
		if (player.state.status !== "error") setDismissedError("");
	}, [player.state.status]);

	// Automatic Queue Recommendations (always on): keep at least 5 upcoming tracks filled seamlessly without repeats
	useEffect(() => {
		if (!track || player.index < 0) return;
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
		player.index,
		player.queue,
		player.appendAuto,
		recentPlays,
		track,
	]);

	function destination(next: MainPage): Route {
		if (next === "search") return lastSearch;
		if (next === "library") return { page: "library", local: showLocal };
		if (next === "settings") return route.page === "settings" ? route : { page: "settings", tab: "general" };
		return { page: next };
	}

	function go(next: MainPage) {
		navigate(destination(next));
		if (next === "search") requestAnimationFrame(() => search.current?.focus());
	}

	function openPlaylist(item: ImportedPlaylist) {
		navigate({ page: "playlist", id: item.id });
	}

	function addAll(entries: Entry[]) {
		player.enqueue(entries);
		setNotice(`${entries.length} ${entries.length === 1 ? "faixa adicionada" : "faixas adicionadas"} à fila.`);
	}

	function open(entry: Entry) {
		if (page === 'search' && results.entries.includes(entry)) setConfirmedSearch(query);
		if (entry.kind === "song") {
			player.append(entry, true);
			return;
		}
		setDetailHint(entry);
		navigate({ page: "detail", kind: entry.kind, id: entry.id });
	}

	function exploreTerm(term: string) {
		submitSearch(term, "song");
		requestAnimationFrame(() => search.current?.focus());
	}

	function submitSearch(value: string, resultKind = kind) {
		const term = value.trim().slice(0, 180);
		if (page === 'search') setConfirmedSearch(term);
		navigate({ page: "search", query: term, kind: resultKind }, { scroll: page !== "search" });
		if (!term || searchHistory[0] === term) return;
		const comparable = term.toLocaleLowerCase("pt-BR");
		const next = [term, ...searchHistory.filter((item) => item.toLocaleLowerCase("pt-BR") !== comparable)].slice(0, 8);
		setSearchHistory(next);
		remember("search-history", next);
	}

	async function save(entry: Entry) {
		let action: 'love' | 'unlove' = savedIds.has(entry.id) ? 'unlove' : 'love';
		if (account.signedIn) {
			const result = await account.favorite(entry).catch(error => setNotice(error.message));
			if (!result) return;
			action = result;
		} else {
			const list = action === 'unlove' ? saved.filter((x) => x.id !== entry.id) : [entry, ...saved];
			remember('saved', list.map(x => x.source === 'local' ? { ...x, cover: undefined } : x));
			setGuestSaved(list);
		}
		if (lastfm.account && entry.artist)
			void fm(
				{
					action,
					track: entry.title,
					artist: entry.artist,
				},
				lastfm.account,
			).catch(() =>
				setNotice(
					"Favoritas atualizadas no Heard. Last.fm não confirmou a alteração.",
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
			navigate({ page: "library", local: true });
		}
	}

	function chooseRecording() {
		if (bindingBusy.current || !player.current) return;
		bindingTarget.current = player.current;
		bindingInput.current?.click();
	}

	async function bindRecording(file?: File) {
		const target = bindingTarget.current;
		bindingTarget.current = undefined;
		if (!target || !file || bindingBusy.current) return;
		bindingBusy.current = true;
		try {
			const entry = await importFile(file, target.track);
			setLocals(prior => [entry, ...prior]);
			const active = currentPlayer.current;
			if (active.current?.key === target.key) active.retryAudio();
			setNotice(`Arquivo vinculado a ${target.track.title} neste dispositivo.`);
		} catch (error) {
			setNotice(error instanceof Error ? error.message : 'Não foi possível vincular o arquivo.');
		} finally { bindingBusy.current = false; }
	}

	function returnToStream() {
		if (!track || bindingBusy.current) return;
		try {
			unlinkFile(track.id);
			player.retryAudio();
		} catch { setNotice('Não foi possível remover o vínculo neste dispositivo.'); }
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
		for (const item of savedEntries) push(item);
		for (const item of home.entries) push(item);
		for (const sec of home.sections ?? []) {
			for (const item of sec.entries) push(item);
		}
		return out;
	}, [player.queue, locals, savedEntries, home.entries, home.sections]);
	const activeError =
		player.state.message && player.state.message !== dismissedError
			? player.state.message
			: "";
	const toastText = notice || activeError;
	const windowsDownload = !notice && !isTauri() && track?.source === "youtube"
		? windowsDownloadForStreamError(activeError, navigator.userAgent) : null;

	useEffect(() => {
		if (!desktopWindow) return;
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

	const windowControls = desktopWindow ? (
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
	const chrome = { windowControls, onBack: closeStage };
	const ambientMotion = useAmbientMotion(track, playing && !player.official, isStage, mesh);

	return (
		<div
			className={`studio ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${isStage ? "is-stage" : ""}`}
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
			{!isStage && mesh && (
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

			{!isStage && (
				<Navigation
					page={page}
					go={go}
					href={(next) => routeHref(destination(next))}
					collapsed={sidebarCollapsed}
					onCollapse={() => {
						setSidebarCollapsed(!sidebarCollapsed);
						remember("sidebar-collapsed", !sidebarCollapsed);
					}}
				/>
			)}

			<div className="center">
				{!isStage && windowControls && <div className="window-bar">{windowControls}</div>}

				<main data-page={page} className={`content ${isStage ? "content-stage" : ""}`}>
					{page === "home" && (
						<HomeView home={home} recommendations={forYou} seed={homeSeed} canVary={tasteSeeds.length > 1}
							recent={recentPlays} saved={savedEntries} onOpen={open} onExplore={exploreTerm}
							onVary={() => setTasteIndex((index) => index + 1)} onLibrary={() => navigate({ page: "library", local: false })} />
					)}

					{page === "search" && (
						<SearchView field={search} text={text} query={query} kind={kind} results={results} recent={searchHistory} actions={actions}
							onText={(query) => { setConfirmedSearch(''); navigate({ page: "search", query, kind }, { replace: true, scroll: false }); }}
							onKind={(kind) => navigate({ page: "search", query: text, kind }, { scroll: false })}
							onSubmit={submitSearch} onExplore={exploreTerm}
							onClearRecent={() => { setSearchHistory([]); remember("search-history", []); }} />
					)}

					{detail && (
						<CollectionView entry={detail} collection={collection} actions={actions} onBack={() => back({ page: "home" })}
							onPlay={player.replaceQueue} onAddAll={addAll} />
					)}

					{route.page === "library" && (
						<LibraryView saved={savedEntries} locals={locals} playlists={playlists} local={route.local} actions={actions}
							setLocal={(local) => navigate({ page: "library", local }, { scroll: false })}
							onImport={() => fileInput.current?.click()} onSearch={() => go("search")} onImportPlaylist={() => go("spotify")} onOpenPlaylist={openPlaylist} />
					)}

					{page === "playlist" && (playlist ? (
						<PlaylistView key={playlist.id} playlist={playlist} actions={actions} onBack={() => go("library")} onPlay={player.replaceQueue} onAddAll={addAll}
							onRemove={async (id) => {
								await writePlaylist(id);
								setPlaylists((previous) => previous.filter((item) => item.id !== id));
								if (location.pathname + location.search === routeHref({ page: "playlist", id })) {
									navigate(destination("library"), { replace: true });
								}
								setNotice("Playlist removida.");
							}} />
					) : (
						<>
							<PageHeading title="Playlist" />
							{playlistState === "loading" ? <output className="notice">Carregando playlist…</output> : (
								<EmptyState icon={Playlist} title="Playlist indisponível" description={playlistState === "error"
									? "Não foi possível abrir a biblioteca neste dispositivo."
									: "Esta playlist precisa estar salva na Biblioteca deste dispositivo."}>
									<button type="button" className="pill" onClick={() => go("library")}>Abrir Biblioteca</button>
								</EmptyState>
							)}
						</>
					))}

					{page === "queue" && (
						<QueueView queue={player.queue} index={player.index}
							onClear={player.clear} onSelect={player.select} onRemove={player.remove} onSearch={() => go("search")} />
					)}

					{page === "lyrics" && (
						<LyricsPage track={currentTrack} chrome={chrome} mesh={mesh} theme={stageTheme}
							position={player.state.position} controls={player.controls} playing={playing} prefs={lyricPrefs}
							onSeek={(seconds) => player.controls.current?.seek(seconds)} onSearch={() => go("search")} onSettings={() => navigate({ page: "settings", tab: "lyrics" })} />
					)}

					{page === "mix" && (
						<TransitionStudio
							key={owner}
							taste={memory.taste} stats={mixInfo} learning={memory.options.learn}
							lastHandoff={lastHandoff?.owner === owner ? lastHandoff?.message : undefined}
							mode={player.official ? 'video' : transition}
							onEnable={() => { setTransition('automix'); remember('transition', 'automix'); }}
							candidates={mixCandidates}
							defaultA={track}
							defaultB={player.next?.track}
							onImportLocal={() => fileInput.current?.click()}
							onModelUpdated={() => setMixInfo(automixStats())}
							onNotice={setNotice}
							volume={effectiveVolume / 100}
							onAudition={() => player.controls.current?.pause()}
						/>
					)}

					{(page === "jam" || page === "lastfm" || page === "discord" || page === "spotify") && (
						<IntegrationsView
							key={page}
							page={page}
							jam={jam}
							lastfm={lastfm}
							discord={discord}
							track={currentTrack}
							onExplore={exploreTerm}
							onOpenPlaylist={openPlaylist}
							onPlayPlaylist={player.replaceQueue}
							onSavePlaylist={async (item) => {
								await writePlaylist(item);
								setPlaylists((previous) => [item, ...previous.filter((playlist) => playlist.id !== item.id)]);
							}}
							onKaraoke={() => {
								setLyricsChoice(true);
								if (vocalLevel === 1) changeVocals(0.18);
								go("playing");
							}}
							onNotice={setNotice}
						/>
					)}

					{page === "playing" && (
						<NowPlaying
							current={player.current && currentTrack ? { ...player.current, track: currentTrack } : undefined}
							next={upcoming && { ...upcoming, track: localById.get(upcoming.track.id) ?? upcoming.track }}
							previousTrack={outgoing && localById.get(outgoing.id)}
							mesh={mesh}
							stageTheme={stageTheme}
							glow={glow ?? "#ab214c"}
							chrome={chrome}
							nowLyrics={nowLyrics}
							onToggleLyrics={() => {
								const next = !nowLyrics;
								setLyricsChoice(next);
								remember("now-lyrics", next);
							}}
							onNavigate={go}
							onCredit={navigate}
							saved={Boolean(track && savedIds.has(track.id))}
							onToggleSave={save}
							onAddToQueue={(entry) => actions.add(entry)}
							hasLastfm={Boolean(lastfm.account)}
							hasJamRoom={Boolean(jam.room)}
							official={Boolean(player.official)}
							atmos={atmos} linkedFile={linkedFile} onChooseFile={chooseRecording} onUnlinkFile={returnToStream}
							mix={player.mix}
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
							vocalLevel={vocalLevel}
							onSetVocalLevel={changeVocals}
						/>
					)}

					{route.page === "settings" && (
						<SettingsView
							tab={route.tab}
							account={account}
							onTab={(tab) => navigate({ page: "settings", tab }, { scroll: false })}
							appearance={{
								theme, onTheme: setTheme, backdrop, onBackdrop: setBackdrop,
								mesh, ...ambientMotion, showBackdrop: windowsBackdrop,
								onMesh: (enabled) => { setMesh(enabled); remember("mesh", enabled); },
							}}
							playback={{
								transition,
								onTransition: (mode) => { setTransition(mode); remember("transition", mode); },
								skipPromotions, sponsorCategories, onSponsorCategory: toggleSponsorCategory,
								onSkipPromotions: (enabled) => { setSkipPromotions(enabled); remember("sponsorblock", enabled); },
							}}
							automix={{ history: <MixHistory memory={memory} vote={(row, rating) => rateMix(rating, row)}/>, lastMix, stats: mixInfo, onRate: rateMix, onOpen: () => go("mix"), onChangeModel: () => setMixInfo(automixStats()) }}
							lyrics={lyricPrefs}
							onLyrics={patchLyricPrefs}
							updates={updates}
							syncAvailable={syncAvailable}
							onNotice={setNotice}
						/>
					)}
				</main>
			</div>

			<input
				ref={fileInput}
				type="file"
				hidden
				accept="audio/*,.flac,.m4a,.mp4,.opus"
				multiple
				onChange={(e) => {
					const files = Array.from(e.target.files ?? []);
					e.target.value = "";
					if (files.length) void ingest(files);
				}}
			/>
			<input ref={bindingInput} type="file" hidden aria-label="Arquivo desta gravação" accept="audio/*,.flac,.m4a,.mp4,.opus"
				onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void bindRecording(file); }} />

			{player.official && track ? (
				<YouTubePlayer key={player.official.key} track={track} start={player.official}
					layout={page !== "playing" ? "floating" : wideStage ? "wide" : "compact"}
					controls={player.controls} volume={effectiveVolume} onEvent={player.onEvent}
					onSave={player.saveOfficialPosition} onClose={player.closeOfficial} />
			) : player.current && track && (
				<AudioDeck
					onHandoff={message => setLastHandoff({owner, message})}
					owner={owner}
					taste={memory.taste}
					key={player.deckAttempt}
					itemKey={player.current.key}
					onMix={(mix, from, to, key) => {
						if (!owner) return;
						const row = { mix, from, to, key, owner, id: crypto.randomUUID(), time: Date.now() };
						memory.add(row);
						setLastHandoff({owner, message:`${from} ⇢ ${to} · ${mix.seconds.toFixed(2)} s de sobreposição concluída`});
						setReceipt(row);
					}}
					onMixEnd={player.endMix}
					onStepMix={player.startStepMix}
					next={player.next}
					transition={transition}
					onAdvance={player.advance}
					track={track}
					controls={player.controls}
					onEvent={player.onEvent}
					onStreamFailure={player.fallbackToVideo}
					onStalledEffects={player.recoverStalledEffects}
					onNotice={setNotice}
					volume={effectiveVolume}
					vocalLevel={vocalLevel}
					skipPromotions={skipPromotions}
					sponsorCategories={sponsorCategories}
				/>
			)}

			{!isStage && player.current && currentTrack && (
				<PlayerBar
					saved={savedIds.has(currentTrack.id)} onSave={() => save(currentTrack)}
					shuffle={player.shuffle} repeat={player.repeat} onToggleShuffle={player.toggleShuffle} onCycleRepeat={player.cycleRepeat}
					onStudio={() => go('mix')} onAdd={() => actions.add(currentTrack)}
					current={{ ...player.current, track: currentTrack }}
					next={upcoming}
					previousTrack={outgoing && localById.get(outgoing.id)}
					onCredit={navigate}
					mix={player.mix}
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
					onOpenLyrics={() => go("lyrics")}
					onOpenQueue={() => go("queue")}
					onStep={player.step}
					onTogglePlay={player.toggle}
					onSeek={(sec) => player.controls.current?.seek(sec)}
					onToggleMute={toggleMute}
					onChangeVolume={updateVolume}
				/>
			)}

			{updates.status.state === 'available' && updates.status.format && updates.status.version !== postponed && page !== 'settings' && !toastText && !player.state.needsGesture && !player.mix && !lastMix &&
				<section className="mix-feedback" aria-label="Atualização disponível">
					<div><small>Atualização disponível</small><strong>Heard {updates.status.version}</strong></div>
					<button type="button" className="chip" onClick={() => navigate({page:'settings',tab:'updates'})}>Ver atualização</button>
					<button type="button" className="icon" aria-label="Agora não" onClick={() => postpone(updates.status.state === 'available' ? updates.status.version : '')}><X/></button>
				</section>}
			{memory.options.prompt && lastMix && receipt && receipt.key === player.current?.key && !player.mix && !toastText && !player.state.needsGesture &&
				<MixFeedback key={receipt.id} receipt={receipt} onRate={rateMix}/>}
			{player.state.needsGesture && !activeError ? (
				<div className="toast resume-toast">
					<output>A reprodução está pronta para continuar.</output>
					<button type="button" className="pill accent" onClick={player.toggle}>Continuar de {clock(player.state.position)}</button>
				</div>
			) : toastText && (
				<div className="toast" data-error={Boolean(!notice && activeError)}>
					<output>{toastText}</output>
					{!notice && activeError && track?.source === "youtube" && (
						<>
						{!isTauri() && <button type="button" className="pill accent" onClick={player.openOfficial}>Abrir vídeo do YouTube</button>}
						<button type="button" className="pill" onClick={chooseRecording}>{linkedFile ? 'Trocar arquivo desta faixa' : 'Usar meu arquivo desta faixa'}</button>
						{!isTauri() && <small className="fallback-hint">Se o áudio falhar de novo, o vídeo abre sozinho hoje e enquanto esta aba estiver aberta. Altere em Ajustes → Reprodução.</small>}
						{windowsDownload && (
							<a href={windowsDownload} target="_blank" rel="noreferrer">Baixar Heard para Windows x64</a>
						)}
						{linkedFile && <button type="button" className="text-link" onClick={returnToStream}>Voltar ao streaming</button>}
						<a
							href={`https://music.youtube.com/watch?v=${track.id}`}
							target="_blank"
							rel="noreferrer"
						>
							Abrir no YouTube Music
						</a>
						</>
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
				</div>
			)}
		</div>
	);
}
