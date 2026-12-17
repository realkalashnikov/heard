import { createHash, createHmac } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { get } from '@vercel/blob';
import { type Contribution, digestPattern, MIX_DATASET, validHead } from '../../packages/core/src/mix-learning.js';

let ready: Promise<unknown> | undefined;
export async function mixDatabase() {
	const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
	if (!url) throw new Error('Banco indisponível');
	const sql = neon(url);
	ready ??= sql.transaction([
		sql`CREATE TABLE IF NOT EXISTS heard_mix_samples (
			n BIGSERIAL PRIMARY KEY, id UUID UNIQUE NOT NULL, schema_name TEXT NOT NULL,
			sample JSONB NOT NULL, created TIMESTAMPTZ NOT NULL DEFAULT now())`,
		sql`CREATE TABLE IF NOT EXISTS heard_mix_quota (
			bucket TEXT PRIMARY KEY, used INTEGER NOT NULL, expires TIMESTAMPTZ NOT NULL)`,
	]).catch(error => { ready = undefined; throw error; });
	await ready;
	return sql;
}

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

export async function saveContribution(input: Contribution, ip: string) {
	const secret = process.env.HEARD_AUTOMIX_TRAINER;
	if (!secret || secret.length < 32) throw new Error('Coleta indisponível');
	const sql = await mixDatabase();
	const { id, ...sample } = input;
	const bucket = createHmac('sha256', secret).update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest('hex');
	// Reserve quota atomically even when multiple serverless instances race. A
	// replay of an acknowledged event never adds a second training sample.
	const [, rows] = await sql.transaction([
		sql`DELETE FROM heard_mix_quota WHERE expires < now()`,
		sql`WITH existing AS (SELECT id FROM heard_mix_samples WHERE id=${id}),
			permit AS (INSERT INTO heard_mix_quota (bucket, used, expires)
				SELECT ${bucket}, 1, now() + interval '25 hours' WHERE NOT EXISTS (SELECT 1 FROM existing)
				ON CONFLICT (bucket) DO UPDATE SET used=heard_mix_quota.used+1 WHERE heard_mix_quota.used < 64 RETURNING used),
			saved AS (INSERT INTO heard_mix_samples (id, schema_name, sample)
				SELECT ${id}::uuid, ${MIX_DATASET}, ${JSON.stringify(sample)}::jsonb FROM permit ON CONFLICT (id) DO NOTHING RETURNING id)
			SELECT EXISTS (SELECT 1 FROM permit) OR EXISTS (SELECT 1 FROM existing) AS accepted`,
	]);
	return rows[0].accepted as boolean;
}

export async function trainingBatch(after: number, until: number) {
	const sql = await mixDatabase();
	// Freeze the upper bound across pages. The export omits event IDs and times.
	const last = until || Number((await sql`SELECT max(n) AS last FROM heard_mix_samples`)[0].last ?? 0);
	const rows = await sql`SELECT n, sample FROM heard_mix_samples WHERE schema_name=${MIX_DATASET} AND n>${after} AND n<=${last} ORDER BY n LIMIT 501`;
	const batch = rows.slice(0, 500);
	return { schema: MIX_DATASET, until: last, next: rows.length > 500 ? Number(batch[499].n) : null, samples: batch.map(r => r.sample) };
}

export async function readRelease(release: string) {
	if (release === 'bundled') return { release, content: null };
	if (!digestPattern.test(release)) throw new Error('Versão inválida');
	const data = await get(`automix/v1/${release}.json`, { access: 'private' });
	if (data?.statusCode !== 200 || data.blob.size > 24000) throw new Error('Versão indisponível');
	const content = await new Response(data.stream).text();
	if (sha256(content) !== release || !validHead(JSON.parse(content), release)) throw new Error('Modelo inválido');
	return { release, content };
}

export const pointer = 'automix/v1/active.json';

export async function activePointer() {
	const data = await get(pointer, { access: 'private', useCache: false });
	if (!data) return;
	if (data.statusCode !== 200 || data.blob.size > 512) throw new Error('Manifesto indisponível');
	const { release } = await new Response(data.stream).json();
	if (typeof release !== 'string' || (release !== 'bundled' && !digestPattern.test(release))) throw new Error('Versão inválida');
	return { release, etag: data.blob.etag };
}

export async function publishedMix() {
	const active = await activePointer();
	if (!active) throw new Error('Manifesto indisponível');
	return readRelease(active.release);
}
