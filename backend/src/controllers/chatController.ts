import type { Request, Response } from 'express';
import { User } from '../../database/entities/users.entity.js';
import { demoReply } from '../../database/demo.js';
import { pool } from '../config/config.js';
import { isUserOnline, publish } from '../config/realtime.js';
import { canChat, getConversations, getMessagesPaginated, markMessagesAsRead, saveMessage } from '../models/chatModel.js';
import { createAndSendNotification } from '../utils/notificationHelper.js';

const MAX_MESSAGE_LENGTH = 2000;

const parseId = (value: unknown) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
};

const fail = (res: Response, error: unknown, what: string) => {
  console.error(`${what}:`, error);
  res.status(500).json({ success: false, error: 'Internal server error' });
};

const refuse = (res: Response, reason: string) => {
  if (reason === 'missing') return res.status(404).json({ error: 'User not found' });
  if (reason === 'blocked') return res.status(403).json({ error: 'BLOCKED', message: 'You can not message this user' });
  return res.status(403).json({ error: 'NOT_MATCHED', message: 'You must match with this user to chat' });
};

export async function getCurrentUser(req: Request, res: Response) {
  try {
    const ret = await User.select(['id', 'username', 'email']).where('id', req.user.data.id).run();
    const user = ret!.rows[0];
    if (!user) return res.status(404).json({ success: false, error: 'User not found' });
    res.json({ success: true, user: { ...user, is_online: true } });
  } catch (error) {
    fail(res, error, 'getCurrentUser');
  }
}

export async function getChatUsers(req: Request, res: Response) {
  try {
    const currentUserId = req.user.data.id;
    res.json({ success: true, users: await getConversations(currentUserId), currentUserId });
  } catch (error) {
    fail(res, error, 'getChatUsers');
  }
}

export async function getChat(req: Request, res: Response) {
  try {
    const me = req.user.data.id;
    const other = parseId(req.params.receiverId);
    if (!other) return res.status(400).json({ error: 'Invalid user' });

    const allowed = await canChat(me, other);
    if (allowed !== 'ok') return refuse(res, allowed);

    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
    const { messages, hasMore, nextCursor, totalMessages } = await getMessagesPaginated(
      me, other, parseId(req.query.cursor), limit
    );
    res.json({
      messages,
      currentUserId: String(me),
      realTime: { senderOnline: true, receiverOnline: await isUserOnline(other), supportsWebSocket: true },
      pagination: { hasMore, nextCursor, totalMessages },
    });
  } catch (error) {
    fail(res, error, 'getChat');
  }
}

const announce = async (message: Awaited<ReturnType<typeof saveMessage>>) => {
  const event = {
    type: 'chat_message',
    messageId: String(message.id),
    databaseId: String(message.id),
    senderId: String(message.senderId),
    receiverId: String(message.receiverId),
    content: message.content,
    timestamp: message.timestamp,
    read: false,
  };
  // The sender gets it as well, so that their other tabs and devices stay in step.
  await Promise.all([publish(event.receiverId, event), publish(event.senderId, event)]);
};

export async function sendMessage(req: Request, res: Response) {
  try {
    const me = Number(req.user.data.id);
    const other = parseId(req.params.receiverId);
    if (!other) return res.status(400).json({ error: 'Invalid user' });

    const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
    if (!content) return res.status(400).json({ error: 'Message cannot be empty' });
    if (content.length > MAX_MESSAGE_LENGTH)
      return res.status(400).json({ error: `Message is too long (max ${MAX_MESSAGE_LENGTH} characters)` });

    const allowed = await canChat(me, other);
    if (allowed !== 'ok') return refuse(res, allowed);

    const message = await saveMessage(me, other, content);
    await announce(message);
    await createAndSendNotification(other, 'message', me).catch((error) => console.error('Notification failed:', error));
    await answerForDemo(me, other).catch((error) => console.error('Demo reply failed:', error));

    res.status(201).json(message);
  } catch (error) {
    fail(res, error, 'sendMessage');
  }
}

/** Demo profiles read the message and answer that they are demos. */
async function answerForDemo(memberId: number, demoId: number) {
  const { rows } = await pool.query(
    `SELECT is_demo, (SELECT COUNT(*)::int FROM messages WHERE sender_user_id = $1 AND receiver_user_id = $2) AS sent
     FROM users WHERE id = $1`,
    [demoId, memberId]
  );
  if (!rows[0]?.is_demo) return;
  await markMessagesAsRead(memberId, demoId);
  await publish(memberId, { type: 'messages_read', readerId: String(demoId) });
  await announce(await saveMessage(demoId, memberId, demoReply(rows[0].sent)));
}

export async function markAsRead(req: Request, res: Response) {
  try {
    const me = req.user.data.id;
    const sender = parseId(req.params.senderId);
    if (!sender) return res.status(400).json({ error: 'Invalid user' });

    if ((await markMessagesAsRead(sender, me)) > 0) {
      await publish(sender, { type: 'messages_read', readerId: String(me) });
    }
    res.json({ success: true });
  } catch (error) {
    fail(res, error, 'markAsRead');
  }
}

export async function getOnlineStatus(req: Request, res: Response) {
  try {
    const userId = parseId(req.params.userId);
    if (!userId) return res.status(400).json({ error: 'Invalid user' });
    res.json({ success: true, userId: String(userId), online: await isUserOnline(userId) });
  } catch (error) {
    fail(res, error, 'getOnlineStatus');
  }
}
