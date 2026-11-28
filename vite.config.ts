import { defineConfig, loadEnv } from 'vite';
import { catalogResponse } from './server/music.ts';
import { lastfmHandler } from './server/lastfm.ts';
import { streamHandler } from './server/stream.ts';
import { lyricsHandler } from './server/lyrics.ts';
import { profileHandler } from './server/profile.ts';
import { jamHandler } from './server/jam.ts';

export default defineConfig({
	plugins: [{
		name: 'heard-music',
		configureServer(server) {
			// Vite loads .env.local for client, but does not export private keys to Node middleware.
			const env = loadEnv(server.config.mode, server.config.envDir, ['LASTFM_', 'HEARD_', 'YOUTUBE_']);
			for (const [key, value] of Object.entries(env)) process.env[key] ??= value;
			server.middlewares.use(async (req, res, next) => {
				const url = new URL(req.url ?? '/', 'http://localhost');
				if (url.pathname === '/api/lastfm') return lastfmHandler(req, res);
				if (url.pathname === '/api/stream') return streamHandler(req, res);
				if (url.pathname === '/api/lyrics') return lyricsHandler(req, res);
				if (url.pathname === '/api/profile') return profileHandler(req, res);
				if (url.pathname === '/api/jam') return jamHandler(req, res);
				if (url.pathname !== '/api/music' || req.method !== 'GET') return next();
				url.pathname = url.searchParams.has('feed') ? '/api/home' : url.searchParams.has('id') ? '/api/browse' : '/api/search';
				const response = await catalogResponse(url);
				res.statusCode = response.status;
				response.headers.forEach((value, key) => { res.setHeader(key, value); });
				res.end(Buffer.from(await response.arrayBuffer()));
			});
		},
	}],
});
