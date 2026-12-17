import { Fragment, useRef, useState } from "react";
import { createPortal } from 'react-dom';
import { CaretRight, X } from './icons';
import type { Entry } from "../packages/core/src/catalog";
import { type Route, routeHref } from "./routes";

export function TrackCredits({ track, navigate }: { track: Entry; navigate: (route: Route) => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [expanded, setExpanded] = useState(false);
	function link(kind: "artist" | "album", name: string, id?: string) {
		const destination: Route = id && /^[\w-]{3,100}$/.test(id)
			? { page: "detail", kind, id }
			: { page: "search", kind, query: name.slice(0, 180) };
		return (
			<a href={routeHref(destination)} title={name} onClick={event => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				dialog.current?.close();
				navigate(destination);
			}}>{name}</a>
		);
	}
	// A comma can belong to a single artist's name. Never guess where a legacy credit splits.
	const artists = track.artists?.length ? track.artists : [{ name: track.artist, id: track.artistId }];
	return (
		<>
			<button type="button" className="credit-picker" aria-haspopup="dialog" aria-label={`Ver créditos e capa de ${track.title}`} onClick={() => dialog.current?.showModal()}>
				<span className="credit-label">{track.artist || track.album || 'Ver capa'}</span><CaretRight size={15} />
			</button>
			{createPortal(<dialog key={track.id} ref={dialog} className="credit-sheet" aria-label={track.title} data-expanded={expanded} onClose={() => setExpanded(false)}>
				<button className="icon credit-close" type="button" aria-label="Fechar" onClick={() => dialog.current?.close()}><X /></button>
				{expanded ? <button type="button" className="credit-art" aria-label="Voltar aos créditos" onClick={() => setExpanded(false)}><img src={track.cover} alt={track.title} /></button> : <>
					<strong>{track.title}</strong>
					{track.cover && <button type="button" className="credit-expand" onClick={() => setExpanded(true)}><img src={track.cover} alt="" />Ver capa em tela cheia<CaretRight /></button>}
					{track.album && <><h3>Álbum</h3>{link('album', track.album, track.albumId)}</>}
					{track.artist && <><h3>{artists.length > 1 ? 'Artistas' : 'Artista'}</h3>{artists.map(({name,id},i) => <Fragment key={`${i}-${name}`}>{link('artist',name,id)}</Fragment>)}</>}
				</>}
			</dialog>, document.body)}
			{track.artist && <span className="track-credits">{artists.map(({ name, id }, index) => (
				<Fragment key={`${id ?? name}-${index}`}>
					{index > 0 && ", "}{link("artist", name, id)}
				</Fragment>
			))}</span>}
			{track.album && <span className="track-credits track-album">{link("album", track.album, track.albumId)}</span>}
		</>
	);
}
