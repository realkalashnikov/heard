export type Kind = 'song' | 'artist' | 'album';

export type Entry = {
  id: string;
  kind: Kind;
  title: string;
  artist: string;
  seconds: number;
  cover?: string;
  album?: string;
  artistId?: string;
  albumId?: string;
  source: 'youtube' | 'local';
  playlistId?: string;
};

export function clock(seconds: number) {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}
