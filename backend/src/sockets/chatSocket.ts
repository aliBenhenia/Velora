import { publish } from '../config/realtime.js';
import { canChat } from '../models/chatModel.js';

// A short memory, so that typing does not ask the database on every key.
const allowed = new Map<string, number>();
const ALLOWED_MS = 30_000;

async function mayTalk(senderId: string, receiverId: string) {
  const key = `${senderId}:${receiverId}`;
  if ((allowed.get(key) ?? 0) > Date.now()) return true;
  if ((await canChat(senderId, receiverId)) !== 'ok') return false;
  if (allowed.size > 5000) allowed.clear();
  allowed.set(key, Date.now() + ALLOWED_MS);
  return true;
}

/**
 * Events that a browser may send. Messages themselves go through POST /api/chat/:id, which saves
 * them and checks the match, so a socket can not be used to fake or skip one.
 */
export async function handleChatEvent(senderId: string, data: any) {
  if (data?.type !== 'typing_start' && data?.type !== 'typing_stop') return;
  const receiverId = String(data.receiverId ?? '');
  if (!/^\d+$/.test(receiverId) || !(await mayTalk(senderId, receiverId))) return;
  await publish(receiverId, { type: data.type, senderId, receiverId });
}
