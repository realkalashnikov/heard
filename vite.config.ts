import { defineConfig, loadEnv } from 'vite';
import { Server as HttpServer } from 'node:http';
import { catalogResponse } from './server/music.ts';
import { lastfmHandler } from './server/lastfm.ts';
import { streamHandler } from './server/stream.ts';
import { lyricsHandler } from './server/lyrics.ts';
import { profileHandler } from './server/profile.ts';
import { jamHandler } from './server/jam.ts';
import { discordHandler } from './server/discord/http.ts';
import { attachPresence } from './server/discord/socket.ts';
import { accountHandler } from './server/account/http.ts';
import { automixHandler } from './server/automix/http.ts';
import { localPlayer } from './packages/core/src/player-origin.ts';

export default defineConfig({
	// Edits must not tear down a listener's live audio deck. Refresh explicitly for new code.
	server: { host: new URL(localPlayer).hostname, port: Number(new URL(localPlayer).port), strictPort: true, hmr: process.env.HEARD_HMR === '1' },
	plugins: [{
		name: 'heard-music',
		configureServer(server) {
			// Vite loads .env.local for client, but does not export private keys to Node middleware.
			const env = loadEnv(server.config.mode, server.config.envDir, ['LASTFM_', 'HEARD_', 'YOUTUBE_', 'DISCORD_', 'DATABASE_URL', 'POSTGRES_URL']);
			for (const [key, value] of Object.entries(env)) process.env[key] ??= value;
			if (server.httpServer instanceof HttpServer) attachPresence(server.httpServer);
			server.middlewares.use(async (req, res, next) => {
				const url = new URL(req.url ?? '/', 'http://localhost');
				if (req.headers.host === `localhost:${new URL(localPlayer).port}` && req.method === 'GET' &&
					!url.pathname.startsWith('/api/') && (req.headers['sec-fetch-mode'] === 'navigate' || req.headers.accept?.includes('text/html'))) {
					res.writeHead(307, { Location: localPlayer + url.pathname + url.search, 'Cache-Control': 'no-store' }).end();
					return;
				}
				if (url.pathname === '/api/discord') return discordHandler(req, res);
				if (url.pathname === '/api/account') return accountHandler(req, res);
				if (url.pathname === '/api/automix') return automixHandler(req, res);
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
