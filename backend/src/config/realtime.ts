import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import type { WebSocket } from 'ws';
import { pool, strictSsl } from './config.js';
import { directDatabaseUrl } from './env.js';

/**
 * Two people who chat can be connected to different server instances. Each instance delivers to
 * its own sockets and passes the event on through Postgres LISTEN/NOTIFY to the others.
 */
const CHANNEL = 'velora_realtime';
const MAX_NOTIFY_BYTES = 7500; // Postgres refuses payloads of 8000 bytes or more
const instanceId = randomUUID();

const sockets = new Map<string, Set<WebSocket>>();

export type RealtimeMessage = { type: string; [key: string]: unknown };
type Envelope = { from: string; to: string | null; message: RealtimeMessage };

const deliver = (to: string | null, message: RealtimeMessage) => {
  const payload = JSON.stringify(message);
  const targets = to === null ? [...sockets.values()] : [sockets.get(to) ?? new Set<WebSocket>()];
  for (const set of targets) for (const ws of set) if (ws.readyState === 1) ws.send(payload);
};

/** Sends to every open tab of one user, or to everyone when `to` is null. Never throws. */
export async function publish(to: string | number | null, message: RealtimeMessage): Promise<void> {
  const target = to === null ? null : String(to);
  deliver(target, message);

  let envelope = JSON.stringify({ from: instanceId, to: target, message } satisfies Envelope);
  if (Buffer.byteLength(envelope) > MAX_NOTIFY_BYTES) {
    // Too long for NOTIFY: tell the client to load it from the API instead.
    envelope = JSON.stringify({ from: instanceId, to: target, message: { type: 'sync' } } satisfies Envelope);
  }
  try {
    await pool.query('SELECT pg_notify($1, $2)', [CHANNEL, envelope]);
  } catch (error) {
    console.error('Realtime publish failed:', error instanceof Error ? error.message : error);
  }
}

// ---------------------------------------------------------------- listener

let listener: pkg.Client | null = null;
let starting: Promise<void> | null = null;
let retry: NodeJS.Timeout | null = null;

const createClient = () =>
  directDatabaseUrl
    ? new pkg.Client({ connectionString: strictSsl(directDatabaseUrl), keepAlive: true })
    : new pkg.Client({
        user: process.env.PGUSER || process.env.POSTGRES_USER,
        host: process.env.PGHOST || 'localhost',
        database: process.env.PGDATABASE || process.env.POSTGRES_DB,
        password: process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD,
        port: Number(process.env.PGPORT) || 5432,
      });

let lastCheck: { at: number; result: Promise<boolean> } | null = null;

/** Sends a test event through the same path as chat messages. At most one real check a minute. */
export function checkRealtime(): Promise<boolean> {
  if (!lastCheck || Date.now() - lastCheck.at > 60_000) lastCheck = { at: Date.now(), result: roundTrip() };
  return lastCheck.result;
}

async function roundTrip(): Promise<boolean> {
  const client = createClient();
  client.on('error', () => undefined);
  const channel = `velora_check_${randomUUID().replace(/-/g, '')}`;
  try {
    await client.connect();
    const heard = new Promise<boolean>((resolve) => {
      client.on('notification', () => resolve(true));
      setTimeout(() => resolve(false), 4000);
    });
    await client.query(`LISTEN ${channel}`);
    await pool.query("SELECT pg_notify($1, 'ping')", [channel]);
    return await heard;
  } catch (error) {
    console.error('Realtime check failed:', error instanceof Error ? error.message : error);
    return false;
  } finally {
    client.end().catch(() => undefined);
  }
}

async function openListener() {
  const client = createClient();

  const lost = () => {
    if (listener !== client) return;
    listener = null;
    if (sockets.size === 0 || retry) return;
    retry = setTimeout(() => {
      retry = null;
      ensureListener()
        // Anything sent while we were deaf is in the database, so let the clients reload.
        .then(() => deliver(null, { type: 'sync' }))
        .catch(() => undefined);
    }, 1000);
  };
  client.on('error', lost);
  client.on('end', lost);
  client.on('notification', ({ payload }) => {
    try {
      const { from, to, message } = JSON.parse(payload ?? '') as Envelope;
      if (from !== instanceId) deliver(to, message);
    } catch {
      console.error('Ignored a malformed realtime event');
    }
  });

  await client.connect();
  await client.query(`LISTEN ${CHANNEL}`);
  listener = client;
}

export function ensureListener(): Promise<void> {
  if (listener) return Promise.resolve();
  starting ??= openListener()
    .catch((error) => {
      console.error('Realtime listener failed:', error instanceof Error ? error.message : error);
      if (sockets.size > 0 && !retry) {
        retry = setTimeout(() => {
          retry = null;
          void ensureListener();
        }, 3000);
      }
    })
    .finally(() => {
      starting = null;
    });
  return starting;
}

function closeListener() {
  const client = listener;
  listener = null;
  client?.end().catch(() => undefined);
}

export function addSocket(userId: string, ws: WebSocket) {
  if (!sockets.has(userId)) sockets.set(userId, new Set());
  sockets.get(userId)!.add(ws);
}

export function removeSocket(userId: string, ws: WebSocket) {
  const set = sockets.get(userId);
  set?.delete(ws);
  if (set?.size === 0) sockets.delete(userId);
  if (sockets.size === 0) closeListener(); // lets the free database go to sleep
}

// ---------------------------------------------------------------- presence

// Clients ping every 30 seconds. A tab that misses two pings counts as gone.
export const ONLINE_WINDOW = "INTERVAL '75 seconds'";

export async function touchPresence(connectionId: string, userId: string) {
  await pool.query(
    `INSERT INTO ws_presence (connection_id, user_id, last_seen) VALUES ($1, $2, NOW())
     ON CONFLICT (connection_id) DO UPDATE SET last_seen = NOW()`,
    [connectionId, userId]
  );
  await pool.query('UPDATE profiles SET is_online = TRUE, last_seen = NOW() WHERE user_id = $1', [userId]);
}

/** Returns true when that was the user's last open connection. */
export async function dropPresence(connectionId: string, userId: string): Promise<boolean> {
  await pool.query(
    `DELETE FROM ws_presence WHERE connection_id = $1 OR last_seen < NOW() - INTERVAL '1 hour'`,
    [connectionId]
  );
  if (await isUserOnline(userId)) return false;
  await pool.query('UPDATE profiles SET is_online = FALSE, last_seen = NOW() WHERE user_id = $1', [userId]);
  return true;
}

export async function isUserOnline(userId: string | number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM ws_presence WHERE user_id = $1 AND last_seen > NOW() - ${ONLINE_WINDOW} LIMIT 1`,
    [userId]
  );
  return Boolean(rowCount);
}

export async function onlineUsers() {
  const { rows } = await pool.query(
    `SELECT u.id::text AS "userId", u.username, 'online' AS status, MAX(p.last_seen) AS "lastSeen"
     FROM ws_presence p JOIN users u ON u.id = p.user_id
     WHERE p.last_seen > NOW() - ${ONLINE_WINDOW}
     GROUP BY u.id, u.username`
  );
  return rows;
}
