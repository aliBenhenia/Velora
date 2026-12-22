import * as entities from "./entities/index.js";
import { pool } from "../src/config/config.js";
import { seedDemoProfiles, removeUsers } from "./demo.js";

const SCHEMA_VERSION = 2;

const currentVersion = async (): Promise<number> => {
  const { rows } = await pool.query("SELECT to_regclass('public.schema_meta') AS meta");
  if (!rows[0].meta) return 0;
  const result = await pool.query("SELECT version FROM schema_meta");
  return result.rows[0]?.version ?? 0;
};

/** Creates what is missing. Safe to run from several server instances at the same time. */
export async function initDB() {
  if ((await currentVersion()) >= SCHEMA_VERSION) return;

  const lock = await pool.connect();
  try {
    await lock.query("BEGIN");
    await lock.query("SELECT pg_advisory_xact_lock(727401)");
    if ((await currentVersion()) >= SCHEMA_VERSION) return;

    // Wave 1 — no dependencies
    await entities.User.define();
    await entities.Tags.define();

    // Wave 2 — depend on users
    for (const entity of [
      entities.Profiles, entities.Photos, entities.Likes, entities.Messages, entities.ProfileViews,
      entities.Notifications, entities.EmailVerifications,
    ]) await entity.define();
    await entities.Blocks.define(entities.Blocks.constraints);
    await entities.Reports.define(entities.Reports.constraints);

    // Wave 3 — depend on users AND tags
    await entities.UserTags.define(entities.UserTags.constraints);

    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_confirmed BOOLEAN DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_demo BOOLEAN DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_token_expires TIMESTAMP;

      CREATE UNIQUE INDEX IF NOT EXISTS likes_pair ON likes (liker_user_id, liked_user_id);
      CREATE INDEX IF NOT EXISTS likes_liked ON likes (liked_user_id);
      CREATE UNIQUE INDEX IF NOT EXISTS profiles_user ON profiles (user_id);
      CREATE INDEX IF NOT EXISTS photos_user ON photos (user_id);
      CREATE INDEX IF NOT EXISTS messages_pair ON messages (sender_user_id, receiver_user_id, sent_at DESC);
      CREATE INDEX IF NOT EXISTS messages_unread ON messages (receiver_user_id) WHERE NOT is_read;
      CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS views_viewed ON profile_views (viewed_user_id);

      -- Photos live here, so they survive restarts on hosts without a persistent disk.
      CREATE TABLE IF NOT EXISTS photo_files (
        name TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data BYTEA NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- One row per open browser connection, so every server instance knows who is online.
      CREATE TABLE IF NOT EXISTS ws_presence (
        connection_id TEXT PRIMARY KEY,
        user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS ws_presence_user ON ws_presence (user_id);
    `);

    // Accounts the owner asked to remove.
    await removeUsers("username = ANY($1)", [["ayalim"]]);

    if (process.env.DEMO_PROFILES !== "false") await seedDemoProfiles();

    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_meta (id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1), version INT NOT NULL);
      INSERT INTO schema_meta (version) VALUES (${SCHEMA_VERSION})
      ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version;
    `);
  } finally {
    await lock.query("COMMIT").catch(() => undefined);
    lock.release();
  }
}
