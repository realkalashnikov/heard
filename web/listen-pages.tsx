import { type RefObject, useState } from "react";
import type { Entry, Kind } from "../packages/core/src/catalog";
import { BrowseGenres, EmptyState, PageHeading } from "./browse";
import { CaretLeft, MagnifyingGlass, Play, Playlist, Queue, Trash, X } from "./icons";
import type { ImportedPlaylist, PlayRecord } from "./library";
import { type Actions, Albums, Art, CatalogState, Feature, names, Rows, Shelf, type useCatalog } from "./music";

type Catalog = ReturnType<typeof useCatalog>;

export function HomeView({ home, recommendations, seed, canVary, recent, saved, onOpen, onExplore, onVary, onLibrary }: {
	home: Catalog;
	recommendations: Catalog;
	seed?: Entry;
	canVary: boolean;
	recent: PlayRecord[];
	saved: Entry[];
	onOpen: Actions["open"];
	onExplore: (term: string) => void;
	onVary: () => void;
	onLibrary: () => void;
}) {
	const featured = recommendations.entries[0] ?? home.entries[0];
	return <>
		<PageHeading title="Início">
			<span className="edition-date">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</span>
		</PageHeading>
		{featured && <Feature entry={featured} label={recommendations.entries.length ? "Escolha para você" : "Em destaque"} open={() => onOpen(featured)} editorial />}
		{recent.length > 0 && <section className="home-shelf">
			<div className="section-heading"><h2>Tocar novamente</h2></div>
			<Shelf label="Tocar novamente" entries={recent.slice(0, 12).map(({ entry }) => entry)} onOpen={onOpen} />
		</section>}
		{seed && recommendations.entries.length > 0 && <section className="home-shelf">
			<div className="section-heading">
				<h2>Porque você ouviu {seed.artist.split(/[,•]/)[0]?.trim() || seed.title}</h2>
				{canVary && <button type="button" className="text-link" onClick={onVary}>Variar</button>}
			</div>
			<Shelf label="Recomendações para você" entries={recommendations.entries} onOpen={onOpen} />
		</section>}
		{saved.length > 0 && <section className="home-shelf">
			<div className="section-heading">
				<h2>Suas favoritas</h2>
				<button type="button" className="text-link" onClick={onLibrary}>Ver biblioteca</button>
			</div>
			<Shelf label="Suas favoritas" entries={saved.slice(0, 12)} onOpen={onOpen} />
		</section>}
		<CatalogState catalog={home} />
		{home.sections?.length ? home.sections.map((section) => (
			<section className="home-shelf" key={section.title}>
				<div className="section-heading">
					<h2>{section.title}</h2>
					<button type="button" className="text-link" onClick={() => {
						onExplore(section.entries[0]?.artist.split(/[,•]/)[0]?.trim() || section.title);
					}}>Explorar</button>
				</div>
				<Shelf label={section.title} entries={section.entries} onOpen={onOpen} />
			</section>
		)) : home.entries.length > 0 && <section className="home-shelf"><Shelf label="Catálogo" entries={home.entries} onOpen={onOpen} /></section>}
	</>;
}

export function SearchView({ field, text, query, kind, results, recent, actions, onText, onKind, onSubmit, onExplore, onClearRecent }: {
	field: RefObject<HTMLInputElement | null>;
	text: string;
	query: string;
	kind: Kind;
	results: Catalog;
	recent: string[];
	actions: Actions;
	onText: (value: string) => void;
	onKind: (kind: Kind) => void;
	onSubmit: (term: string) => void;
	onExplore: (term: string) => void;
	onClearRecent: () => void;
}) {
	const top = results.entries[0];
	return <>
		<PageHeading title="Buscar" />
		<search>
			<form className="catalog-search" onSubmit={(event) => { event.preventDefault(); onSubmit(text.trim()); }}>
				<MagnifyingGlass />
				<input ref={field} type="search" aria-label="Buscar no YouTube Music" placeholder="Músicas, artistas e álbuns" maxLength={180} value={text} onChange={(event) => onText(event.target.value)} />
				{text && <button type="button" className="search-clear" aria-label="Limpar busca" onClick={() => { onText(""); field.current?.focus(); }}><X /></button>}
			</form>
		</search>
		{query ? <>
			<fieldset className="segments browse-filters">
				<legend className="sr-only">Tipo de resultado</legend>
				{(["song", "artist", "album"] as const).map((filter) => (
					<button key={filter} type="button" aria-pressed={kind === filter} onClick={() => onKind(filter)}>{names[filter]}</button>
				))}
			</fieldset>
			{top ? <>
				<Feature entry={top} label="Melhor resultado" open={() => actions.open(top)} />
				<h2 className="list-title">{names[kind]}</h2>
				{kind === "song" ? <Rows entries={results.entries} actions={actions} /> : <Albums entries={results.entries} onOpen={actions.open} />}
			</> : results.loading || results.error ? <CatalogState catalog={results} /> : (
				<EmptyState icon={MagnifyingGlass} title="Nenhum resultado" description={`Não encontramos ${names[kind].toLowerCase()} para “${query}”. Tente outro termo ou troque o tipo de resultado.`} />
			)}
		</> : <>
			{recent.length > 0 && <section className="search-recent">
				<div className="section-heading"><h2>Buscas recentes</h2><button type="button" className="text-link" onClick={onClearRecent}>Limpar histórico</button></div>
				<div className="connection-chips">
					{recent.map((term) => <button type="button" className="chip" key={term} onClick={() => onExplore(term)}><MagnifyingGlass /> {term}</button>)}
				</div>
			</section>}
			<BrowseGenres onSearch={onExplore} />
		</>}
	</>;
}

export function CollectionView({ entry, collection, actions, onBack, onPlay, onAddAll }: {
	entry: Entry;
	collection: Catalog;
	actions: Actions;
	onBack: () => void;
	onPlay: (entries: Entry[]) => void;
	onAddAll: (entries: Entry[]) => void;
}) {
	return <>
		<button type="button" className="back" onClick={onBack}><CaretLeft /> Voltar</button>
		<div className="detail-head">
			<Art entry={entry} large />
			<div>
				<span className="kicker">{entry.kind === "artist" ? "ARTISTA" : entry.playlistId ? "PLAYLIST" : "ÁLBUM"}</span>
				<h1>{entry.title}</h1>
				<p>{entry.artist}</p>
				{collection.entries.length > 0 && <div className="detail-actions">
					<button type="button" className="pill accent" onClick={() => onPlay(collection.entries)}><Play weight="fill" /> Ouvir sequência</button>
					<button type="button" className="pill" onClick={() => onAddAll(collection.entries)}><Queue /> Adicionar tudo à fila</button>
				</div>}
			</div>
		</div>
		<CatalogState catalog={collection} />
		{collection.entries.length > 0 && <Rows entries={collection.entries} actions={actions} />}
	</>;
}

export function PlaylistView({ playlist, actions, onBack, onPlay, onAddAll, onRemove }: {
	playlist: ImportedPlaylist;
	actions: Actions;
	onBack: () => void;
	onPlay: (entries: Entry[], start?: number) => void;
	onAddAll: (entries: Entry[]) => void;
	onRemove: (id: string) => Promise<void>;
}) {
	const [removing, setRemoving] = useState(false);
	const [error, setError] = useState("");
	return <>
		<button type="button" className="back" onClick={onBack}><CaretLeft /> Biblioteca</button>
		<div className="detail-head playlist-detail">
			{playlist.entries[0]?.cover ? <Art entry={playlist.entries[0]} large /> : <span className="artwork large"><Playlist /></span>}
			<div>
				<h1>{playlist.title}</h1>
				<p>Importada do Spotify · {playlist.entries.length} {playlist.entries.length === 1 ? "faixa" : "faixas"}</p>
				<div className="detail-actions">
					<button type="button" className="pill accent" onClick={() => onPlay(playlist.entries)}><Play weight="fill" /> Reproduzir</button>
					<button type="button" className="pill" onClick={() => onAddAll(playlist.entries)}><Queue /> Adicionar à fila</button>
				</div>
			</div>
		</div>
		<Rows entries={playlist.entries} actions={actions} onPick={(index) => onPlay(playlist.entries, index)} />
		<div className="playlist-tools">
			<button type="button" className="text-link" disabled={removing} onClick={async () => {
				if (!window.confirm(`Remover “${playlist.title}” da Biblioteca?`)) return;
				setRemoving(true);
				setError("");
				try {
					await onRemove(playlist.id);
				} catch {
					setError("Não foi possível remover a playlist.");
					setRemoving(false);
				}
			}}><Trash /> {removing ? "Removendo…" : "Remover playlist"}</button>
			{error && <p className="service-note" role="alert">{error}</p>}
		</div>
	</>;
}
