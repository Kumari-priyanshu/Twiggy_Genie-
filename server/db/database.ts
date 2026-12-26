import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient, type PoolConfig, type QueryResultRow } from 'pg';
import { DATABASE_URL } from '../config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export type SqlValue = string | number | boolean | null | Date | Buffer | string[] | number[];
export type DbClient = Pick<PoolClient, 'query'>;

let pool: Pool | null = null;
let initPromise: Promise<Pool> | null = null;

function resolveSslOption(connectionString: string): PoolConfig['ssl'] {
  const envSsl = (process.env.DATABASE_SSL || '').trim().toLowerCase();
  if (envSsl === 'true' || envSsl === '1') return { rejectUnauthorized: false };
  if (envSsl === 'false' || envSsl === '0') return false;

  const pgSslMode = (process.env.PGSSLMODE || '').trim().toLowerCase();
  if (pgSslMode === 'disable') return false;
  if (pgSslMode === 'require' || pgSslMode === 'verify-ca' || pgSslMode === 'verify-full') {
    return { rejectUnauthorized: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is not a valid PostgreSQL connection URL.');
  }

  const sslModeParam = (parsed.searchParams.get('sslmode') || '').trim().toLowerCase();
  if (sslModeParam === 'disable') return false;
  if (sslModeParam === 'require' || sslModeParam === 'verify-ca' || sslModeParam === 'verify-full') {
    return { rejectUnauthorized: false };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (
    host.endsWith('.render.com') ||
    host.endsWith('.amazonaws.com') ||
    host.endsWith('.neon.tech') ||
    host.endsWith('.supabase.co')
  ) {
    return { rejectUnauthorized: false };
  }

  // Render internal PostgreSQL hostnames (e.g. dpg-xxxx-a) run over the private network without SSL by default.
  return false;
}

function getConnectionString(): string {
  const url = (process.env.DATABASE_URL || DATABASE_URL || '').trim();
  if (!url) {
    throw new Error(
      'Missing DATABASE_URL environment variable. Set DATABASE_URL to your PostgreSQL connection string (e.g. postgresql://user:pass@localhost:5432/twiggy_genie).'
    );
  }
  return url;
}

export function getPool(): Pool {
  if (!pool) {
    throw new Error('Database not initialized. Call getDb() first.');
  }
  return pool;
}

export async function getDb(): Promise<Pool> {
  if (pool && initPromise) {
    await initPromise;
    return pool;
  }
  if (!initPromise) {
    initPromise = (async () => {
      const connectionString = getConnectionString();
      const createdPool = new Pool({
        connectionString,
        ssl: resolveSslOption(connectionString),
        max: Number(process.env.PG_POOL_MAX || 10),
        idleTimeoutMillis: 30_000,
        connectionTimeoutMillis: 25_000,
      });

      createdPool.on('error', (err) => {
        console.error('[PostgreSQL] Unexpected idle client error:', err.message);
      });

      try {
        await createdPool.query('SELECT 1');
        const schemaPath = path.join(__dirname, 'schema.sql');
        const schemaSql = fs.readFileSync(schemaPath, 'utf8');
        await createdPool.query(schemaSql);
      } catch (err) {
        await createdPool.end().catch(() => {});
        initPromise = null;
        throw err;
      }

      pool = createdPool;
      return createdPool;
    })();
  }
  return initPromise;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    const closing = pool;
    pool = null;
    initPromise = null;
    await closing.end();
  }
}

export async function checkDbHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const p = await getDb();
    await p.query('SELECT 1');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function dbAll<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
  client?: DbClient
): Promise<T[]> {
  const executor = client ?? getPool();
  const result = await executor.query<T>(sql, params);
  return result.rows;
}

export async function dbGet<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: SqlValue[] = [],
  client?: DbClient
): Promise<T | undefined> {
  const rows = await dbAll<T>(sql, params, client);
  return rows[0];
}

export async function dbRun(sql: string, params: SqlValue[] = [], client?: DbClient): Promise<number> {
  const executor = client ?? getPool();
  const result = await executor.query(sql, params);
  return result.rowCount ?? 0;
}

export async function dbExec(sql: string, client?: DbClient): Promise<void> {
  const executor = client ?? getPool();
  await executor.query(sql);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const p = await getDb();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
