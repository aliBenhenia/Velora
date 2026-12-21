// PostgreSQL connection pool, shared by the raw queries and the ORM.
import pkg from 'pg';
import { databaseUrl } from './env.js';

const { Pool } = pkg;

/** sslmode=require is what hosted Postgres hands out; newer pg wants the strict mode by name. */
export const strictSsl = (url: string) => url.replace(/sslmode=(require|prefer|verify-ca)\b/, 'sslmode=verify-full');

export const pool = new Pool({
  ...(databaseUrl
    ? { connectionString: strictSsl(databaseUrl) }
    : {
        user: process.env.PGUSER || process.env.POSTGRES_USER,
        host: process.env.PGHOST || 'localhost',
        database: process.env.PGDATABASE || process.env.POSTGRES_DB,
        password: process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD,
        port: Number(process.env.PGPORT) || 5432,
      }),
  max: 5,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
});

// A dropped idle connection must not take the whole server down.
pool.on('error', (error) => console.error('Idle database connection error:', error.message));

/** Runs `work` on ONE connection. BEGIN/COMMIT through pool.query() can hit different ones. */
export async function withTransaction<T>(work: (client: pkg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
