import { randomUUID } from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { hash, isKey, PresenceError, randomKey, seal, unseal } from '../discord/auth.js';
import type { Entry } from '../../packages/core/src/catalog.js';

let prepared: Promise<unknown> | undefined;

async function database() {
	const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
	if (!url) throw new PresenceError(503, 'O armazenamento da Conta Heard ainda não está configurado.');
	const sql = neon(url);
	prepared ??= sql.transaction([
		sql`CREATE TABLE IF NOT EXISTS heard_accounts (id UUID PRIMARY KEY, discord_id TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL)`,
		sql`CREATE TABLE IF NOT EXISTS heard_account_sessions (id TEXT PRIMARY KEY, account_id UUID NOT NULL REFERENCES heard_accounts(id) ON DELETE CASCADE, origin TEXT NOT NULL, expires TIMESTAMPTZ NOT NULL)`,
		sql`CREATE TABLE IF NOT EXISTS heard_account_favorites (account_id UUID NOT NULL REFERENCES heard_accounts(id) ON DELETE CASCADE, track_id TEXT NOT NULL, entry JSONB NOT NULL, added_at TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (account_id,track_id))`,
		sql`CREATE INDEX IF NOT EXISTS heard_account_session_expiry ON heard_account_sessions(expires)`,
		sql`CREATE TABLE IF NOT EXISTS heard_account_returns (id TEXT PRIMARY KEY, result TEXT NOT NULL, expires TIMESTAMPTZ NOT NULL)`,
	]).catch(error => { prepared = undefined; throw error; });
	await prepared;
	return sql;
}

type AppReturn = { code: string } | { cancel: true };

// The browser never receives an app session. Only the WebView holding the verifier can collect this code.
export async function saveAppReturn(state: string, result: AppReturn, expires: number) {
	const sql = await database();
	const id = hash(state);
	await sql.transaction([
		sql`DELETE FROM heard_account_returns WHERE expires <= now()`,
		sql`INSERT INTO heard_account_returns (id, result, expires) VALUES (${id}, ${seal(result, id)}, ${new Date(expires).toISOString()}) ON CONFLICT DO NOTHING`,
	]);
}

export async function takeAppReturn(state: string): Promise<AppReturn | undefined> {
	const sql = await database();
	const id = hash(state);
	const [row] = await sql`DELETE FROM heard_account_returns WHERE id=${id} AND expires>now() RETURNING result`;
	return row ? unseal<AppReturn>(row.result, id) : undefined;
}

export async function signIn(origin: string, identity: { discordId: string; name: string }) {
	const sql = await database();
	const session = randomKey();
	await sql.transaction([
		sql`DELETE FROM heard_account_sessions WHERE expires <= now()`,
		sql`WITH account AS (INSERT INTO heard_accounts (id, discord_id, display_name) VALUES (${randomUUID()}, ${identity.discordId}, ${identity.name})
			ON CONFLICT (discord_id) DO UPDATE SET display_name=EXCLUDED.display_name RETURNING id)
			INSERT INTO heard_account_sessions (id, account_id, origin, expires) SELECT ${hash(session)}, id, ${origin}, now() + interval '30 days' FROM account`,
	]);
	return { session };
}

export async function accountSession(origin: string, session: string) {
	if (!isKey(session)) throw new PresenceError(401, 'Entre na sua Conta Heard.');
	const sql = await database();
	const key = hash(session);
	const [account] = await sql`SELECT a.id, a.display_name FROM heard_accounts a JOIN heard_account_sessions s ON a.id=s.account_id
		WHERE s.id=${key} AND s.origin=${origin} AND s.expires>now()`;
	if (!account) throw new PresenceError(401, 'Sua sessão do Heard terminou. Entre novamente.');
	return {
		async library() {
			const rows = await sql`SELECT entry FROM heard_account_favorites WHERE account_id=${account.id} ORDER BY added_at DESC, track_id`;
			return { id: account.id as string, name: account.display_name as string, favorites: rows.map(row => row.entry as Entry) };
		},
		async favorite(entry: Entry, add: boolean) {
			if (add) await sql`INSERT INTO heard_account_favorites(account_id,track_id,entry) VALUES (${account.id}, ${entry.id}, ${JSON.stringify(entry)}::jsonb)
				ON CONFLICT(account_id,track_id) DO UPDATE SET entry=EXCLUDED.entry`;
			else await sql`DELETE FROM heard_account_favorites WHERE account_id=${account.id} AND track_id=${entry.id}`;
		},
		logout: () => sql`DELETE FROM heard_account_sessions WHERE id=${key} AND origin=${origin}`,
	};
}
