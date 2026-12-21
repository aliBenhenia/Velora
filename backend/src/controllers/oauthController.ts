import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { pool } from '../config/config.js';
import { googleEnabled, isProduction, siteUrl } from '../config/env.js';
import { startSession } from '../utils/session.js';

const AUTH_URL = process.env.GOOGLE_OAUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_ACCESS_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const CALLBACK_URL = process.env.GOOGLE_CALLBACK_URL || `${siteUrl}/google/callback`;
const SCOPES = 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile';

const backToLogin = (res: Response, reason: string) => res.redirect(`${siteUrl}/auth/login?error=${reason}`);

export const googleOauthController = (_req: Request, res: Response) => {
  if (!googleEnabled) return backToLogin(res, 'google_off');

  // Random, and checked on the way back: stops someone else's sign-in from being slipped in.
  const state = crypto.randomBytes(16).toString('hex');
  res.cookie('oauth_state', state, { httpOnly: true, secure: isProduction, sameSite: 'lax', maxAge: 600_000 });
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: CALLBACK_URL,
    response_type: 'code',
    scope: SCOPES,
    state,
  });
  res.redirect(`${AUTH_URL}?${query}`);
};

export const googleCallbackController = async (req: Request, res: Response) => {
  const { code, state } = req.query;
  const expected = req.cookies?.oauth_state;
  res.clearCookie('oauth_state');
  if (!code || !expected || state !== expected) return backToLogin(res, 'google_failed');

  try {
    const tokenResponse = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code),
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        redirect_uri: CALLBACK_URL,
        grant_type: 'authorization_code',
      }),
    });
    const { access_token } = (await tokenResponse.json()) as any;
    const infoResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    const google = (await infoResponse.json()) as any;
    if (!google?.email || !google.verified_email) return backToLogin(res, 'google_failed');

    startSession(res, await findOrCreate(google));
    // /discover sends people without a profile to the setup page.
    res.redirect(`${siteUrl}/discover`);
  } catch (err) {
    console.error('Google sign-in failed:', err);
    backToLogin(res, 'google_failed');
  }
};

async function findOrCreate(google: any) {
  const email = String(google.email).toLowerCase();
  const randomHash = await bcrypt.hash(crypto.randomBytes(24).toString('base64'), 10);

  const existing = (await pool.query('SELECT * FROM users WHERE LOWER(email) = $1', [email])).rows[0];
  if (existing) {
    // Someone may have registered this address without owning it. Google proves who owns it, so a
    // password that was never confirmed by email stops working here.
    const { rows } = await pool.query(
      `UPDATE users SET is_verified = TRUE, email_confirmed = TRUE,
              password_hash = CASE WHEN email_confirmed THEN password_hash ELSE $2 END
       WHERE id = $1 RETURNING *`,
      [existing.id, randomHash]
    );
    return rows[0];
  }

  const base = (String(google.name || email.split('@')[0]).normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'member').padEnd(3, '0');
  for (let attempt = 0; ; attempt++) {
    const username = attempt === 0 ? base : `${base}_${crypto.randomInt(1000, 99999)}`;
    const { rows } = await pool.query(
      `INSERT INTO users (email, username, first_name, last_name, password_hash, is_verified, email_confirmed)
       VALUES ($1, $2, $3, $4, $5, TRUE, TRUE) ON CONFLICT (username) DO NOTHING RETURNING *`,
      [email, username, google.given_name || google.name || username, google.family_name || '', randomHash]
    );
    if (rows[0]) return rows[0];
    if (attempt > 5) throw new Error('Could not find a free username');
  }
}
