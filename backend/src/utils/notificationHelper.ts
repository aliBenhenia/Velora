import { pool } from '../config/config.js';
import { sendNotificationToUser } from '../config/websocket.js';

export const notificationTypes = {
  LIKE: 'like',
  MATCH: 'match',
  UNLIKE: 'unlike',
  VIEW: 'view',
  MESSAGE: 'message',
};

/** Saves a notification and shows it right away to the user's open tabs. */
export const createAndSendNotification = async (userId: any, type: string, fromUserId: any) => {
  const { rows } = await pool.query(
    `WITH n AS (
       INSERT INTO notifications (user_id, type, from_user_id, is_read) VALUES ($1, $2, $3, FALSE)
       RETURNING id, type, is_read, created_at, from_user_id
     )
     SELECT n.*, u.username, u.first_name, u.last_name,
            (SELECT photo_url FROM photos WHERE user_id = u.id AND is_profile_picture LIMIT 1) AS profile_picture
     FROM n JOIN users u ON u.id = n.from_user_id`,
    [userId, type, fromUserId]
  );
  const row = rows[0];
  await sendNotificationToUser(userId, {
    id: row.id,
    type: row.type,
    is_read: row.is_read,
    created_at: row.created_at,
    from_user: {
      id: row.from_user_id,
      username: row.username,
      first_name: row.first_name,
      last_name: row.last_name,
      profile_picture: row.profile_picture,
    },
  });
  return row;
};
