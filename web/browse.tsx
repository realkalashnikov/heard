import {
	Books,
	FolderSimple,
	Headphones,
	Heart,
	type Icon,
	MagnifyingGlass,
	Playlist,
	Queue,
	Quotes,
} from "./icons";
import { type ReactNode, useMemo, useState } from "react";
import type { Entry } from "../packages/core/src/catalog";
import type { ImportedPlaylist } from "./library";
import { type Actions, Art, Rows } from "./music";

export function PageHeading({
	title,
	description,
	children,
}: {
	title: string;
	description?: string;
	children?: ReactNode;
}) {
	return (
		<header className="page-head">
			<div>
				<h1>{title}</h1>
				{description && <p>{description}</p>}
			</div>
			{children}
		</header>
	);
}

export function EmptyState({
	icon: IconMark,
	title,
	description,
	children,
}: {
	icon: Icon;
	title: string;
	description: string;
	children?: ReactNode;
}) {
	return (
		<div className="empty-state">
			<IconMark aria-hidden="true" />
			<h2>{title}</h2>
			<p>{description}</p>
			{children}
		</div>
	);
}

const genres = [
	["MPB", "mpb", "MPB"],
	["Funk", "funk", "Funk brasileiro"],
	["Pop", "pop", "Pop"],
	["Hip-Hop / Rap", "rap", "Hip Hop Rap"],
	["Sertanejo", "sertanejo", "Sertanejo"],
	["Eletrônica", "eletronica", "Música eletrônica"],
	["Rock", "rock", "Rock"],
	["R&B", "rnb", "R&B"],
] as const;

export function BrowseGenres({
	onSearch,
}: {
	onSearch: (term: string) => void;
}) {
	return (
		<section aria-labelledby="genre-heading">
			<h2 id="genre-heading" className="list-title">
				Explorar categorias
			</h2>
			<div className="genre-grid">
				{genres.map(([name, id, term]) => (
					<button
						type="button"
						key={id}
						data-genre={id}
						onClick={() => onSearch(term)}
					>
						<span>{name}</span>
					</button>
				))}
			</div>
		</section>
	);
}

const libraryOrder = {
	recent: "Adição recente",
	title: "Título",
	artist: "Artista",
} as const;
const libraryCollator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });

function searchable(text: string) {
	return text.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");
}

export function LibraryView({
	saved,
	locals,
	playlists,
	actions,
	local,
	setLocal,
	onImport,
	onSearch,
	onImportPlaylist,
	onOpenPlaylist,
}: {
	saved: Entry[];
	locals: Entry[];
	playlists: ImportedPlaylist[];
	actions: Actions;
	local: boolean;
	setLocal: (value: boolean) => void;
	onImport: () => void;
	onSearch: () => void;
	onImportPlaylist: () => void;
	onOpenPlaylist: (playlist: ImportedPlaylist) => void;
}) {
	const entries = local ? locals : saved;
	const [filter, setFilter] = useState("");
	const [order, setOrder] = useState<keyof typeof libraryOrder>("recent");
	const visible = useMemo(() => {
		const term = searchable(filter.trim());
		const matching = term
			? entries.filter((entry) => searchable([entry.title, entry.artist, entry.album].filter(Boolean).join(" ")).includes(term))
			: entries;
		if (order === "recent") return matching;
		return [...matching].sort((a, b) => libraryCollator.compare(a[order], b[order]) || libraryCollator.compare(a.title, b.title));
	}, [entries, filter, order]);
	return (
		<>
			<PageHeading title="Biblioteca">
				<button type="button" className="pill" onClick={onImport}>
					<FolderSimple />
					Importar áudio
				</button>
			</PageHeading>
			<fieldset className="collections">
				<legend className="sr-only">Coleções</legend>
				{[
					{ name: "Favoritas", items: saved, icon: Heart, local: false },
					{
						name: "Neste dispositivo",
						items: locals,
						icon: FolderSimple,
						local: true,
					},
				].map(({ name, items, icon: IconMark, local: isLocal }) => (
					<button
						type="button"
						key={name}
						aria-pressed={local === isLocal}
						onClick={() => { if (local !== isLocal) setFilter(""); setLocal(isLocal); }}
					>
						<span className="collection-art" data-local={isLocal}>
							{items[0]?.cover ? (
								<Art entry={items[0]} />
							) : (
								<IconMark weight="fill" />
							)}
						</span>
						<span className="names">
							<b>{name}</b>
							<small>
								{items.length} {items.length === 1 ? "faixa" : "faixas"}
							</small>
						</span>
					</button>
				))}
			</fieldset>
			<section className="library-playlists" aria-labelledby="library-playlists">
				<div className="section-heading">
					<h2 id="library-playlists">Playlists</h2>
					<button type="button" className="text-link" onClick={onImportPlaylist}>Importar do Spotify</button>
				</div>
				{playlists.length ? <ul className="songs">{playlists.map((playlist) => (
					<li key={playlist.id}>
						<button type="button" className="song-link" onClick={() => onOpenPlaylist(playlist)}>
							{playlist.entries[0]?.cover ? <Art entry={playlist.entries[0]} /> : <span className="artwork"><Playlist /></span>}
							<span className="names"><b>{playlist.title}</b><small>{playlist.entries.length} {playlist.entries.length === 1 ? "faixa" : "faixas"}</small></span>
						</button>
					</li>))}</ul> : <p className="service-note">As playlists que você importar aparecem aqui.</p>}
			</section>
			{entries.length > 0 ? (
				<>
					<div className="section-heading library-heading">
						<h2>{local ? "Arquivos de áudio" : "Músicas favoritas"}</h2>
						<output className="queue-count">{visible.length} {visible.length === 1 ? "faixa" : "faixas"}</output>
					</div>
					<div className="library-tools">
						<label className="catalog-search"><MagnifyingGlass /><input type="search" aria-label="Filtrar coleção" placeholder="Filtrar por título, artista ou álbum" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
						<label className="library-sort"><span>Ordenar por</span><select className="select-field" value={order} onChange={(event) => setOrder(event.target.value as typeof order)}>
							{Object.entries(libraryOrder).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
						</select></label>
					</div>
					{visible.length ? <Rows entries={visible} actions={actions} /> : <EmptyState icon={MagnifyingGlass} title="Nenhuma faixa nessa coleção" description="Tente um título, artista ou álbum diferente.">
						<button type="button" className="text-link" onClick={() => setFilter("")}>Limpar filtro</button>
					</EmptyState>}
				</>
			) : local ? (
				<EmptyState
					icon={Headphones}
					title="Sua música, neste dispositivo"
					description="Importe seus arquivos de áudio. Eles ficam apenas neste dispositivo."
				><button type="button" className="text-link" onClick={onImport}><FolderSimple /> Importar áudio</button></EmptyState>
			) : (
				<EmptyState
					icon={Books}
					title="Suas favoritas ficam aqui"
					description="Toque no coração de uma música para guardá-la na biblioteca."
				>
					<button type="button" className="text-link" onClick={onSearch}>
						<MagnifyingGlass />
						Buscar música
					</button>
				</EmptyState>
			)}
		</>
	);
}

export function PlaybackEmpty({
	lyrics,
	onSearch,
}: {
	lyrics?: boolean;
	onSearch: () => void;
}) {
	return (
		<EmptyState
			icon={lyrics ? Quotes : Queue}
			title={lyrics ? "Acompanhe a letra" : "Sua fila está vazia"}
			description={
				lyrics
					? "A letra aparece aqui quando você toca uma música."
					: "Adicione uma música pela busca ou comece a ouvir um álbum."
			}
		>
			<button type="button" className="text-link" onClick={onSearch}>
				Buscar música
			</button>
		</EmptyState>
	);
}
