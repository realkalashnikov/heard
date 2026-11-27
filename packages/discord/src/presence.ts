import type { Entry } from '../../core/src/catalog';

export type Activity = { title:string; artist:string; album:string; cover?:string; start:number; end:number };

export function listening(track: Entry, position: number, duration: number, now = Date.now()): Activity {
	const start = Math.floor(now / 1000 - Math.max(0,position));
	return {title:track.title, artist:track.artist, album:track.album ?? '', cover:track.cover?.startsWith('https://') ? track.cover : undefined, start, end: start + Math.round(duration)};
}
