import { convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { hostedPlayer, localPlayer } from '../packages/core/src/player-origin';
import { useEffect, useState } from "react";
import {
	Heart,
	MusicNotes,
	Play,
	Queue,
	SpinnerGap,
} from "./icons";
import {
	clock,
	type Entry,
	type Kind,
	upgradeCoverUrl,
} from "../packages/core/src/catalog";

const rawApiOrigin = import.meta.env.VITE_API_ORIGIN?.trim().replace(/\/+$/, "") || "";
// Vite already serves /api on its own port. A saved loopback port must not override
// that middleware or end up in a static/Tauri release.
const configuredApiOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(rawApiOrigin)
	? "" : rawApiOrigin;

export const hosted =
	configuredApiOrigin || hostedPlayer;
export const backend =
	configuredApiOrigin ||
	(typeof location !== "undefined" &&
	(location.protocol === "tauri:" ||
		["tauri.localhost", "realkalashnikov.github.io"].includes(
			location.hostname,
		))
		? hosted
		: "");

// The fixed local player shares accounts and community weights with production, not media.
export const sharedBackend = typeof location !== 'undefined' && location.origin === localPlayer ? hostedPlayer : backend;
export const identityBackend = sharedBackend;
export const legacyPlayer = import.meta.env.DEV && typeof location !== 'undefined' &&
	/^http:\/\/127\.0\.0\.1:(5198|5329)$/.test(location.origin) ? localPlayer : null;

export function streamUrl(videoId: string, codec: "opus" | "aac" = "opus") {
	if (isTauri()) {
		return `${convertFileSrc(videoId, "heardstream")}?codec=${codec}`;
	}
	return `${backend}/api/stream?id=${encodeURIComponent(videoId)}${codec === "aac" ? "&codec=aac" : ""}`;
}

type CatalogData = { entries: Entry[]; collection?: Entry; sections?: { title: string; entries: Entry[] }[] };

export async function fetchCatalog(params: string, options?: Pick<RequestInit, "cache" | "signal">): Promise<CatalogData> {
	const path = params === "home" ? "feed=home" : params;
	const response = await fetch(`${backend}/api/music?${path}`, options);
	if (response.status === 502) throw new Error("O YouTube Music não respondeu. Tente novamente em instantes.");
	if (!response.ok) throw new Error("O catálogo não está disponível agora.");
	const payload = await response.json().catch(() => null) as Partial<CatalogData> | null;
	if (!Array.isArray(payload?.entries) && !Array.isArray(payload?.sections)) {
		throw new Error("O catálogo retornou uma resposta inválida.");
	}
	const sections = Array.isArray(payload.sections) ? payload.sections : undefined;
	return { entries: Array.isArray(payload.entries) ? payload.entries : sections?.flatMap((section) => section.entries ?? []) ?? [], sections, collection: payload.collection };
}

/** For publisher-supplied masters even the installed app uses the Heard HTTPS endpoint. */
export function licensedStreamUrl(id: string, spatial = false) {
	return `${backend}/api/stream?id=${encodeURIComponent(id)}${spatial ? '&edition=atmos' : ''}`;
}

export function useCatalog(params: string | null, debounceMs = 0) {
	const [data, setData] = useState<CatalogData & {
		query: string | null;
		error: string;
	}>({ query: null, entries: [], error: "" });
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		if (params === null) return;
		const controller = new AbortController();
		setData({ query: null, entries: [], error: "" });
		const timer = setTimeout(() => {
			void fetchCatalog(params, {
				signal: controller.signal,
				cache: retry ? "reload" : "default",
			})
				.then((payload) => {
					if (!controller.signal.aborted)
						setData({ query: params, ...payload, error: "" });
				})
				.catch((error: unknown) => {
					if (!controller.signal.aborted)
						setData({
							query: params,
							entries: [],
							error: error instanceof TypeError
								? "Não foi possível conectar ao catálogo."
								: (error instanceof Error && error.message) || "Não foi possível consultar o catálogo.",
						});
				});
		}, debounceMs);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [params, retry, debounceMs]);
	return {
		entries: data.query === params ? data.entries : [],
		sections: data.query === params ? data.sections : undefined,
		collection: data.query === params ? data.collection : undefined,
		error: data.query === params ? data.error : "",
		loading: params !== null && data.query !== params,
		retry: () => setRetry((v) => v + 1),
	};
}

export function Art({
	entry,
	large = false,
}: {
	entry?: Entry;
	large?: boolean;
}) {
	const [failed, setFailed] = useState("");
	const raw = entry?.cover;
	const hiRes = upgradeCoverUrl(raw, large ? 1080 : 544);
	const url = hiRes && failed !== hiRes ? hiRes : raw;
	return (
		<span
			className={`artwork ${entry?.kind === "artist" ? "round" : ""} ${large ? "large" : ""}`}
		>
			{url && failed !== url ? (
				<img
					alt=""
					src={url}
					decoding="async"
					onError={() => setFailed(url)}
				/>
			) : (
				<MusicNotes />
			)}
		</span>
	);
}

export const names: Record<Kind, string> = {
	song: "Músicas",
	artist: "Artistas",
	album: "Álbuns",
};

export type Actions = {
	open: (entry: Entry) => void;
	add: (entry: Entry) => void;
	save: (entry: Entry) => void;
	saved: Set<string>;
};

export function Rows({
	entries,
	actions,
	onPick,
}: {
	entries: Entry[];
	actions: Actions;
	onPick?: (index: number) => void;
}) {
	return (
		<ul className="songs">
			{entries.map((entry, index) => (
				<li key={onPick ? `${entry.id}:${index}` : entry.id}>
					<button
						type="button"
						className="song-link"
						onClick={() => onPick ? onPick(index) : actions.open(entry)}
						aria-label={`${entry.kind === "song" ? "Tocar" : "Abrir"} ${entry.title}, ${entry.artist}`}
					>
						<Art entry={entry} />
						<span className="names">
							<b>{entry.title}</b>
							<small>
								{entry.artist ||
									(entry.kind === "artist"
										? "Artista"
										: entry.source === "local"
											? "Arquivo local"
											: entry.album || "YouTube Music")}
							</small>
						</span>
					</button>
					{entry.kind === "song" && (
						<>
							<span className="time">
								{entry.seconds ? clock(entry.seconds) : "—"}
							</span>
							<button
								type="button"
								className="icon"
								aria-pressed={actions.saved.has(entry.id)}
								aria-label={`Favoritar ${entry.title}`}
								onClick={() => actions.save(entry)}
							>
								<Heart
									weight={actions.saved.has(entry.id) ? "fill" : "regular"}
								/>
							</button>
							<button
								type="button"
								className="icon"
								aria-label={`Adicionar ${entry.title} à fila`}
								onClick={() => actions.add(entry)}
							>
								<Queue />
							</button>
						</>
					)}
				</li>
			))}
		</ul>
	);
}

export function CatalogState({
	catalog,
}: {
	catalog: ReturnType<typeof useCatalog>;
}) {
	if (catalog.loading)
		return (
			<p className="notice" aria-live="polite">
				<SpinnerGap className="spin" /> Consultando o YouTube Music…
			</p>
		);
	if (catalog.error)
		return (
			<p className="notice" role="alert">
				{catalog.error}{" "}
				<button type="button" onClick={catalog.retry}>
					Tentar novamente
				</button>
			</p>
		);
	if (!catalog.entries.length)
		return (
			<p className="notice">Nenhum resultado. Tente outro título ou artista.</p>
		);
	return null;
}

function AlbumCard({
	entry,
	onOpen,
}: {
	entry: Entry;
	onOpen: (entry: Entry) => void;
}) {
	return (
		<button
			type="button"
			onClick={() => onOpen(entry)}
			className="album"
		>
			<span className="album-art">
				<Art entry={entry} large />
				<span className="album-shade" aria-hidden="true" />
				<span className="album-play" aria-hidden="true">
					<Play weight="fill" />
				</span>
			</span>
			<span className="names">
				<b>{entry.title}</b>
				<small>
					{entry.artist ||
						(entry.playlistId ? "Playlist · YouTube Music" : "YouTube Music")}
				</small>
			</span>
		</button>
	);
}

export function Shelf({
	label,
	entries,
	onOpen,
}: {
	label: string;
	entries: Entry[];
	onOpen: (entry: Entry) => void;
}) {
	return (
		<ul className="shelf-track" aria-label={label}>
			{entries.map((entry) => (
				<li key={entry.id}><AlbumCard entry={entry} onOpen={onOpen} /></li>
			))}
		</ul>
	);
}

export function Albums({
	entries,
	onOpen,
}: {
	entries: Entry[];
	onOpen: (entry: Entry) => void;
}) {
	return (
		<div className="albums">
			{entries.map((entry) => (
				<AlbumCard key={entry.id} entry={entry} onOpen={onOpen} />
			))}
		</div>
	);
}

export function Feature({ entry, label, open, editorial = false }: { entry: Entry; label: string; open: () => void; editorial?: boolean }) {
	return (
		<article className={editorial ? "feature editorial" : "feature top-result"}>
			{editorial && entry.cover && <img className="feature-wash" alt="" src={entry.cover} />}
			<div className="feature-copy">
				<span className="kicker">{label}</span>
				<h2>{entry.title}</h2>
				<p>{entry.artist}</p>
				<button className="pill accent" type="button" onClick={open}>
					{entry.kind === "song" && <Play weight="fill" size={15} />}
					{entry.kind === "song" ? "Reproduzir" : entry.kind === "artist" ? "Ver artista" : entry.playlistId ? "Abrir playlist" : "Ver álbum"}
				</button>
			</div>
			<Art entry={entry} large />
		</article>
	);
}
