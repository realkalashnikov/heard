import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { validContribution } from '../../packages/core/src/mix-learning.js';
import { allowedAccountOrigin } from '../discord/auth.js';
import { publishedMix, saveContribution, trainingBatch } from './store.js';

function trainer(header?: string) {
	const key = process.env.HEARD_AUTOMIX_TRAINER;
	if (!key || key.length < 32 || !header) return false;
	const actual = Buffer.from(header);
	const expected = Buffer.from(`Bearer ${key}`);
	return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function automixHandler(req: IncomingMessage, res: ServerResponse) {
	res.setHeader('Cache-Control', 'no-store');
	res.setHeader('Content-Type', 'application/json; charset=utf-8');
	res.setHeader('Vary', 'Origin');
	const fail = (status: number) => res.writeHead(status).end(JSON.stringify({ error: status }));
	try {
		const params = new URL(req.url ?? '/', 'https://heard.invalid').searchParams;
		const origin = req.headers.origin ?? '';
		if (params.has('dataset')) {
			if (req.method !== 'GET' || !trainer(req.headers.authorization)) return fail(403);
			const after = Number(params.get('after'));
			const until = Number(params.get('until'));
			if (![after, until].every(n => Number.isSafeInteger(n) && n >= 0) || after > until) return fail(400);
			return res.end(JSON.stringify(await trainingBatch(after, until)));
		}
		const dev = !process.env.VERCEL && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin);
		if (origin && !dev && !allowedAccountOrigin(origin)) return fail(403);
		if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
		if (req.method === 'OPTIONS') return res.writeHead(204, {
			'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type',
		}).end();
		if (req.method === 'GET') {
			const model = await publishedMix();
			res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
			return res.end(JSON.stringify(model));
		}
		if (req.method !== 'POST') return fail(405);
		if (!origin) return fail(403);
		if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415);
		const parts: Buffer[] = [];
		let size = 0;
		for await (const chunk of req) {
			const bytes = Buffer.from(chunk);
			size += bytes.length;
			if (size > 8192) return fail(413);
			parts.push(bytes);
		}
		let data: unknown;
		try { data = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return fail(400); }
		if (!validContribution(data)) return fail(400);
		const ip = process.env.VERCEL ? String(req.headers['x-vercel-forwarded-for'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim() : req.socket.remoteAddress;
		if (!await saveContribution(data, ip || 'unknown')) return fail(429);
		return res.writeHead(204).end();
	} catch { return fail(503); }
}
