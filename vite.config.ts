import { defineConfig } from 'vite';
import { catalogResponse } from './server/music.ts';

export default defineConfig({
  plugins: [{
    name: 'heard-music',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname !== '/api/music' || req.method !== 'GET') return next();
        url.pathname = url.searchParams.has('id') ? '/api/browse' : '/api/search';
        const response = await catalogResponse(url);
        res.statusCode = response.status;
        res.setHeader('Content-Type', 'application/json');
        res.end(await response.text());
      });
    },
  }],
});
