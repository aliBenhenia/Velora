import type { CookieOptions, Response } from 'express';
import JWT from '../middlewares/authMiddleware.js';
import { isProduction } from '../config/env.js';

const ACCESS_MS = 15 * 60 * 1000;
const REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

// `lax`, not `strict`: links in emails and the return from Google must arrive signed in.
const cookieOptions: CookieOptions = {
  httpOnly: true,
  secure: isProduction,
  sameSite: 'lax',
  path: '/',
};

/** Signs both tokens from the user's CURRENT database row and sets the cookies. */
export function startSession(res: Response, user: any) {
  const sessionData = {
    id: user.id,
    username: user.username,
    email: user.email,
    is_verified: Boolean(user.is_verified),
    completed_profile: Boolean(user.completed_profile),
  };
  res.cookie('token', JWT.createJWToken({ sessionData, maxAge: '15m' }), { ...cookieOptions, maxAge: ACCESS_MS });
  res.cookie('refreshToken', JWT.createRefreshToken({ sessionData: { id: user.id } }), {
    ...cookieOptions,
    maxAge: REFRESH_MS,
  });
  return sessionData;
}

export function endSession(res: Response) {
  res.clearCookie('token', cookieOptions);
  res.clearCookie('refreshToken', cookieOptions);
}
