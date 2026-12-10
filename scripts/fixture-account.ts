// Used only by check-account.py on loopback. Real handlers and Neon, fictional Discord identities.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { neon } from '@neondatabase/serverless';
import { accountHandler } from '../server/account/http';
import { discordHandler } from '../server/discord/http';
import { randomKey } from '../server/discord/auth';

const connection = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!connection) throw new Error('Configure um Neon de teste em DATABASE_URL.');
const sql = neon(connection);
// Outside the unsigned 64-bit Discord snowflake range; cannot identify a real person.
const prefix = `99${BigInt(`0x${randomBytes(8).toString('hex')}`).toString().padStart(20, '0').slice(-17)}`;
const ids = [`${prefix}1`, `${prefix}2`];
const upstream = fetch;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
	const url = String(input);
	if (url === 'https://discord.com/api/v10/oauth2/token') {
		const code = (init?.body as URLSearchParams)?.get('code');
		if (code !== 'fixture-a' && code !== 'fixture-b') return Response.json({ error: 'invalid_grant' }, { status: 400 });
		return Response.json({ token_type: 'Bearer', access_token: code, scope: 'identify' });
	}
	if (url === 'https://discord.com/api/v10/users/@me') {
		const auth = new Headers(init?.headers).get('Authorization');
		if (auth === 'Bearer fixture-a') return Response.json({ id: ids[0], username: 'Ouvinte de teste A' });
		if (auth === 'Bearer fixture-b') return Response.json({ id: ids[1], username: 'Ouvinte de teste B' });
		return Response.json({}, { status: 401 });
	}
	return upstream(input, init);
}, { preconnect: upstream.preconnect });

process.env.DISCORD_SESSION_KEY = randomKey();
delete process.env.DISCORD_CLIENT_SECRET;
const shell = readFileSync(new URL('../dist/index.html', import.meta.url));
const server = createServer((req, res) => {
	if (req.url === '/api/account') return void accountHandler(req, res);
	if (req.url?.startsWith('/api/discord?')) return void discordHandler(req, res);
	// Redirect chains in Edge can reach the origin directly, outside Playwright's route handler.
	if (req.url === '/ajustes') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(shell); return; }
	res.writeHead(404).end();
});
server.listen(0, '127.0.0.1', () => {
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('Sem porta local');
	const origin = `http://127.0.0.1:${address.port}`;
	process.env.DISCORD_REDIRECT_URI = `${origin}/api/discord`;
	console.log(origin);
});
process.stdin.resume();
process.stdin.once('end', async () => {
	server.close();
	const [tables] = await sql`SELECT to_regclass('heard_accounts') IS NOT NULL AS ready`;
	if (tables.ready) await sql`DELETE FROM heard_accounts WHERE discord_id IN (${ids[0]}, ${ids[1]})`;
	process.exit(0);
});
