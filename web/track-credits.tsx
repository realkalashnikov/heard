import { Fragment } from "react";
import type { Entry } from "../packages/core/src/catalog";
import { type Route, routeHref } from "./routes";

export function TrackCredits({ track, navigate }: { track: Entry; navigate: (route: Route) => void }) {
	function link(kind: "artist" | "album", name: string, id?: string) {
		const destination: Route = id && /^[\w-]{3,100}$/.test(id)
			? { page: "detail", kind, id }
			: { page: "search", kind, query: name.slice(0, 180) };
		return (
			<a href={routeHref(destination)} title={name} onClick={event => {
				if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
				event.preventDefault();
				navigate(destination);
			}}>{name}</a>
		);
	}
	// A comma can belong to a single artist's name. Never guess where a legacy credit splits.
	const artists = track.artists?.length ? track.artists : [{ name: track.artist, id: track.artistId }];
	return (
		<>
			{track.artist && <span className="track-credits">{artists.map(({ name, id }, index) => (
				<Fragment key={`${id ?? name}-${index}`}>
					{index > 0 && ", "}{link("artist", name, id)}
				</Fragment>
			))}</span>}
			{track.album && <span className="track-credits track-album">{link("album", track.album, track.albumId)}</span>}
		</>
	);
}
