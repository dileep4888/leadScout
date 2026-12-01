import { Pool, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

declare global {
  var _railwayPgPool: Pool | undefined;
  var _railwaySchemaPromise: Promise<void> | null | undefined;
}

function getConnectionString(): string {
  return (
    process.env.RAILWAY_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    ''
  );
}

export function isRailwayDbConfigured(): boolean {
  if (getConnectionString()) return true;
  return Boolean(
    process.env.PGHOST?.trim() &&
      process.env.PGUSER?.trim() &&
      process.env.PGPASSWORD &&
      process.env.PGDATABASE?.trim()
  );
}

function buildPoolConfig(): PoolConfig {
  const connectionString = getConnectionString();
  if (connectionString) {
    const isLocal =
      connectionString.includes('localhost') ||
      connectionString.includes('127.0.0.1') ||
      connectionString.includes('sslmode=disable');
    return {
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    };
  }

  const host = process.env.PGHOST?.trim() || '';
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  return {
    host,
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER?.trim(),
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE?.trim() || 'railway',
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };
}

export function getRailwayPool(): Pool {
  if (!isRailwayDbConfigured()) {
    throw new Error(
      'Railway PostgreSQL is not configured. Set RAILWAY_DATABASE_URL in environment secrets.'
    );
  }
  if (!globalThis._railwayPgPool) {
    const pool = new Pool(buildPoolConfig());
    pool.on('error', (err) => {
      console.error('Unexpected error on idle Railway PostgreSQL client:', err.message);
    });
    globalThis._railwayPgPool = pool;
  }
  return globalThis._railwayPgPool;
}

export async function ensureRailwaySchema(): Promise<void> {
  if (!isRailwayDbConfigured()) return;
  if (!globalThis._railwaySchemaPromise) {
    globalThis._railwaySchemaPromise = (async () => {
      const pool = getRailwayPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS railway_users (
          uid TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'freelancer',
          status TEXT NOT NULL DEFAULT 'active',
          onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
          photo_url TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS railway_documents (
          collection_name TEXT NOT NULL,
          doc_id TEXT NOT NULL,
          owner_uid TEXT,
          data JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (collection_name, doc_id)
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_railway_documents_col_owner
        ON railway_documents (collection_name, owner_uid);
      `);
    })().catch((err) => {
      globalThis._railwaySchemaPromise = null;
      throw err;
    });
  }
  return globalThis._railwaySchemaPromise;
}

export async function queryRailway<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  await ensureRailwaySchema();
  const pool = getRailwayPool();
  try {
    return await pool.query<T>(text, params);
  } catch (err) {
    console.error('Railway database query error:', err instanceof Error ? err.message : err);
    throw new Error('Database operation failed. Please verify your Railway database connection.', {
      cause: err,
    });
  }
}
