import crypto from "crypto";
import bcrypt from "bcryptjs";
import { pool } from "../src/config/config.js";

/**
 * Test profiles, so that a new visitor can try swiping, matching and chatting right away.
 * Names and photos look real (portraits come from randomuser.me, a free source of test photos),
 * but every one is flagged is_demo, says "Test account" at the end of its bio, answers chats with
 * an automatic reply, and nobody can sign in to it (the password is random and thrown away).
 */
type Person = [first: string, last: string, gender: "male" | "female", age: number, city: string, country: string, lat: number, lng: number, bio: string, tags: string[], photo: string];
const people: Person[] = [
  ["Maya", "Tremblay", "female", 26, "Casablanca", "Morocco", 33.5888, -7.6089, "Jazz records and night photography.", ["#yoga", "#foodie", "#photography"], "https://randomuser.me/api/portraits/women/29.jpg"],
  ["Amine", "Jebari", "male", 24, "Lyon", "France", 45.7886, 4.8363, "Loves the ocean in winter.", ["#wine", "#photography", "#movies"], "https://randomuser.me/api/portraits/men/30.jpg"],
  ["Zineb", "Hajji", "female", 24, "Lyon", "France", 45.7863, 4.8221, "Can talk about films for hours.", ["#art", "#foodie", "#fitness"], "https://randomuser.me/api/portraits/women/68.jpg"],
  ["Yasmine", "Alaoui", "female", 33, "Tangier", "Morocco", 35.7394, -5.8596, "Football, films and mint tea.", ["#music", "#cooking", "#photography"], "https://randomuser.me/api/portraits/women/7.jpg"],
  ["Meriem", "Ouazzani", "female", 25, "Paris", "France", 48.8221, 2.3197, "Looking for someone to share street food with.", ["#music", "#nature", "#yoga"], "https://randomuser.me/api/portraits/women/47.jpg"],
  ["Nathan", "Roux", "male", 25, "El Jadida", "Morocco", 33.2223, -8.4993, "Engineer who still draws in notebooks.", ["#music", "#coding", "#movies"], "https://randomuser.me/api/portraits/men/72.jpg"],
  ["Ilyas", "Benkirane", "male", 32, "Rabat", "Morocco", 33.9947, -6.8437, "Cooks a serious tajine.", ["#nature", "#books", "#gaming"], "https://randomuser.me/api/portraits/men/47.jpg"],
  ["Mehdi", "Benjelloun", "male", 23, "Casablanca", "Morocco", 33.5911, -7.6162, "Beach walks and strong coffee.", ["#sports", "#movies", "#hiking"], "https://randomuser.me/api/portraits/men/61.jpg"],
  ["Lucas", "Bernard", "male", 29, "Marrakech", "Morocco", 31.6024, -7.9866, "Learning to play the oud, slowly.", ["#books", "#fitness", "#coding"], "https://randomuser.me/api/portraits/men/62.jpg"],
  ["Reda", "Cherkaoui", "male", 33, "Lyon", "France", 45.7665, 4.8343, "Cooks a serious tajine.", ["#nature", "#foodie", "#coding"], "https://randomuser.me/api/portraits/men/11.jpg"],
  ["Aya", "Zerouali", "female", 26, "Madrid", "Spain", 40.4046, -3.6685, "Jazz records and night photography.", ["#coding", "#gaming", "#coffee"], "https://randomuser.me/api/portraits/women/8.jpg"],
  ["Noah", "Gagnon", "male", 25, "Marrakech", "Morocco", 31.6672, -8.0127, "Always planning the next train trip.", ["#nature", "#travel", "#sports"], "https://randomuser.me/api/portraits/men/82.jpg"],
  ["Liam", "Côté", "male", 31, "Rabat", "Morocco", 34.0465, -6.8136, "Always planning the next train trip.", ["#hiking", "#sports", "#photography"], "https://randomuser.me/api/portraits/men/80.jpg"],
  ["Yassine", "Amrani", "male", 22, "Rabat", "Morocco", 34.0156, -6.8307, "Photographer who forgets to post.", ["#hiking", "#movies", "#art"], "https://randomuser.me/api/portraits/men/36.jpg"],
  ["Kenza", "Berrada", "female", 25, "Paris", "France", 48.8866, 2.3706, "Can talk about films for hours.", ["#music", "#coding", "#photography"], "https://randomuser.me/api/portraits/women/10.jpg"],
  ["Hugo", "Lefèvre", "male", 22, "Rabat", "Morocco", 34.0583, -6.864, "Learning to play the oud, slowly.", ["#gaming", "#travel", "#books"], "https://randomuser.me/api/portraits/men/27.jpg"],
  ["Imane", "Chraibi", "female", 28, "Fes", "Morocco", 34.0063, -5.0129, "Sunday markets and too many plants.", ["#nature", "#music", "#hiking"], "https://randomuser.me/api/portraits/women/69.jpg"],
  ["Rania", "Fassi", "female", 34, "Tangier", "Morocco", 35.7713, -5.7946, "Gym at 7, pastries at 10.", ["#cooking", "#hiking", "#movies"], "https://randomuser.me/api/portraits/women/75.jpg"],
  ["Hamza", "El Fassi", "male", 25, "Marrakech", "Morocco", 31.6556, -8.0042, "Hiking the Atlas every spring.", ["#cooking", "#foodie", "#hiking"], "https://randomuser.me/api/portraits/men/78.jpg"],
  ["Anas", "Rahmouni", "male", 34, "Montreal", "Canada", 45.488, -73.5639, "Bookshops first, then the sea.", ["#nature", "#yoga", "#movies"], "https://randomuser.me/api/portraits/men/45.jpg"],
  ["Badr", "Skalli", "male", 28, "Lyon", "France", 45.7954, 4.8119, "Bookshops first, then the sea.", ["#fitness", "#coding", "#art"], "https://randomuser.me/api/portraits/men/88.jpg"],
  ["Adam", "Kabbaj", "male", 32, "Lyon", "France", 45.7345, 4.7968, "Trying every café in the city.", ["#coding", "#sports", "#art"], "https://randomuser.me/api/portraits/men/25.jpg"],
  ["Oumaima", "Belkadi", "female", 29, "Fes", "Morocco", 34.0523, -5.0222, "Looking for someone to share street food with.", ["#yoga", "#coffee", "#gaming"], "https://randomuser.me/api/portraits/women/87.jpg"],
  ["Théo", "Girard", "male", 21, "Agadir", "Morocco", 30.4133, -9.5803, "Museum person with a gaming habit.", ["#movies", "#wine", "#yoga"], "https://randomuser.me/api/portraits/men/1.jpg"],
  ["Emma", "Clarke", "female", 28, "Agadir", "Morocco", 30.4257, -9.6289, "Gym at 7, pastries at 10.", ["#gaming", "#wine", "#sports"], "https://randomuser.me/api/portraits/women/55.jpg"],
  ["Sofia", "García", "female", 32, "Casablanca", "Morocco", 33.5446, -7.5698, "Always planning the next train trip.", ["#gaming", "#travel", "#photography"], "https://randomuser.me/api/portraits/women/79.jpg"],
  ["Walid", "Haddad", "male", 32, "Tangier", "Morocco", 35.7692, -5.8705, "Football, films and mint tea.", ["#coding", "#travel", "#sports"], "https://randomuser.me/api/portraits/men/70.jpg"],
  ["Ines", "Kettani", "female", 30, "Madrid", "Spain", 40.3955, -3.705, "Jazz records and night photography.", ["#photography", "#cooking", "#coffee"], "https://randomuser.me/api/portraits/women/12.jpg"],
  ["Sara", "Lahlou", "female", 26, "Lyon", "France", 45.7698, 4.8657, "Museum person with a gaming habit.", ["#yoga", "#gaming", "#cooking"], "https://randomuser.me/api/portraits/women/13.jpg"],
  ["Douaa", "Naciri", "female", 30, "Rabat", "Morocco", 34.0144, -6.8521, "Museum person with a gaming habit.", ["#sports", "#nature", "#foodie"], "https://randomuser.me/api/portraits/women/56.jpg"],
  ["Zakaria", "Lamrani", "male", 28, "Tangier", "Morocco", 35.7229, -5.8662, "Road trips with a good playlist.", ["#coffee", "#music", "#foodie"], "https://randomuser.me/api/portraits/men/29.jpg"],
  ["Diego", "Ortega", "male", 22, "Casablanca", "Morocco", 33.5546, -7.6285, "Photographer who forgets to post.", ["#photography", "#music", "#cooking"], "https://randomuser.me/api/portraits/men/50.jpg"],
  ["Taha", "Mernissi", "male", 32, "Casablanca", "Morocco", 33.6049, -7.6174, "Trying every café in the city.", ["#yoga", "#sports", "#gaming"], "https://randomuser.me/api/portraits/men/44.jpg"],
  ["Othmane", "Filali", "male", 29, "Agadir", "Morocco", 30.4368, -9.5977, "Hiking the Atlas every spring.", ["#photography", "#movies", "#wine"], "https://randomuser.me/api/portraits/men/14.jpg"],
  ["Salma", "Benali", "female", 34, "El Jadida", "Morocco", 33.2697, -8.537, "Bookshops first, then the sea.", ["#cooking", "#fitness", "#music"], "https://randomuser.me/api/portraits/women/42.jpg"],
  ["Nour", "Tazi", "female", 29, "Montreal", "Canada", 45.513, -73.5776, "Loves the ocean in winter.", ["#music", "#nature", "#cooking"], "https://randomuser.me/api/portraits/women/51.jpg"],
  ["Camille", "Martin", "female", 27, "Madrid", "Spain", 40.4406, -3.7124, "Learning to play the oud, slowly.", ["#coding", "#gaming", "#books"], "https://randomuser.me/api/portraits/women/54.jpg"],
  ["Hiba", "El Idrissi", "female", 34, "Lyon", "France", 45.7334, 4.8204, "Weekend climber, weekday designer.", ["#travel", "#coding", "#cooking"], "https://randomuser.me/api/portraits/women/20.jpg"],
  ["Lucía", "Romero", "female", 26, "El Jadida", "Morocco", 33.208, -8.4645, "Bookshops first, then the sea.", ["#coffee", "#cooking", "#books"], "https://randomuser.me/api/portraits/women/16.jpg"],
  ["Léa", "Dubois", "female", 24, "Fes", "Morocco", 33.9981, -5.0349, "Gym at 7, pastries at 10.", ["#travel", "#coding", "#wine"], "https://randomuser.me/api/portraits/women/9.jpg"],
  ["Ismail", "Ait Ali", "male", 28, "Marrakech", "Morocco", 31.5948, -7.9521, "Beach walks and strong coffee.", ["#books", "#fitness", "#movies"], "https://randomuser.me/api/portraits/men/75.jpg"],
  ["Ayoub", "Mansouri", "male", 29, "Paris", "France", 48.8696, 2.3774, "Sunday markets and too many plants.", ["#wine", "#sports", "#photography"], "https://randomuser.me/api/portraits/men/58.jpg"],
  ["Omar", "Saidi", "male", 28, "Madrid", "Spain", 40.3885, -3.6777, "Weekend climber, weekday designer.", ["#yoga", "#sports", "#photography"], "https://randomuser.me/api/portraits/men/34.jpg"],
  ["Chloé", "Moreau", "female", 23, "Montreal", "Canada", 45.4661, -73.6074, "Road trips with a good playlist.", ["#coding", "#yoga", "#cooking"], "https://randomuser.me/api/portraits/women/31.jpg"],
  ["Chaimae", "Bouzidi", "female", 23, "Madrid", "Spain", 40.4475, -3.6672, "Art galleries and long brunches.", ["#travel", "#sports", "#coding"], "https://randomuser.me/api/portraits/women/5.jpg"],
  ["Karim", "Tahiri", "male", 28, "Rabat", "Morocco", 34.0228, -6.8801, "Small trips, big plans.", ["#travel", "#coffee", "#hiking"], "https://randomuser.me/api/portraits/men/84.jpg"],
  ["Pablo", "Navarro", "male", 22, "Lyon", "France", 45.7696, 4.8517, "Always planning the next train trip.", ["#nature", "#travel", "#art"], "https://randomuser.me/api/portraits/men/16.jpg"],
  ["Soufiane", "Raji", "male", 27, "Paris", "France", 48.8419, 2.3659, "Art galleries and long brunches.", ["#art", "#cooking", "#hiking"], "https://randomuser.me/api/portraits/men/26.jpg"],
  ["Manon", "Laurent", "female", 27, "El Jadida", "Morocco", 33.1972, -8.5241, "Bookshops first, then the sea.", ["#photography", "#yoga", "#cooking"], "https://randomuser.me/api/portraits/women/80.jpg"],
  ["Hajar", "Amrani", "female", 23, "Rabat", "Morocco", 34.0168, -6.8376, "Sunday markets and too many plants.", ["#photography", "#fitness", "#travel"], "https://randomuser.me/api/portraits/women/28.jpg"],
  ["Ghita", "Sqalli", "female", 24, "Marrakech", "Morocco", 31.651, -8.0108, "Learning to play the oud, slowly.", ["#hiking", "#gaming", "#nature"], "https://randomuser.me/api/portraits/women/65.jpg"],
  ["Lina", "Bennani", "female", 33, "Marrakech", "Morocco", 31.6292, -7.9786, "Museum person with a gaming habit.", ["#movies", "#wine", "#travel"], "https://randomuser.me/api/portraits/women/84.jpg"],
];

/** Deletes users and everything about them (notifications they sent have no cascade). */
export async function removeUsers(where: string, params: unknown[] = []) {
  await pool.query(`DELETE FROM notifications WHERE from_user_id IN (SELECT id FROM users WHERE ${where})`, params);
  await pool.query(`DELETE FROM users WHERE ${where}`, params);
}

export async function seedDemoProfiles() {
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);

  // The old drawn sample profiles are replaced by these.
  await removeUsers("is_demo = TRUE AND username LIKE 'demo\\_%'");

  for (const [index, [first, last, gender, age, city, country, lat, lng, bio, tags, photo]] of people.entries()) {
    const username = `${first}.${last}`.toLowerCase().normalize("NFD").replace(/[^a-z.]/g, "");
    const inserted = await pool.query(
      `INSERT INTO users (email, username, first_name, last_name, password_hash, is_verified, completed_profile, is_demo)
       VALUES ($1, $2, $3, $4, $5, TRUE, TRUE, TRUE)
       ON CONFLICT DO NOTHING RETURNING id`,
      [`${username}@test.velora.invalid`, username, first, last, passwordHash]
    );
    const id = inserted.rows[0]?.id;
    if (!id) continue;

    await pool.query(
      `INSERT INTO profiles (user_id, gender, sexual_preference, biography, birth_date, latitude, longitude, city, country, fame_rating)
       VALUES ($1, $2, 'both', $3, (CURRENT_DATE - make_interval(years => $4::int, days => 40))::date, $5, $6, $7, $8, $9)`,
      [id, gender, `${bio} (Test account)`, age, lat, lng, city, country, 1 + (index % 5)]
    );
    await pool.query(
      "INSERT INTO photos (user_id, photo_url, is_profile_picture) VALUES ($1, $2, TRUE)",
      [id, photo]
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
  "Hi! This is a test account, so this is an automatic reply. The chat works in real time with real members too.",
  "Automatic reply from a test account: your message arrived, and your ticks should turn blue.",
];
export const demoReply = (messageCount: number) => replies[messageCount % replies.length];
