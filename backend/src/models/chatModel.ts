import { Messages } from '../../database/entities/index.js';
import { pool } from '../config/config.js';
import { ONLINE_WINDOW } from '../config/realtime.js';

type Id = string | number;

const toMessage = (row: any) => ({
  id: row.id,
  senderId: row.sender_user_id,
  receiverId: row.receiver_user_id,
  content: row.content,
  timestamp: row.sent_at,
  read: row.is_read,
});

const COLUMNS = 'id, sender_user_id, receiver_user_id, content, sent_at, is_read';

/** Only two people who like each other, with no block between them, may chat. */
export async function canChat(a: Id, b: Id): Promise<'ok' | 'missing' | 'blocked' | 'not_matched'> {
  const { rows } = await pool.query(
    `SELECT
       EXISTS(SELECT 1 FROM users WHERE id = $2) AS found,
       EXISTS(SELECT 1 FROM blocks WHERE (blocker_user_id = $1 AND blocked_user_id = $2)
                                      OR (blocker_user_id = $2 AND blocked_user_id = $1)) AS blocked,
       EXISTS(SELECT 1 FROM likes WHERE liker_user_id = $1 AND liked_user_id = $2)
         AND EXISTS(SELECT 1 FROM likes WHERE liker_user_id = $2 AND liked_user_id = $1) AS matched`,
    [a, b]
  );
  const { found, blocked, matched } = rows[0];
  if (!found) return 'missing';
  if (blocked) return 'blocked';
  return matched ? 'ok' : 'not_matched';
}

/** Newest page first in the query, oldest first in the answer. `cursor` is the oldest id shown. */
export async function getMessagesPaginated(userId: Id, otherId: Id, cursor: number | null, limit: number) {
  const pair = `((sender_user_id = $1 AND receiver_user_id = $2) OR (sender_user_id = $2 AND receiver_user_id = $1))`;
  const [page, count] = await Promise.all([
    pool.query(
      `SELECT ${COLUMNS} FROM messages WHERE ${pair} AND ($3::int IS NULL OR id < $3) ORDER BY id DESC LIMIT $4`,
      [userId, otherId, cursor, limit + 1]
    ),
    pool.query(`SELECT COUNT(*)::int AS total FROM messages WHERE ${pair}`, [userId, otherId]),
  ]);
  const hasMore = page.rows.length > limit;
  const messages = page.rows.slice(0, limit).reverse().map(toMessage);
  return { messages, hasMore, nextCursor: hasMore ? messages[0].id : null, totalMessages: count.rows[0].total };
}

/** Everyone the user matched with, plus the last message and how many are unread. */
export async function getConversations(userId: Id) {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.first_name, u.last_name, p.last_seen,
            (SELECT photo_url FROM photos WHERE user_id = u.id AND is_profile_picture LIMIT 1) AS profile_photo,
            EXISTS(SELECT 1 FROM ws_presence w WHERE w.user_id = u.id AND w.last_seen > NOW() - ${ONLINE_WINDOW}) AS is_online,
            EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
                                             OR (b.blocker_user_id = $1 AND b.blocked_user_id = u.id)) AS is_blocked,
            (SELECT COUNT(*)::int FROM messages m WHERE m.sender_user_id = u.id AND m.receiver_user_id = $1 AND NOT m.is_read) AS "unreadCount",
            (SELECT json_build_object('content', m.content, 'timestamp', m.sent_at, 'senderId', m.sender_user_id::text)
             FROM messages m WHERE (m.sender_user_id = u.id AND m.receiver_user_id = $1) OR (m.sender_user_id = $1 AND m.receiver_user_id = u.id)
             ORDER BY m.id DESC LIMIT 1) AS "lastMessage"
     FROM likes l1
     JOIN likes l2 ON l2.liker_user_id = l1.liked_user_id AND l2.liked_user_id = l1.liker_user_id
     JOIN users u ON u.id = l1.liked_user_id
     LEFT JOIN profiles p ON p.user_id = u.id
     WHERE l1.liker_user_id = $1
     ORDER BY (SELECT MAX(id) FROM messages m WHERE (m.sender_user_id = u.id AND m.receiver_user_id = $1) OR (m.sender_user_id = $1 AND m.receiver_user_id = u.id)) DESC NULLS LAST, u.username`,
    [userId]
  );
  return rows;
}

export async function saveMessage(senderId: Id, receiverId: Id, content: string) {
  const result = await Messages.insert({
    sender_user_id: senderId,
    receiver_user_id: receiverId,
    content,
    sent_at: new Date(),
    is_read: false,
  })
    .returning(COLUMNS.split(', '))
    .run();
  return toMessage(result!.rows[0]);
}

/** Marks what `senderId` sent to `receiverId` as read. Returns how many were still unread. */
export async function markMessagesAsRead(senderId: Id, receiverId: Id): Promise<number> {
  const { rowCount } = await pool.query(
    'UPDATE messages SET is_read = TRUE WHERE sender_user_id = $1 AND receiver_user_id = $2 AND NOT is_read',
    [senderId, receiverId]
  );
  return rowCount ?? 0;
}
