import type { Entry } from "../packages/core/src/catalog";
import type { ImportedPlaylist } from "./library";
import { fetchCatalog } from "./music";

type SpotifyTrack = { title: string; artist: string; album: string };
export type SpotifyPlaylist = { title: string; tracks: SpotifyTrack[]; skipped: number };

function object(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? value as Record<string, unknown> : undefined;
}

function text(value: unknown) {
	return typeof value === "string" ? value.trim() : "";
}

export function parseSpotifyPlaylists(json: unknown): SpotifyPlaylist[] {
	const playlists = object(json)?.playlists;
	if (!Array.isArray(playlists)) throw new Error("Escolha o arquivo Playlist do pacote Dados da conta do Spotify.");
	return playlists.flatMap((value) => {
		const playlist = object(value);
		const title = text(playlist?.name);
		if (!title || !Array.isArray(playlist?.items)) return [];
		const tracks = playlist.items.flatMap((item) => {
			const track = object(object(item)?.track);
			const uri = text(track?.trackUri);
			const title = text(track?.trackName);
			const artist = text(track?.artistName);
			return title && artist && (!uri || uri.startsWith("spotify:track:"))
				? [{ title, artist, album: text(track?.albumName) }] : [];
		});
		return [{ title, tracks, skipped: playlist.items.length - tracks.length }];
	});
}

function normalized(value: string) {
	return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function titleKey(value: string) {
	return normalized(value.replace(/\s*\(?\s*(?:feat\.|ft\.|part\.)\s+.*$/i, ""));
}

function sameArtist(candidate: string, artist: string) {
	return normalized(candidate) === artist || candidate.split(/[,•;]/).some(name => normalized(name) === artist);
}

export function matchSpotifyFile(track: SpotifyTrack, library: Entry[]) {
	const title = normalized(track.title);
	const artist = normalized(track.artist);
	const album = normalized(track.album);
	if (!title || !artist) return;
	const matches = library.filter(entry => entry.source === 'local' && entry.kind === 'song' &&
		normalized(entry.title) === title && sameArtist(entry.artist, artist) && (!album || normalized(entry.album ?? '') === album));
	// Two copies may be different masters. Leave ambiguous files to the listener's explicit binding.
	if (matches.length === 1) return matches[0];
}

export function matchSpotifyTrack(track: SpotifyTrack, entries: Entry[]) {
	const title = titleKey(track.title);
	const artist = normalized(track.artist);
	const matches = entries.filter((entry) => {
		if (entry.kind !== "song" || entry.source !== "youtube" || !title || !artist || titleKey(entry.title) !== title) return false;
		return sameArtist(entry.artist, artist);
	});
	const album = normalized(track.album);
	return matches.find((entry) => album && normalized(entry.album ?? "") === album) ?? matches[0];
}

export async function resolveSpotifyPlaylist(source: SpotifyPlaylist, signal: AbortSignal, onProgress: (completed: number) => void, library: Entry[] = []) {
	const { title, tracks, skipped } = source;
	const idBytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([title, tracks])));
	const id = Array.from(new Uint8Array(idBytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
	type Result = Entry | 'unavailable' | undefined;
	const pending = new Map<string, Promise<Result>>();
	const results = new Array<Result>(tracks.length);
	let next = 0;
	let complete = 0;
	async function resolveTracks() {
		while (next < tracks.length) {
			signal.throwIfAborted();
			const index = next++;
			const track = tracks[index];
			const key = JSON.stringify(track);
			let match = pending.get(key);
			if (!match) {
				const file = matchSpotifyFile(track, library);
				if (file) match = Promise.resolve(file);
				else {
					const q = `${track.title} ${track.artist}`.slice(0, 180);
					match = fetchCatalog(new URLSearchParams({ q, kind: "song" }).toString(), {
						signal: AbortSignal.any([signal, AbortSignal.timeout(18000)]),
					}).then(({ entries }) => matchSpotifyTrack(track, entries)).catch(() => {
						signal.throwIfAborted();
						return 'unavailable' as const;
					});
				}
				pending.set(key, match);
			}
			results[index] = await match;
			signal.throwIfAborted();
			onProgress(++complete);
		}
	}
	await Promise.all([resolveTracks(), resolveTracks(), resolveTracks()]);
	const entries = results.filter((entry): entry is Entry => typeof entry === 'object');
	const playlist: ImportedPlaylist = { id, title, entries, importedAt: Date.now() };
	return { playlist, missing: tracks.filter((_, index) => results[index] === undefined),
		unavailable: tracks.filter((_, index) => results[index] === 'unavailable'), skipped };
}
