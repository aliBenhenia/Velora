import dns from 'node:dns';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';

// Fix Node 18+ IPv6 fetch timeouts in Docker
dns.setDefaultResultOrder('ipv4first');

import { isVercel, siteUrl } from './src/config/env.js';
import { initDB } from './database/index.js';
import { registerRoute } from './src/routes/authRoutes.js';
import { profileRoute } from './src/routes/profileRoutes.js';
import { googleOauthRoute } from './src/routes/oauthRoutes.js';
import { SuggestionsRout } from './src/routes/matchRoutes.js';
import { LikestRoutes } from './src/routes/likesRoutes.js';
import { NotificationsRouts } from './src/routes/notificationRoutes.js';
import chatRoutes from './src/routes/chatRoutes.js';
import reportRoutes from './src/routes/reportRoutes.js';
import { userRoutes } from './src/routes/userRoutes.js';
import { emailUpdateRoute } from './src/routes/emailUpdateRoutes.js';
import { googleCallbackController } from './src/controllers/oauthController.js';
import { errorHandler } from './src/middlewares/errorMiddleware.js';
import { servePhoto } from './src/utils/photoStore.js';
import { setupWebSocket } from './src/config/websocket.js';
import { pool } from './src/config/config.js';
import { checkRealtime } from './src/config/realtime.js';
import logger from './utils/logger.js';

const app: express.Application = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(morgan(isVercel ? 'tiny' : 'combined', { stream: { write: (message) => logger.info(message.trim()) } }));
app.use(cors({ origin: [siteUrl], credentials: true, optionsSuccessStatus: 200 }));

// Tables are created on first use. A failure is retried by the next request, not remembered.
let ready: Promise<void> | null = null;
const ensureReady = () =>
  (ready ??= initDB().catch((error) => {
    ready = null;
    throw error;
  }));

app.get(['/health', '/api/health'], async (_req, res) => {
  try {
    await ensureReady();
    await pool.query('SELECT 1');
    const realtime = await checkRealtime();
    res.status(realtime ? 200 : 503).json({
      status: realtime ? 'ok' : 'degraded',
      database: 'connected',
      realtime: realtime ? 'connected' : 'unavailable',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Health check failed:', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.use((_req, _res, next) => {
  ensureReady().then(() => next(), next);
});

app.use('/api/auth', registerRoute);
app.use('/api/profile', profileRoute);
app.use('/api/oauth', googleOauthRoute);
app.use('/google/callback', googleCallbackController);
app.use('/api', SuggestionsRout);
app.use('/api', LikestRoutes);
app.use('/api/notifications', NotificationsRouts);
app.use('/api/chat', chatRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/users', userRoutes);
app.use('/api/email-update', emailUpdateRoute);
app.get('/uploads/:name', (req, res, next) => {
  servePhoto(req, res).catch(next);
});

app.use((_req, res) => res.status(404).json({ message: 'not found' }));
app.use(errorHandler);

const server = http.createServer(app);
setupWebSocket(server);

// Vercel runs the exported server itself. Everywhere else it has to listen on a port.
if (!isVercel) {
  const port = Number(process.env.PORT) || 5000;
  server.listen(port, () => console.log(`🚀 Server + WebSocket running on port ${port}`));
}

// `export =`, plus a `default`: works for every way a host may load this file.
export = Object.assign(server, { default: server });
