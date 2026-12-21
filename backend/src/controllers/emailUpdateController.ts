import type { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { mailEnabled, siteUrl } from '../config/env.js';
import { sendActionEmail } from '../utils/email.js';
import { User } from '../../database/entities/users.entity.js';

export const requestEmailUpdate = async (req: any, res: any): Promise<void | Response> => {
  try {
    const user = req.user?.data;
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const newEmail = String(req.body.newEmail ?? '').trim();

    if (!newEmail) {
      return res.status(400).json({ error: 'New email is required' });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(newEmail)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    const ret = await User.select(['*']).where('id', user.id).run();

    const currentUser = ret.rows[0];
    if (newEmail.toLowerCase() === currentUser.email.toLowerCase()) {
      return res.status(400).json({ error: 'New email is the same as your current email' });
    }

    const existingEmail = await User.select(['*']).where('email', newEmail.toLowerCase()).run();
    if (existingEmail.rowCount && existingEmail.rowCount > 0) {
      return res.status(400).json({ error: 'Email already in use' });
    }

    if (!mailEnabled) {
      // No link can be sent, so the change applies right away and stays marked as unconfirmed.
      await User.update({ email: newEmail.toLowerCase(), email_confirmed: false, updated_at: new Date() }).where('id', user.id).run();
      return res.status(200).json({ message: 'Email address updated', pendingEmail: null });
    }

    const token = randomBytes(32).toString('hex');
    await User.update({ pending_email: newEmail.toLowerCase(), pending_email_token: token, updated_at: new Date() }).where('id', user.id).run();

    await sendActionEmail({
      to: newEmail,
      subject: 'Confirm your new email address - Velora',
      heading: `Email change for ${currentUser.username}`,
      body: `Please confirm that ${newEmail} is your new email address.`,
      button: 'Confirm New Email',
      link: `${siteUrl}/settings/email-update/verify?token=${token}`,
      footer: "If you didn't ask for this change, please ignore this email. Your address stays the same.",
    });

    res.status(200).json({
      message: 'Verification link sent to your new email address',
      pendingEmail: newEmail
    });
  } catch (err: unknown) {
    console.error('Request email update error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const verifyPendingEmail = async (req: any, res: any): Promise<void | Response> => {
  try {
    const token = String(req.body.token ?? '');

    if (!token) {
      return res.status(400).json({ error: 'Verification token is required' });
    }

    const ret = await User.select(['*']).where('pending_email_token', token).run();
    const user = ret.rows[0];

    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired verification token' });
    }

    const ret2 = await User.update({
      email: user.pending_email,
      pending_email: null,
      pending_email_token: null,
      is_verified: true,
      email_confirmed: true,
      verification_token: null,
      updated_at: new Date(),
    }).where('id', user.id).returning(['*']).run();
    const updatedUser = ret2.rows[0];

    res.status(200).json({
      message: 'Email updated successfully',
      user: {
        id: updatedUser.id,
        email: updatedUser.email,
        username: updatedUser.username,
      }
    });
  } catch (err: unknown) {
    console.error('Verify pending email error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const cancelEmailUpdate = async (req: any, res: any): Promise<void | Response> => {
  try {
    const user = req.user?.data;
    if (!user) return res.status(401).json({ error: 'Unauthorized' });

    const ret = await User.select(['*']).where('id', user.id).run();
    const currentUser = ret.rows[0];

    if (!currentUser.pending_email) {
      return res.status(400).json({ error: 'No pending email change to cancel' });
    }

    await User.update({ pending_email: null, pending_email_token: null, updated_at: new Date() }).where('id', user.id).run();

    res.status(200).json({ message: 'Email change cancelled successfully' });
  } catch (err: unknown) {
    console.error('Cancel email update error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

export const getPendingEmailStatus = async (req: any, res: any): Promise<void | Response> => {
  try {
    const user = req.user?.data;
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    const ret = await User.select(['*']).where('id', user.id).run();
    const currentUser = ret.rows[0];

    res.status(200).json({
      hasPendingEmail: !!currentUser.pending_email,
      pendingEmail: currentUser.pending_email || null,
      currentEmail: currentUser.email,
    });
  } catch (err: unknown) {
    console.error('Get pending email status error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};
