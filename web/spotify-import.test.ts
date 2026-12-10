import { expect, test } from 'bun:test';
import type { Entry } from '../packages/core/src/catalog';
import { matchSpotifyFile, parseSpotifyPlaylists, resolveSpotifyPlaylist } from './spotify-import';

const track = { title: 'Faixa A', artist: 'Artista', album: 'Edição A' };
const local: Entry = { ...track, id: 'file-a', seconds: 190, source: 'local', kind: 'song' };

test('matches a single tagged local recording and does not substitute another album, a remix or an ambiguous file', () => {
	expect(matchSpotifyFile(track, [local])?.id).toBe(local.id);
	expect(matchSpotifyFile(track, [{ ...local, album: 'Edição B' }])).toBeUndefined();
	expect(matchSpotifyFile(track, [{ ...local, title: 'Faixa A (Remix)' }])).toBeUndefined();
	expect(matchSpotifyFile(track, [local, { ...local, id: 'second-file' }])).toBeUndefined();
});

test('a local playlist resolves in export order, with duplicates and without contacting a provider', async () => {
	const b = { ...local, id: 'file-b', title: 'Faixa B' };
	const [source] = parseSpotifyPlaylists({ playlists: [{ name: 'Mix', items: [local, b, local].map(entry => ({
		track: { trackName: entry.title, artistName: entry.artist, albumName: entry.album },
	})) }] });
	const done: number[] = [];
	const result = await resolveSpotifyPlaylist(source, new AbortController().signal, n => done.push(n), [local, b]);
	expect(result.playlist.entries.map(entry => entry.id)).toEqual(['file-a', 'file-b', 'file-a']);
	expect(result.missing).toEqual([]);
	expect(result.unavailable).toEqual([]);
	expect(done).toEqual([1, 2, 3]);
});
