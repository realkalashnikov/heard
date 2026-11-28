import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	ArrowRight,
	CaretLeft,
	CaretRight,
	Heart,
	MusicNotes,
	Play,
	Queue,
	SpinnerGap,
} from "@phosphor-icons/react";
import {
	clock,
	type Entry,
	type Kind,
	upgradeCoverUrl,
} from "../packages/core/src/catalog";

const rawApiOrigin = import.meta.env.VITE_API_ORIGIN?.replace(/\/+$/, "") || "";
// Never bake a local dev server URL from .env.local into production/Tauri builds.
const configuredApiOrigin =
	import.meta.env.PROD &&
	/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(rawApiOrigin)
		? ""
		: rawApiOrigin;

export const hosted =
	configuredApiOrigin || "https://realkalashnikov-heard.vercel.app";
export const backend =
	configuredApiOrigin ||
	(typeof location !== "undefined" &&
	(location.protocol === "tauri:" ||
		["tauri.localhost", "realkalashnikov.github.io"].includes(
			location.hostname,
		))
		? hosted
		: "");

export function streamUrl(videoId: string, codec: "opus" | "aac" = "opus") {
	if (isTauri()) {
		const isWin =
			typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
		const origin = isWin
			? "http://heardstream.localhost"
			: "heardstream://localhost";
		return `${origin}/${encodeURIComponent(videoId)}?codec=${codec}`;
	}
	return `${backend}/api/stream?id=${encodeURIComponent(videoId)}${codec === "aac" ? "&codec=aac" : ""}`;
}

export function useCatalog(params: string | null) {
	const [data, setData] = useState<{
		query: string | null;
		entries: Entry[];
		sections?: { title: string; entries: Entry[] }[];
		error: string;
	}>({ query: null, entries: [], error: "" });
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		if (params === null) return;
		const controller = new AbortController();
		setData({ query: null, entries: [], error: "" });
		const path =
			params === "home" ? "/api/music?feed=home" : `/api/music?${params}`;
		void fetch(`${backend}${path}`, {
			signal: controller.signal,
			cache: retry ? "reload" : "default",
		})
			.then(async (r) => {
				if (!r.ok) throw new Error();
				const payload = await r.json();
				if (!Array.isArray(payload.entries) && !Array.isArray(payload.sections))
					throw new Error();
				if (!controller.signal.aborted)
					setData({
						query: params,
						entries:
							payload.entries ??
							payload.sections.flatMap(
								(section: { entries?: Entry[] }) => section.entries ?? [],
							),
						sections: payload.sections,
						error: "",
					});
			})
			.catch(() => {
				if (!controller.signal.aborted)
					setData({
						query: params,
						entries: [],
						sections: undefined,
						error: "Não foi possível consultar o YouTube Music.",
					});
			});
		return () => controller.abort();
	}, [params, retry]);
	return {
		entries: data.query === params ? data.entries : [],
		sections: data.query === params ? data.sections : undefined,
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
				<MusicNotes weight="duotone" aria-hidden="true" />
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
}: {
	entries: Entry[];
	actions: Actions;
}) {
	return (
		<ul className="songs">
			{entries.map((entry) => (
				<li key={entry.id}>
					<button
						type="button"
						className="song-link"
						onClick={() => actions.open(entry)}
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
					{entry.kind === "song" ? (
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
					) : (
						<button
							type="button"
							className="icon"
							aria-label={`Ver ${entry.title}`}
							onClick={() => actions.open(entry)}
						>
							<ArrowRight />
						</button>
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
	entries,
	onOpen,
}: {
	entries: Entry[];
	onOpen: (entry: Entry) => void;
}) {
	const trackRef = useRef<HTMLDivElement>(null);
	const [canPrev, setCanPrev] = useState(false);
	const [canNext, setCanNext] = useState(false);

	const measure = useCallback(() => {
		const el = trackRef.current;
		if (!el) return;
		setCanPrev(el.scrollLeft > 8);
		setCanNext(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
	}, []);

	useEffect(() => {
		const el = trackRef.current;
		if (!el || !entries.length) {
			setCanPrev(false);
			setCanNext(false);
			return;
		}
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	}, [entries, measure]);

	function scroll(direction: -1 | 1) {
		const el = trackRef.current;
		if (!el) return;
		el.scrollBy({
			left: direction * Math.max(240, el.clientWidth * 0.78),
			behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
		});
	}

	return (
		<div className="shelf">
			<button
				type="button"
				className="shelf-arrow left"
				aria-label="Rolar para a esquerda"
				disabled={!canPrev}
				onClick={() => scroll(-1)}
			>
				<CaretLeft weight="bold" />
			</button>
			<div
				ref={trackRef}
				className="shelf-track"
				onScroll={measure}
			>
				{entries.map((entry) => (
					<AlbumCard key={entry.id} entry={entry} onOpen={onOpen} />
				))}
			</div>
			<button
				type="button"
				className="shelf-arrow right"
				aria-label="Rolar para a direita"
				disabled={!canNext}
				onClick={() => scroll(1)}
			>
				<CaretRight weight="bold" />
			</button>
		</div>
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

export function Feature({ entry, label, open }: { entry: Entry; label?: string; open: () => void }) {
	return (
		<article className={label ? "feature editorial" : "feature top-result"}>
			{label && entry.cover && <img className="feature-wash" alt="" src={entry.cover} />}
			<div className="feature-copy">
				<span className="kicker">{label ?? "Melhor resultado"}</span>
				<h2>{entry.title}</h2>
				<p>{entry.artist}</p>
				<button className="pill accent" type="button" onClick={open}>
					{entry.kind === "song" ? <Play weight="fill" size={15} /> : <ArrowRight size={16} />}
					{entry.kind === "song" ? "Reproduzir" : entry.kind === "artist" ? "Ver artista" : entry.playlistId ? "Abrir playlist" : "Ver álbum"}
				</button>
			</div>
			<Art entry={entry} large />
		</article>
	);
}
