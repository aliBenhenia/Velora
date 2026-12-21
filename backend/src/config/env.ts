import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();
// Local runs keep one .env at the repository root.
dotenv.config({ path: '../.env' });

export const isVercel = Boolean(process.env.VERCEL);
export const isProduction = process.env.NODE_ENV === 'production';

/** Pooled connection for queries. */
export const databaseUrl = process.env.DATABASE_URL || '';
/** LISTEN needs one real session, which a transaction pooler does not give. */
export const directDatabaseUrl =
  process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || databaseUrl;

/**
 * Token secrets. An explicit variable wins. Without one, a stable secret is derived from the
 * database credentials, which are already private to the server, so a deployment never signs
 * sessions with a value that can be read in the source code.
 */
const resolveSecret = (name: 'JWT_SECRET' | 'REFRESH_TOKEN_SECRET') => {
  const explicit = process.env[name];
  if (explicit) return explicit;

  const material = databaseUrl || process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD;
  if (material) return crypto.createHmac('sha256', material).update(`velora:${name}`).digest('hex');
  if (isProduction) throw new Error(`${name} or DATABASE_URL must be set`);
  return `dev-only-${name}`;
};

export const JWT_SECRET = resolveSecret('JWT_SECRET');
export const REFRESH_TOKEN_SECRET = resolveSecret('REFRESH_TOKEN_SECRET');

const vercelHost = process.env.VERCEL_ENV === 'production'
  ? process.env.VERCEL_PROJECT_PRODUCTION_URL
  : process.env.VERCEL_URL;

/** Public address of the site: used in email links and OAuth redirects. */
export const siteUrl = (
  process.env.FRONTEND_URL || (vercelHost ? `https://${vercelHost}` : 'http://localhost:3000')
).replace(/\/$/, '');

export const mailEnabled = Boolean(process.env.MAIL_USER && process.env.MAIL_PASS);
export const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
