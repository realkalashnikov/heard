import { useEffect, useState } from "react";
import {
	ArrowRight,
	Heart,
	MusicNotes,
	Play,
	Queue,
	SpinnerGap,
} from "@phosphor-icons/react";
import { clock, type Entry, type Kind } from "../packages/core/src/catalog";

export const hosted = "https://realkalashnikov-heard.vercel.app";
export const backend =
	location.protocol === "tauri:" ||
	["tauri.localhost", "realkalashnikov.github.io"].includes(location.hostname)
		? hosted
		: "";
export function useCatalog(params: string | null) {
	const [data, setData] = useState<{
		query: string | null;
		entries: Entry[];
		error: string;
	}>({ query: null, entries: [], error: "" });
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		if (params === null) return;
		const controller = new AbortController();
		setData({ query: null, entries: [], error: "" });
		void fetch(`${backend}/api/music?${params}`, {
			signal: controller.signal,
			cache: retry ? "reload" : "default",
		})
			.then(async (r) => {
				if (!r.ok) throw new Error();
				const payload = await r.json();
				if (!Array.isArray(payload.entries)) throw new Error();
				if (!controller.signal.aborted)
					setData({ query: params, entries: payload.entries, error: "" });
			})
			.catch(() => {
				if (!controller.signal.aborted)
					setData({
						query: params,
						entries: [],
						error: "Não foi possível consultar o YouTube Music.",
					});
			});
		return () => controller.abort();
	}, [params, retry]);
	return {
		entries: data.query === params ? data.entries : [],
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
	const url = entry?.cover;
	return (
		<span
			className={`artwork ${entry?.kind === "artist" ? "round" : ""} ${large ? "large" : ""}`}
		>
			{url && failed !== url ? (
				<img
					alt=""
					src={url}
					loading={large ? "eager" : "lazy"}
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
									(entry.kind === "artist" ? "Artista" : "Arquivo local")}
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
				<button
					type="button"
					key={entry.id}
					onClick={() => onOpen(entry)}
					className="album"
				>
					<Art entry={entry} large />
					<span className="names">
						<b>{entry.title}</b>
						<small>{entry.artist}</small>
					</span>
				</button>
			))}
		</div>
	);
}
export function Feature({ entry, open }: { entry: Entry; open: () => void }) {
	return (
		<article className="feature">
			<div className="feature-copy">
				<span className="kicker">DESTAQUE DA BUSCA</span>
				<h2>{entry.title}</h2>
				<p>{entry.artist}</p>
				<button className="pill" type="button" onClick={open}>
					<Play weight="fill" size={15} />{" "}
					{entry.kind === "song" ? "Reproduzir" : "Ver detalhes"}
				</button>
			</div>
			<Art entry={entry} large />
		</article>
	);
}
