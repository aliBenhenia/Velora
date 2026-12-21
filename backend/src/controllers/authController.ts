import type { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'crypto';
import JWT from '../middlewares/authMiddleware.js';
import { pool } from '../config/config.js';
import { googleEnabled, mailEnabled, siteUrl } from '../config/env.js';
import { sendActionEmail } from '../utils/email.js';
import { endSession, startSession } from '../utils/session.js';
import { validatePasswordWithRecommendations } from '../utils/passwordValidator.js';

type AuthRequest = Request & { user?: { data: any }; cookies?: { refreshToken?: string } };

const publicUser = (user: any) => ({
  id: user.id,
  email: user.email,
  username: user.username,
  first_name: user.first_name,
  last_name: user.last_name,
  is_verified: user.is_verified,
  completed_profile: user.completed_profile,
});

const oneUser = async (where: string, value: unknown) =>
  (await pool.query(`SELECT * FROM users WHERE ${where}`, [value])).rows[0];

const fail = (res: Response, error: unknown, what: string) => {
  console.error(`${what} error:`, error);
  res.status(500).json({ error: 'Internal server error' });
};

const NO_MAIL = 'Email sending is not set up on this site yet, so this is not available.';
const hash = (token: string) => createHash('sha256').update(token).digest('hex');

async function sendVerification(user: any) {
  const token = randomBytes(32).toString('hex');
  await pool.query('UPDATE users SET verification_token = $1, updated_at = NOW() WHERE id = $2', [hash(token), user.id]);
  await sendActionEmail({
    to: user.email,
    subject: 'Verify your email - Velora',
    heading: `Welcome to Velora, ${user.username}!`,
    body: 'Thank you for registering. Please verify your email address with the button below.',
    button: 'Verify Email',
    link: `${siteUrl}/auth/verify-email/verify?token=${token}`,
    footer: "If you didn't create an account, please ignore this email.",
  });
}

/** What this deployment can do, so that the pages only offer what works. */
export const authFeatures = (_req: Request, res: Response) => {
  res.json({ google: googleEnabled, email: mailEnabled });
};

export const registrationControler = async (req: AuthRequest, res: Response) => {
  try {
    // Already trimmed and checked by the validation middlewares.
    const { email, username, newPassword, firstName, lastName } = req.body;

    if (await oneUser('LOWER(email) = $1', email)) return res.status(400).json({ error: 'Email already exists' });
    if (await oneUser('LOWER(username) = LOWER($1)', username))
      return res.status(400).json({ error: 'Username already exists' });

    // Without a mail service nobody could ever open a verification link, so accounts start active.
    const { rows } = await pool.query(
      `INSERT INTO users (email, username, first_name, last_name, password_hash, is_verified)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [email, username, firstName, lastName, await bcrypt.hash(newPassword, 10), !mailEnabled]
    );
    const user = rows[0];
    startSession(res, user);

    if (mailEnabled) {
      // The account exists either way. The next page has a "resend" button if the mail fails.
      await sendVerification(user).catch((error) => console.error('Verification email failed:', error.message));
    }

    res.status(200).json({ message: 'User registered successfully', user: publicUser(user) });
  } catch (err: any) {
    if (err?.code === '23505') return res.status(400).json({ error: 'Email or username already exists' });
    fail(res, err, 'Registration');
  }
};

// Compared when the username is unknown, so that both cases take the same time.
const dummyHash = bcrypt.hashSync(randomBytes(16).toString('hex'), 10);

export const loginController = async (req: AuthRequest, res: Response) => {
  try {
    const { username, password } = req.body;
    const user = await oneUser('LOWER(username) = LOWER($1)', String(username).trim());
    const valid = await bcrypt.compare(String(password), user?.password_hash ?? dummyHash);
    if (!user || !valid) return res.status(400).json({ error: 'Invalid username or password' });

    if (!user.is_verified) {
      return res.status(403).json({
        error: 'Email not verified. Please verify your email to login.',
        requiresVerification: true,
      });
    }

    startSession(res, user);
    res.status(200).json({ message: 'Login successful', user: publicUser(user) });
  } catch (err) {
    fail(res, err, 'Login');
  }
};

export const verifyEmailByToken = async (req: AuthRequest, res: Response) => {
  try {
    const token = String(req.body.token ?? '');
    if (!token) return res.status(400).json({ error: 'Verification token is required' });

    // The token stays valid for a second click, which only confirms the same address again.
    const { rows } = await pool.query(
      'UPDATE users SET is_verified = TRUE, email_confirmed = TRUE, updated_at = NOW() WHERE verification_token = $1 RETURNING *',
      [hash(token)]
    );
    if (!rows[0]) return res.status(400).json({ error: 'Invalid or expired verification token' });

    startSession(res, rows[0]);
    res.status(200).json({ message: 'Email verified successfully', user: publicUser(rows[0]) });
  } catch (err) {
    fail(res, err, 'Token verification');
  }
};

export const resendCode = async (req: AuthRequest, res: Response) => {
  try {
    if (!mailEnabled) return res.status(503).json({ error: NO_MAIL });
    const user = await oneUser('id = $1', req.user!.data.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    if (user.is_verified) return res.status(400).json({ error: 'This email is already verified' });
    await sendVerification(user);
    res.status(200).json({ message: 'Verification link sent successfully' });
  } catch (err) {
    fail(res, err, 'Resend code');
  }
};

export const resendVerificationPublic = async (req: AuthRequest, res: Response) => {
  try {
    if (!mailEnabled) return res.status(503).json({ error: NO_MAIL });
    const email = String(req.body.email ?? '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const user = await oneUser('LOWER(email) = $1', email);
    if (user && !user.is_verified) await sendVerification(user);
    // The same answer either way: it must not reveal who has an account.
    res.status(200).json({ message: 'If this account still needs it, a verification link is on its way' });
  } catch (err) {
    fail(res, err, 'Resend verification');
  }
};

export const requestPasswordReset = async (req: AuthRequest, res: Response) => {
  try {
    if (!mailEnabled) return res.status(503).json({ error: NO_MAIL });
    const email = String(req.body.email ?? '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email is required' });

    const user = await oneUser('LOWER(email) = $1', email);
    if (user) {
      const token = randomBytes(32).toString('hex');
      await pool.query(
        "UPDATE users SET reset_token = $1, reset_token_expires = NOW() + INTERVAL '1 hour' WHERE id = $2",
        [hash(token), user.id]
      );
      await sendActionEmail({
        to: user.email,
        subject: 'Password Reset - Velora',
        heading: 'Reset your password',
        body: 'Choose a new password with the button below. The link works for one hour.',
        button: 'Reset Password',
        link: `${siteUrl}/auth/confirm?token=${token}`,
        footer: "If you didn't ask for this, please ignore this email.",
      });
    }
    res.status(200).json({ message: 'If that email has an account, a reset link is on its way' });
  } catch (err) {
    fail(res, err, 'Password reset request');
  }
};

export const confirmPasswordReset = async (req: AuthRequest, res: Response) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ error: 'Missing token or new password' });

    const check = validatePasswordWithRecommendations(newPassword);
    if (!check.isValid) return res.status(400).json({ error: check.errors[0], details: check.errors });

    const { rowCount } = await pool.query(
      `UPDATE users SET password_hash = $1, reset_token = NULL, reset_token_expires = NULL,
              is_verified = TRUE, email_confirmed = TRUE, updated_at = NOW()
       WHERE reset_token = $2 AND reset_token_expires > NOW()`,
      [await bcrypt.hash(newPassword, 10), hash(String(token))]
    );
    if (!rowCount) return res.status(400).json({ error: 'Invalid or expired token' });
    res.status(200).json({ message: 'Password updated successfully' });
  } catch (err) {
    fail(res, err, 'Password reset');
  }
};

export const refreshTokenController = async (req: AuthRequest, res: Response) => {
  try {
    const refreshToken = req.cookies?.refreshToken;
    if (!refreshToken) return res.status(401).json({ error: 'No refresh token provided' });

    const session = JWT.verifyRefreshToken(refreshToken) as { data: any } | null;
    // Read again from the database: the profile may have changed since the token was made.
    const user = session?.data?.id ? await oneUser('id = $1', session.data.id) : null;
    if (!user) {
      endSession(res);
      return res.status(401).json({ error: 'Invalid or expired refresh token' });
    }

    res.status(200).json({ message: 'Token refreshed successfully', user: startSession(res, user) });
  } catch (err) {
    fail(res, err, 'Refresh');
  }
};

export const logoutController = async (_req: AuthRequest, res: Response) => {
  endSession(res);
  res.status(200).json({ message: 'Logged out successfully' });
};
