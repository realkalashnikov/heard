export type Kind = 'song' | 'artist' | 'album';

export type Entry = {
  id: string;
  kind: Kind;
  title: string;
  artist: string;
  /** Ordered credits. Keep artist for older queues, Media Session and scrobbles. */
  artists?: { name: string; id?: string }[];
  seconds: number;
  cover?: string;
  album?: string;
  artistId?: string;
  albumId?: string;
  source: 'youtube' | 'local';
  /** Container-verified E-AC-3 JOC in an imported recording. Not an output-device capability. */
  audioFormat?: 'ec3-joc';
  /** Full versions supplied by the publisher; the server verifies JOC before serving the spatial edition. */
  licensedAudio?: 'stereo' | 'stereo+atmos';
  playlistId?: string;
};

export function clock(seconds: number) {
	const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
	return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

/** Upgrade low-res YouTube Music / Google CDN cover URLs (w60/w120) to crisp HD sizes. */
export function upgradeCoverUrl(url?: string, size = 544): string | undefined {
	if (!url) return url;
	if (/^https:\/\/(?:lh\d|yt\d)\.googleusercontent\.com\//.test(url)) {
		if (/=w\d+-h\d+/.test(url)) {
			return url.replace(/=w\d+-h\d+[^&?]*/, `=w${size}-h${size}-l90-rj`);
		}
		if (/=s\d+/.test(url)) {
			return url.replace(/=s\d+[^&?]*/, `=s${size}-c-k-c0x00ffffff-no-rj`);
		}
		return `${url}=w${size}-h${size}-l90-rj`;
	}
	if (/^https:\/\/i\.ytimg\.com\/vi\/[\w-]+\/(?:default|mqdefault|hqdefault)\.jpg/.test(url)) {
		return url.replace(/\/(?:default|mqdefault|hqdefault)\.jpg/, '/sddefault.jpg');
	}
	return url;
}
