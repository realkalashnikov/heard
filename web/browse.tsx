import {
	Books,
	FolderSimple,
	Headphones,
	Heart,
	type Icon,
	MagnifyingGlass,
	Queue,
	Quotes,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { Entry } from "../packages/core/src/catalog";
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
	["MPB", "mpb"],
	["Funk", "funk"],
	["Pop", "pop"],
	["Hip-Hop / Rap", "rap"],
	["Sertanejo", "sertanejo"],
	["Eletrônica", "eletronica"],
	["Rock", "rock"],
	["R&B", "rnb"],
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
				{genres.map(([name, id]) => (
					<button
						type="button"
						key={id}
						data-genre={id}
						onClick={() => onSearch(name)}
					>
						<span>{name}</span>
					</button>
				))}
			</div>
		</section>
	);
}

export function LibraryView({
	saved,
	locals,
	actions,
	local,
	setLocal,
	onImport,
	onSearch,
}: {
	saved: Entry[];
	locals: Entry[];
	actions: Actions;
	local: boolean;
	setLocal: (value: boolean) => void;
	onImport: () => void;
	onSearch: () => void;
}) {
	const entries = local
		? locals
		: saved.map((entry) => locals.find((item) => item.id === entry.id) ?? entry);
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
						onClick={() => setLocal(isLocal)}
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
			{entries.length > 0 ? (
				<>
					<h2 className="list-title">
						{local ? "Arquivos de áudio" : "Músicas favoritas"}
					</h2>
					<Rows entries={entries} actions={actions} />
				</>
			) : local ? (
				<EmptyState
					icon={Headphones}
					title="Sua música, neste dispositivo"
					description="Importe seus arquivos de áudio. Eles ficam apenas neste dispositivo."
				/>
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
