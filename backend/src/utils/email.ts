import nodemailer from 'nodemailer';
import { mailEnabled } from '../config/env.js';

export { mailEnabled };

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface ActionEmail {
  to: string;
  subject: string;
  heading: string;
  body: string;
  button: string;
  link: string;
  footer: string;
}

/** Sends one email with a button. Every variable part is escaped. */
export async function sendActionEmail({ to, subject, heading, body, button, link, footer }: ActionEmail) {
  if (!mailEnabled) throw new Error('Email is not configured');

  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS },
  });

  try {
    await transporter.sendMail({
      from: `Velora <${process.env.MAIL_USER}>`,
      to,
      subject,
      text: `${heading}\n\n${body}\n\n${link}\n\n${footer}`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#333;max-width:600px;margin:0 auto;padding:20px">
  <h1>${escapeHtml(heading)}</h1>
  <p>${escapeHtml(body)}</p>
  <p style="text-align:center;margin:30px 0"><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 24px;background:#a855f7;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">${escapeHtml(button)}</a></p>
  <p style="word-break:break-all;color:#8b5cf6">${escapeHtml(link)}</p>
  <p style="margin-top:20px;font-size:12px;color:#666">${escapeHtml(footer)}</p>
</div>`,
    });
  } finally {
    transporter.close();
  }
}
