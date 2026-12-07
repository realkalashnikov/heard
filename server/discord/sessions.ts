import { neon } from "@neondatabase/serverless";
import { hash, isKey, PresenceError, randomKey, seal, type Tokens, unseal } from "./auth.js";

export const heartbeatExpiry = 100_000;
const sessionLife = 90 * 86400_000;
let prepared: Promise<unknown> | undefined;

async function database() {
	const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
	if (!url) throw new PresenceError(503, "O armazenamento de sessões Discord não foi configurado.");
	const sql = neon(url);
	prepared ??= sql`CREATE TABLE IF NOT EXISTS heard_discord_sessions (
		id TEXT PRIMARY KEY, origin TEXT NOT NULL, tokens TEXT NOT NULL, expires BIGINT NOT NULL,
		owner TEXT, lease_end BIGINT NOT NULL DEFAULT 0
	)`.catch(error => { prepared = undefined; throw error; });
	await prepared;
	return sql;
}

export async function createSession(origin: string, tokens: Tokens) {
	const sql = await database();
	const session = randomKey();
	const id = hash(session);
	await sql.transaction([
		sql`DELETE FROM heard_discord_sessions WHERE expires < ${Date.now()}`,
		sql`INSERT INTO heard_discord_sessions (id,origin,tokens,expires) VALUES
			(${id}, ${origin}, ${seal(tokens, id)}, ${Date.now() + sessionLife})`,
	]);
	return { session };
}

function sessionId(session: unknown) {
	if (!isKey(session)) throw new PresenceError(401, "Conecte sua conta Discord.");
	return hash(session);
}

export async function forgetSession(origin: string, session: string) {
	const id = sessionId(session);
	const sql = await database();
	await sql`DELETE FROM heard_discord_sessions WHERE id=${id} AND origin=${origin}`;
}

/** A renewable lease prevents two tabs or Function instances rotating one refresh token concurrently. */
export async function claimSession(origin: string, session: string) {
	const id = sessionId(session);
	const sql = await database();
	const owner = randomKey();
	const now = Date.now();
	const rows = await sql`UPDATE heard_discord_sessions SET owner=${owner}, lease_end=${now + heartbeatExpiry},
		expires=${now + sessionLife} WHERE id=${id} AND origin=${origin} AND expires>${now} AND lease_end<=${now} RETURNING tokens`;
	if (!rows.length) {
		const existing = await sql`SELECT 1 FROM heard_discord_sessions WHERE id=${id} AND origin=${origin} AND expires>${now}`;
		if (existing.length) throw new PresenceError(409, "A presença já está ativa em outra aba. Aguardando a conexão anterior encerrar…");
		throw new PresenceError(401, "Sessão encerrada. Conecte o Discord novamente.");
	}
	return {
		tokens: unseal<Tokens>(rows[0].tokens, id),
		renew: async () => {
			const rows = await sql`UPDATE heard_discord_sessions SET lease_end=${Date.now() + heartbeatExpiry}, expires=${Date.now() + sessionLife}
				WHERE id=${id} AND owner=${owner} RETURNING id`;
			if (rows.length) return;
			const stillExists = await sql`SELECT 1 FROM heard_discord_sessions WHERE id=${id} AND expires>${Date.now()}`;
			if (stillExists.length) throw new PresenceError(409, "Outra aba assumiu a presença. Sua autorização foi preservada.");
			throw new PresenceError(401, "Esta sessão do Heard foi desconectada.");
		},
		save: async (tokens: Tokens) => (await sql`UPDATE heard_discord_sessions SET tokens=${seal(tokens, id)}
			WHERE id=${id} AND owner=${owner} RETURNING id`).length > 0,
		release: () => sql`UPDATE heard_discord_sessions SET owner=NULL, lease_end=0 WHERE id=${id} AND owner=${owner}`,
		revoke: () => sql`DELETE FROM heard_discord_sessions WHERE id=${id} AND owner=${owner}`,
	};
}
