import crypto from "crypto";
import bcrypt from "bcryptjs";
import { pool } from "../src/config/config.js";

/**
 * Sample profiles, so that a new visitor can try swiping, matching and chatting right away.
 * They say that they are demos in the username, the name and the bio, their pictures are drawings,
 * and nobody can sign in to them (the password is random and thrown away).
 */
const people: [name: string, gender: "male" | "female", age: number, city: string, country: string, lat: number, lng: number, bio: string, tags: string[]][] = [
  ["Salma", "female", 25, "El Jadida", "Morocco", 33.2316, -8.5007, "Beach walks and strong coffee.", ["#coffee", "#nature", "#music"]],
  ["Yassine", "male", 27, "El Jadida", "Morocco", 33.2549, -8.5060, "Codes by day, surfs at the weekend.", ["#coding", "#sports", "#travel"]],
  ["Hiba", "female", 23, "Casablanca", "Morocco", 33.5731, -7.5898, "Art galleries and long brunches.", ["#art", "#foodie", "#photography"]],
  ["Mehdi", "male", 29, "Casablanca", "Morocco", 33.5892, -7.6039, "Cooks a serious tajine.", ["#cooking", "#music", "#travel"]],
  ["Nour", "female", 28, "Rabat", "Morocco", 34.0209, -6.8416, "Bookshops first, then the sea.", ["#books", "#yoga", "#coffee"]],
  ["Omar", "male", 31, "Rabat", "Morocco", 34.0132, -6.8326, "Jazz records and night photography.", ["#music", "#photography", "#art"]],
  ["Lina", "female", 26, "Marrakech", "Morocco", 31.6295, -7.9811, "Hiking the Atlas every spring.", ["#hiking", "#nature", "#fitness"]],
  ["Adam", "male", 24, "Marrakech", "Morocco", 31.6346, -7.9999, "Football, films and mint tea.", ["#sports", "#movies", "#gaming"]],
  ["Camille", "female", 27, "Paris", "France", 48.8566, 2.3522, "Always planning the next train trip.", ["#travel", "#books", "#wine"]],
  ["Hugo", "male", 30, "Paris", "France", 48.8606, 2.3376, "Bakes bread and runs it off.", ["#cooking", "#fitness", "#coffee"]],
  ["Emma", "female", 29, "London", "United Kingdom", 51.5072, -0.1276, "Museum person with a gaming habit.", ["#gaming", "#art", "#movies"]],
  ["Noah", "male", 28, "Montreal", "Canada", 45.5019, -73.5674, "Snowboards, then complains about snow.", ["#sports", "#music", "#coding"]],
];

export async function seedDemoProfiles() {
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);

  for (const [index, [name, gender, age, city, country, lat, lng, bio, tags]] of people.entries()) {
    const username = `demo_${name.toLowerCase()}`;
    const inserted = await pool.query(
      `INSERT INTO users (email, username, first_name, last_name, password_hash, is_verified, completed_profile, is_demo)
       VALUES ($1, $2, $3, '(demo)', $4, TRUE, TRUE, TRUE)
       ON CONFLICT DO NOTHING RETURNING id`,
      [`${username}@demo.invalid`, username, name, passwordHash]
    );
    const id = inserted.rows[0]?.id;
    if (!id) continue;

    await pool.query(
      `INSERT INTO profiles (user_id, gender, sexual_preference, biography, birth_date, latitude, longitude, city, country, fame_rating)
       VALUES ($1, $2, 'both', $3, (CURRENT_DATE - make_interval(years => $4::int, days => 40))::date, $5, $6, $7, $8, $9)`,
      [id, gender, `Demo profile. ${bio}`, age, lat, lng, city, country, 1 + (index % 4)]
    );
    await pool.query(
      "INSERT INTO photos (user_id, photo_url, is_profile_picture) VALUES ($1, $2, TRUE)",
      [id, `/demo/${name.toLowerCase()}.svg`]
    );
    for (const tag of tags) {
      await pool.query(
        `WITH t AS (INSERT INTO tags (name) VALUES ($2) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id)
         INSERT INTO user_tags (user_id, tag_id) SELECT $1, id FROM t ON CONFLICT DO NOTHING`,
        [id, tag]
      );
    }
  }
}

const replies = [
  "Hi! I'm a demo profile, so this is an automatic reply. The chat works in real time with real members too.",
  "Automatic reply from a demo profile: your message arrived, and your ticks should turn blue.",
];
export const demoReply = (messageCount: number) => replies[messageCount % replies.length];
