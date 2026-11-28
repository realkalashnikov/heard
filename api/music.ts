import type { IncomingMessage, ServerResponse } from 'node:http';
import { catalogResponse } from '../server/music.js';

export default async function music(req: IncomingMessage, res: ServerResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method !== 'GET') { res.writeHead(405).end(); return; }
  const url = new URL(req.url ?? '/', 'https://heard.invalid');
	url.pathname = url.searchParams.has('feed') ? '/api/home' : url.searchParams.has('id') ? '/api/browse' : '/api/search';
  const response = await catalogResponse(url);
  response.headers.forEach((value, key) => { res.setHeader(key, value); });
  res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
}
