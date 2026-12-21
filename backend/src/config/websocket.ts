import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import jwtHelper from '../middlewares/authMiddleware.js';
import { handleChatEvent } from '../sockets/chatSocket.js';
import { siteUrl, isProduction } from './env.js';
import {
  addSocket, removeSocket, ensureListener, publish, touchPresence, dropPresence, isUserOnline, onlineUsers,
} from './realtime.js';
import { pool } from './config.js';

// A page reload or the regular reconnect closes one socket and opens the next one within seconds.
const OFFLINE_GRACE_MS = 4000;

export { isUserOnline } from './realtime.js';

const send = (ws: WebSocket, message: unknown) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
};

/** Browsers always send Origin. Refusing foreign ones stops other sites from using the cookies. */
const allowedOrigin = (origin: string | undefined, host: string | undefined) => {
  if (!origin) return true;
  try {
    const { host: originHost } = new URL(origin);
    return originHost === host || origin === siteUrl || (!isProduction && /^localhost(:|$)/.test(originHost));
  } catch {
    return false;
  }
};

export const setupWebSocket = (server: Server) => {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 16 * 1024,
    verifyClient: ({ origin, req }: { origin?: string; req: any }) =>
      allowedOrigin(origin, req.headers['x-forwarded-host'] || req.headers.host),
  });

  wss.on('connection', (ws, req) => {
    const token = jwtHelper.getTokeFromCookies(req as any);
    const session = token ? (jwtHelper.decodeToken(token) as any)?.data : null;
    if (!session?.id) {
      ws.close(1008, 'Authentication required');
      return;
    }

    const userId = String(session.id);
    const connectionId = randomUUID();
    let closed = false;

    // Listeners first, then the slow work, so that no early message is lost.
    ws.on('message', async (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data?.type === 'ping') {
          await touchPresence(connectionId, userId);
          send(ws, { type: 'pong' });
          send(ws, { type: 'users_online', users: await onlineUsers() });
        } else if (data?.type === 'get_user_status') {
          await sendStatuses(ws, data.userIds);
        } else {
          await handleChatEvent(userId, data);
        }
      } catch (error) {
        console.error('WebSocket message failed:', error instanceof Error ? error.message : error);
      }
    });

    ws.on('error', (error) => console.error('WebSocket error:', error.message));

    ws.on('close', async () => {
      closed = true;
      removeSocket(userId, ws);
      try {
        const last = await dropPresence(connectionId, userId);
        if (!last) return;
        await new Promise((resolve) => setTimeout(resolve, OFFLINE_GRACE_MS));
        if (await isUserOnline(userId)) return;
        await publish(null, {
          type: 'user_status_change',
          data: { userId, status: 'offline', lastSeen: new Date().toISOString(), username: session.username },
        });
      } catch (error) {
        console.error('WebSocket cleanup failed:', error instanceof Error ? error.message : error);
      }
    });

    void (async () => {
      try {
        addSocket(userId, ws);
        await ensureListener();
        const wasOnline = await isUserOnline(userId);
        await touchPresence(connectionId, userId);
        if (closed) {
          await dropPresence(connectionId, userId);
          return;
        }
        send(ws, { type: 'connection', userId });
        send(ws, { type: 'users_online', users: await onlineUsers() });
        if (!wasOnline) {
          await publish(null, {
            type: 'user_status_change',
            data: { userId, status: 'online', lastSeen: new Date().toISOString(), username: session.username },
          });
        }
      } catch (error) {
        console.error('WebSocket setup failed:', error instanceof Error ? error.message : error);
        ws.close(1011, 'Try again');
      }
    })();
  });

  return wss;
};

async function sendStatuses(ws: WebSocket, userIds: unknown) {
  if (!Array.isArray(userIds)) return;
  const ids = userIds.map(Number).filter(Number.isInteger).slice(0, 100);
  if (ids.length === 0) return;

  const online = new Set((await onlineUsers()).map((user) => user.userId));
  const { rows } = await pool.query(
    'SELECT u.id::text AS id, u.username, p.last_seen FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ANY($1)',
    [ids]
  );
  const data = Object.fromEntries(
    rows.map((row) => [
      row.id,
      { status: online.has(row.id) ? 'online' : 'offline', lastSeen: row.last_seen, username: row.username },
    ])
  );
  send(ws, { type: 'user_statuses', data });
}

export const sendNotificationToUser = (userId: string | number, notification: any) =>
  publish(userId, { type: 'notification', data: notification });
