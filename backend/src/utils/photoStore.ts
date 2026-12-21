import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { pool } from '../config/config.js';

/** Looks at the first bytes. The name and type that a browser sends can say anything. */
function detectType(data: Buffer): [mime: string, extension: string] | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return ['image/jpeg', 'jpg'];
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ['image/png', 'png'];
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return ['image/webp', 'webp'];
  if (/^GIF8[79]a/.test(data.toString('latin1', 0, 6))) return ['image/gif', 'gif'];
  return null;
}

export class InvalidPhoto extends Error {}

/** Saves an uploaded picture and returns the address that shows it. */
export async function savePhotoFile(data: Buffer): Promise<string> {
  const type = detectType(data);
  if (!type) throw new InvalidPhoto('This file is not a valid picture');
  const name = `${randomUUID()}.${type[1]}`;
  await pool.query('INSERT INTO photo_files (name, mime, data) VALUES ($1, $2, $3)', [name, type[0], data]);
  return `/uploads/${name}`;
}

export async function deletePhotoFile(url: string) {
  if (!url?.startsWith('/uploads/')) return;
  await pool.query('DELETE FROM photo_files WHERE name = $1', [url.slice('/uploads/'.length)]);
}

export async function servePhoto(req: Request, res: Response) {
  const { rows } = await pool.query('SELECT mime, data FROM photo_files WHERE name = $1', [req.params.name]);
  if (!rows[0]) return res.status(404).json({ message: 'not found' });
  res.set({
    'Content-Type': rows[0].mime,
    'X-Content-Type-Options': 'nosniff',
    // Names are random and never reused. The CDN keeps a copy for a day, so a deleted photo goes away.
    'Cache-Control': 'public, max-age=86400, s-maxage=86400',
  });
  res.send(rows[0].data);
}
