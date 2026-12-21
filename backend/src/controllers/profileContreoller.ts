import type { Request, Response } from 'express';
import { reverseGeocode } from '../utils/geocode.js';
import { pool, withTransaction } from '../config/config.js';
import { ONLINE_WINDOW } from '../config/realtime.js';
import { InvalidPhoto, deletePhotoFile, savePhotoFile } from '../utils/photoStore.js';
import { startSession } from '../utils/session.js';

interface AuthRequest {
  user?: { data: { id: number; username?: string; email?: string } };
  files?: any[];
  file?: any;
  body: any;
  params: any;
}

const MIN_AGE = 18;

const isValidAge = (birthDateStr: string) => {
  const birthDate = new Date(birthDateStr);
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const monthDiff = today.getMonth() - birthDate.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age--;
  }
  return age >= MIN_AGE;
};
import { getMatchesCount } from '../models/matchModel.js';
import { createAndSendNotification, notificationTypes } from '../utils/notificationHelper.js';
import { Likes, User, Tags, UserTags, ProfileViews, Profiles, Photos } from '../../database/entities/index.js';
import { Raw } from '../../database/raw.js';

const GENDERS = ['male', 'female', 'non-binary', 'other'];
const MAX_PHOTOS = 5;

const toDatabasePreference = (value: unknown) =>
  value === 'men' ? 'male' : value === 'women' ? 'female' : 'both';

const onlineNow = async (userId: any) =>
  Boolean((await pool.query(
    `SELECT 1 FROM ws_presence WHERE user_id = $1 AND last_seen > NOW() - ${ONLINE_WINDOW} LIMIT 1`, [userId]
  )).rowCount);

/** About 10 km. Other members never get someone's exact position. */
const blur = (coordinate: any) => (coordinate == null ? null : Number(coordinate).toFixed(1));

/** Tags arrive as a JSON list. Returns clean names, or null when the value is not a list. */
const parseTags = (value: unknown): string[] | null => {
  try {
    const list = typeof value === 'string' ? JSON.parse(value) : value;
    if (!Array.isArray(list)) return null;
    const names = list
      .filter((tag) => typeof tag === 'string' && tag.trim())
      .map((tag: string) => (tag.trim().startsWith('#') ? tag.trim() : `#${tag.trim()}`).slice(0, 31));
    return [...new Set(names)].slice(0, 20);
  } catch {
    return null;
  }
};

const setTags = async (userId: any, names: string[]) => {
  await pool.query('DELETE FROM user_tags WHERE user_id = $1', [userId]);
  for (const name of names) {
    await pool.query(
      `WITH t AS (INSERT INTO tags (name) VALUES ($2) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id)
       INSERT INTO user_tags (user_id, tag_id) SELECT $1, id FROM t ON CONFLICT DO NOTHING`,
      [userId, name]
    );
  }
};

const fail = (res: any, err: unknown, what: string) => {
  if (err instanceof InvalidPhoto) return res.status(400).json({ error: err.message });
  console.error(`${what}:`, err);
  return res.status(500).json({ error: 'Internal server error' });
};

/**
 * Retrieves the complete user profile including personal information, photos, and tags
 * @param {Object} req - Express request object containing user authentication data
 * @param {Object} res - Express response object to send profile data
 * @returns {Object} JSON response with user profile details and statistics
 */
export const getProfile = async (req: any, res: any): Promise<void | Response> => {
  try {
    const userId = req.user?.data.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    // Fetch main profile data
    const profile = await Profiles.select(['*']).where('user_id', userId).run().then(result => result.rows[0]);
    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    // Fetch user's associated tags
    const tags = await UserTags.select(['t.id', 't.name']).from('user_tags ut')
      .join('', 'tags t', 'ut.tag_id = t.id').where('ut.user_id', userId)
      .run().then((result) => result.rows);

    // Fetch user's photo gallery
    const photos = await Photos.select(['*']).where('user_id', userId).run().then(result => result.rows);

    // Fetch basic user account information
    const userResult = await User.select(['*']).where('id', userId).run();
    const user = userResult.rows[0];

    const views = await ProfileViews.select(['COUNT(*)::int AS total_views'])
      .where('viewed_user_id', userId)
      .run().then((result) => (result.rows[0] as any).total_views);
    const ret = await Likes.select(['COUNT(*)::int AS total_likes']).where('liked_user_id', userId).run();
    const likes = (ret.rows[0] as any).total_likes;
    const matches = await getMatchesCount(userId)
    // Send comprehensive profile response
    res.status(200).json({
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      username: user.username,
      email_confirmed: Boolean(user.email_confirmed),
      email: user.email,
      biography: profile.biography,
      birth_date: profile.birth_date,
      city: profile.city,
      country: profile.country,
      fame_rating: profile.fame_rating,
      gender: profile.gender,
      is_online: await onlineNow(user.id),
      last_seen: profile.last_seen,
      latitude: profile.latitude,
      longitude: profile.longitude,
      // Map database sexual preference values to user-friendly format
      sexual_preference:
        profile.sexual_preference === 'male'
          ? 'men'
          : profile.sexual_preference === 'female'
            ? 'women'
            : 'both',
      tags: tags,
      photos: photos,
      stats: {
        views,
        likes,
        matches,
        messages: await pool.query('SELECT COUNT(*)::int AS n FROM messages WHERE receiver_user_id = $1', [userId]).then((r) => r.rows[0].n),
      },
    });
  } catch (err: unknown) {
    console.error('Error fetching profile:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * Retrieves another user's public profile by username
 * @route GET /profile/:username
 * @access Protected (or Public, depending on your policy)
 */

export const getProfileUser = async (req: any, res: any): Promise<void | Response> => {
  try {
    const { username } = req.params;
    const viewerId = req.user?.data?.id; // logged-in user ID

    if (!username) {
      return res.status(400).json({ error: 'Username is required' });
    }

    // 1. Get user by username
    const userResult = await User.select(['*']).where('username', username).run();
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const user = userResult.rows[0];
    const viewedId = user.id;

    if (viewerId && viewerId !== viewedId) {
      const blockCheck = await pool.query(
        `SELECT
          EXISTS(SELECT 1 FROM blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2) AS "iBlocked",
          EXISTS(SELECT 1 FROM blocks WHERE blocker_user_id = $2 AND blocked_user_id = $1) AS "theyBlocked"`,
        [viewerId, viewedId]
      );
      const { iBlocked, theyBlocked } = blockCheck.rows[0];
      if (iBlocked || theyBlocked) {
        return res.status(403).json({
          error: 'blocked',
          iBlocked,
          theyBlocked,
          username: user.username,
      email_confirmed: Boolean(user.email_confirmed),
        });
      }
    }

    if (viewerId && viewerId !== viewedId) {
      const lastviewscount = await ProfileViews.select(['viewed_at'])
        .where('viewer_user_id', viewerId).where('viewed_user_id', viewedId)
        .where('viewed_at', new Raw(`NOW() - INTERVAL '24 hours'`), '>')
        .run().then(result => result.rowCount);
      if (lastviewscount <= 0) {
        await ProfileViews.insert({
          viewer_user_id: viewerId,
          viewed_user_id: viewedId,
          viewed_at: new Raw('NOW()'),
        }).run();
        // Once a day per visitor, not on every refresh.
        await createAndSendNotification(viewedId, notificationTypes.VIEW, viewerId);
      }
    }

    // 3. Get profile
    const profile = await Profiles.select(['*']).where('user_id', viewedId).run().then(result => result.rows[0]);
    if (!profile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    // 4. Get tags, photos, and total views
    const tags = await UserTags.select(['t.id', 't.name']).from('user_tags ut')
      .join('INNER', 'tags t', 'ut.tag_id = t.id').where('ut.user_id', viewedId)
      .run().then((result) => result.rows);
    const photos = await Photos.select(['*']).where('user_id', viewedId).run().then(result => result.rows);
    const views = await ProfileViews.select(['COUNT(*)::int AS total_views'])
      .where('viewed_user_id', viewedId)
      .run().then((result) => (result.rows[0] as any).total_views);
    const ret = await Likes.select(['COUNT(*)::int AS total_likes']).where('liked_user_id', viewedId).run();
    const likes = (ret.rows[0] as any).total_likes;
    const matches = await getMatchesCount(viewedId)
    // 5. Return full profile
    res.status(200).json({
      id: user.id,
      first_name: user.first_name,
      last_name: user.last_name,
      username: user.username,
      email_confirmed: Boolean(user.email_confirmed),
      biography: profile.biography,
      birth_date: profile.birth_date,
      city: profile.city,
      country: profile.country,
      fame_rating: profile.fame_rating,
      gender: profile.gender,
      is_online: await onlineNow(user.id),
      last_seen: profile.last_seen,
      latitude: blur(profile.latitude),
      longitude: blur(profile.longitude),
      sexual_preference:
        profile.sexual_preference === 'male'
          ? 'men'
          : profile.sexual_preference === 'female'
            ? 'women'
            : 'both',
      tags,
      photos,
      stats: {
        views: views, // ✅ dynamic
        likes,
        matches,
        // messages: profile.messages || 0,
      },
    });
  } catch (err: unknown) {
    console.error('Error fetching user profile by username:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};
// get lsit of ppl who viwed u

export const getWhoViewedYou = async (req: any, res: any): Promise<void | Response> => {
  try {
    const userId = req.user?.data.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    // Fetch all unique viewers
    const viewers = await ProfileViews.select([
      'DISTINCT ON (pv.viewer_user_id) u.id', 'u.username', 'u.first_name', 'u.last_name', 'u.completed_profile', 'p.photo_url AS profile_picture', ' pv.viewed_at'])
      .from('profile_views pv')
      .join('', 'users u', 'pv.viewer_user_id = u.id')
      .join('LEFT', 'photos p', 'p.user_id = u.id AND p.is_profile_picture = TRUE')
      .where('pv.viewed_user_id', userId)
      .orderBy('pv.viewer_user_id, pv.viewed_at', 'DESC')
      .run().then((result) => result.rows);

    res.status(200).json({
      totalViewers: viewers.length,
      viewers: viewers.map((v: any) => ({
        id: v.id,
        username: v.username,
        first_name: v.first_name,
        last_name: v.last_name,
        completed_profile: v.completed_profile,
        picture: v.profile_picture,
        viewed_at: v.viewed_at,
      })),
    });
  } catch (err: unknown) {
    console.error('Error fetching profile viewers:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

/**
 * Updates user profile information including personal details, photos, and tags
 * @param {Object} req - Express request object containing user data and authentication
 * @param {Object} res - Express response object to send updated profile
 * @returns {Object} JSON response with updated user profile
 */
export const updateProfile = async (req: any, res: any): Promise<void | Response> => {
  try {
    const userId = req.user?.data.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    // Verify profile exists for the authenticated user
    const existingProfile = await Profiles.select(['*']).where('user_id', userId).run().then(result => result.rowCount > 0);
    if (!existingProfile) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    // Prepare updates for user account information (name, email, username)
    const userUpdates: any = {};
    if (req.body.first_name) userUpdates.first_name = req.body.first_name;
    if (req.body.last_name) userUpdates.last_name = req.body.last_name;

    // The address itself changes through /api/email-update, which checks that it belongs to the user.
    // This form always sends the current one along, so only a different value matters here.
    const before = await User.select(['*']).where('id', userId).run().then((r) => r!.rows[0]);
    if (req.body.email && String(req.body.email).trim().toLowerCase() !== before.email.toLowerCase()) {
      return res.status(400).json({ error: 'Change your email address on the account settings page' });
    }
    // Validate and update username if provided
    if (req.body.username) {
      if (!/^[a-zA-Z0-9_]{3,30}$/.test(req.body.username)) {
        return res.status(400).json({ error: 'Username must be 3 to 30 letters, numbers or underscores' });
      }
      const usernameResult = await pool.query('SELECT id FROM users WHERE LOWER(username) = LOWER($1)', [req.body.username]);
      if (usernameResult.rows.some((row) => row.id !== userId)) {
        return res.status(400).json({ error: 'Username already taken' });
      }
      userUpdates.username = req.body.username;
    }

    // Apply user account updates if any changes exist
    if (Object.keys(userUpdates).length > 0) {
      await User.update(userUpdates).where('id', userId).run();
    }

    // Prepare updates for profile-specific information
    const profileUpdates: any = {};
    if (GENDERS.includes(req.body.gender)) profileUpdates.gender = req.body.gender;

    // Map user-friendly sexual preference values to database format
    if (req.body.sexual_preference) {
      profileUpdates.sexual_preference = toDatabasePreference(req.body.sexual_preference);
    }
    if (typeof req.body.biography === 'string') profileUpdates.biography = req.body.biography.slice(0, 150);
    if (req.body.latitude) profileUpdates.latitude = req.body.latitude;
    if (req.body.longitude) profileUpdates.longitude = req.body.longitude;

    // Validate and update birth date if provided
    if (req.body.birth_date && !isNaN(Date.parse(req.body.birth_date))) {
      if (!isValidAge(req.body.birth_date)) {
        return res.status(400).json({
          error: `You must be at least ${MIN_AGE} years old`,
        });
      }
      profileUpdates.birth_date = req.body.birth_date;
    }

    if (req.body.city) profileUpdates.city = req.body.city;
    if (req.body.country) profileUpdates.country = req.body.country;

    // Apply profile updates using direct SQL query
    if (Object.keys(profileUpdates).length > 0) {
      await pool.query(
        `UPDATE profiles
         SET ${Object.keys(profileUpdates)
          .map((key, i) => `${key} = $${i + 1}`)
          .join(', ')}
         WHERE user_id = $${Object.keys(profileUpdates).length + 1}`,
        [...Object.values(profileUpdates), userId]
      );
    }

    // Handle user interests/tags update
    if (req.body.interests) {
      const interests = parseTags(req.body.interests);
      if (!interests) return res.status(400).json({ error: 'Interests must be a list' });
      await setTags(userId, interests);
    }

    // Fetch updated data to return to client
    const updatedProfile = await Profiles.select(['*']).where('user_id', userId).run().then(result => result.rows[0]);
    const tags = await UserTags.select(['t.id', 't.name']).from('user_tags ut')
      .join('INNER', 'tags t', 'ut.tag_id = t.id').where('ut.user_id', userId)
      .run().then((result) => result.rows);
    const photos = await Photos.select(['*']).where('user_id', userId).run().then(result => result.rows);
    const userResult = await User.select(['*']).where('id', userId).run();
    const user = userResult.rows[0];
    startSession(res, user); // the username is part of the session

    res.status(200).json({
      id: userId,
      first_name: user.first_name,
      last_name: user.last_name,
      username: user.username,
      email_confirmed: Boolean(user.email_confirmed),
      email: user.email,
      gender: updatedProfile.gender,
      // Map database values back to user-friendly format
      sexual_preference:
        updatedProfile.sexual_preference === 'male'
          ? 'men'
          : updatedProfile.sexual_preference === 'female'
            ? 'women'
            : 'both',
      biography: updatedProfile.biography,
      birth_date: updatedProfile.birth_date,
      city: updatedProfile.city,
      country: updatedProfile.country,
      photos: photos,
      tags: tags,
      fame_rating: updatedProfile.fame_rating,
      latitude: updatedProfile.latitude,
      longitude: updatedProfile.longitude,
      position: {
        latitude: updatedProfile.latitude,
        longitude: updatedProfile.longitude,
      },
    });
    } catch (err: unknown) {
      fail(res, err, 'Error updating profile');
    }
  };

  /**
   * Updates user's profile picture, replacing the existing one
   * @param {Object} req - Express request object containing the uploaded image file
   * @param {Object} res - Express response object to send success/error message
   * @returns {Object} JSON response indicating success or error
   */
  export const updateProfilePicture = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      // Validate that a file was uploaded
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const old = await pool.query('SELECT photo_url FROM photos WHERE user_id = $1 AND is_profile_picture', [userId]);
      const photoPath = await savePhotoFile(req.file.buffer);
      await pool.query('DELETE FROM photos WHERE user_id = $1 AND is_profile_picture', [userId]);
      await pool.query('INSERT INTO photos (user_id, photo_url, is_profile_picture) VALUES ($1, $2, TRUE)', [userId, photoPath]);
      for (const row of old.rows) await deletePhotoFile(row.photo_url);

      res.status(200).json({ message: 'Profile picture updated successfully' });
    } catch (err: unknown) {
      fail(res, err, 'Error updating profile picture');
    }
  };

  /**
   * Deletes the user's current profile picture
   * @param {Object} req - Express request object with user authentication
   * @param {Object} res - Express response object to send success/error message
   * @returns {Object} JSON response indicating success or error
   */
  export const deleteProfilePicture = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      const removed = await pool.query(
        'DELETE FROM photos WHERE user_id = $1 AND is_profile_picture RETURNING photo_url', [userId]
      );
      if (!removed.rowCount) return res.status(404).json({ error: 'No profile picture to delete' });
      for (const row of removed.rows) await deletePhotoFile(row.photo_url);

      res.status(200).json({ message: 'Profile picture deleted successfully' });
    } catch (err: unknown) {
      fail(res, err, 'Error deleting profile picture');
    }
  };

  /**
   * Adds a new photo to user's gallery
   * @param {Object} req - Express request object containing the uploaded image file
   * @param {Object} res - Express response object to send success/error message
   * @returns {Object} JSON response indicating success or error
   */
  export const addGalleryPicture = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      // Validate that a file was uploaded
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const count = await pool.query('SELECT COUNT(*)::int AS n FROM photos WHERE user_id = $1', [userId]);
      if (count.rows[0].n >= MAX_PHOTOS) {
        return res.status(400).json({ error: `You can have up to ${MAX_PHOTOS} photos` });
      }
      const photoPath = await savePhotoFile(req.file.buffer);
      await pool.query('INSERT INTO photos (user_id, photo_url, is_profile_picture) VALUES ($1, $2, FALSE)', [userId, photoPath]);

      res.status(200).json({ message: 'Gallery picture added successfully' });
    } catch (err: unknown) {
      fail(res, err, 'Error adding gallery picture');
    }
  };

  /**
   * Deletes a specific gallery photo by ID
   * @param {Object} req - Express request object with photo ID parameter
   * @param {Object} res - Express response object to send success/error message
   * @returns {Object} JSON response indicating success or error
   */
  export const deleteGalleryPicture = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      const photoId = req.params.pictureId;

      const removed = await pool.query(
        'DELETE FROM photos WHERE id = $1 AND user_id = $2 AND NOT is_profile_picture RETURNING photo_url',
        [Number(photoId) || 0, userId]
      );
      if (!removed.rowCount) return res.status(404).json({ error: 'Gallery picture not found' });
      await deletePhotoFile(removed.rows[0].photo_url);

      res.status(200).json({ message: 'Gallery picture deleted successfully' });
    } catch (err: unknown) {
      fail(res, err, 'Error deleting gallery picture');
    }
  };

  /**
   * Handles user logout by clearing authentication cookie
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object to clear cookie and send success message
   * @returns {Object} JSON response confirming logout
   */

  /**
   * Completes user profile setup with initial data, tags, and photos
   */
  export const completeProfile = async (req: any, res: any): Promise<void | Response> => {
    const saved: string[] = [];
    try {
      const userId = req.user?.data?.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });

      const { gender, sexualPreference, birth_date, biography = '', profilePhotoIndex } = req.body;
      const interests = parseTags(req.body.interests);
      const files: any[] = req.files ?? [];

      if (!GENDERS.includes(gender)) return res.status(400).json({ error: 'Please choose your gender' });
      if (!['men', 'women', 'both'].includes(sexualPreference))
        return res.status(400).json({ error: 'Please choose who you are interested in' });
      if (!birth_date || Number.isNaN(Date.parse(birth_date)))
        return res.status(400).json({ error: 'Please enter your birth date' });
      if (!isValidAge(birth_date))
        return res.status(400).json({ error: `You must be at least ${MIN_AGE} years old` });
      if (!interests) return res.status(400).json({ error: 'Interests must be a list' });
      if (files.length < 1 || files.length > MAX_PHOTOS)
        return res.status(400).json({ error: `Please add 1 to ${MAX_PHOTOS} photos` });

      const existing = await pool.query('SELECT 1 FROM profiles WHERE user_id = $1', [userId]);
      if (existing.rowCount) return res.status(403).json({ error: 'Profile already created' });

      for (const file of files) saved.push(await savePhotoFile(file.buffer));
      const wanted = files.findIndex((file) => file.fieldname === `photo${parseInt(profilePhotoIndex)}`);
      const main = Math.max(wanted, 0);

      // All or nothing, so that a failure half way can simply be tried again.
      const user = await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO profiles (user_id, gender, sexual_preference, biography, birth_date) VALUES ($1, $2, $3, $4, $5)`,
          [userId, gender, toDatabasePreference(sexualPreference), String(biography).slice(0, 150), birth_date]
        );
        for (const [index, url] of saved.entries()) {
          await client.query(
            'INSERT INTO photos (user_id, photo_url, is_profile_picture) VALUES ($1, $2, $3)',
            [userId, url, index === main]
          );
        }
        const { rows } = await client.query(
          'UPDATE users SET completed_profile = TRUE WHERE id = $1 RETURNING *', [userId]
        );
        return rows[0];
      });
      await setTags(userId, interests);

      startSession(res, user);
      res.status(200).json({ message: 'profile completed', username: user.username });
    } catch (err: unknown) {
      for (const url of saved) await deletePhotoFile(url).catch(() => undefined);
      fail(res, err, 'Error completing profile');
    }
  };

  // users tags routes handled in tagController.js

  /**
   * Add a new tag to user's profile
   * @route POST /profile/add-tag
   * @access Protected
   */
  export const addUserTag = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      let { tagName } = req.body;

      if (!tagName)
        return res.status(400).json({ error: 'Tag name is required' });
      if (typeof tagName !== 'string' || tagName.trim() === '')
        return res.status(400).json({ error: 'Invalid tag name' });
      if (tagName.length > 30)
        return res
          .status(400)
          .json({ error: 'Tag name too long (max 30 characters)' });
      tagName = tagName.trim();
      const tagNameWithHash = tagName.startsWith('#') ? tagName : `#${tagName}`;
      const ref = await Tags.select(['*']).where('name', tagNameWithHash).run();
      let tag = ref.rows[0];
      if (!tag) {
        try {
          const ret = await Tags.insert({ name: tagNameWithHash, created_at: new Date() }).returning(['*']).run();
          tag = ret.rows[0];
        } catch (createErr: any) {
          if (createErr.code === '23505') {
            const ref = await Tags.select(['*']).where('name', tagNameWithHash).run();
            tag = ref.rows[0];
            if (!tag) {
              return res.status(500).json({ error: 'Failed to create tag' });
            }
          } else {
            throw createErr;
          }
        }
      }

      // Check if user already has this tag
      const userTagExists = await UserTags.select(['*']).where('user_id', userId)
        .where('tag_id', (tag as any).id)
        .run()
        .then((result) => result.rows[0]);
      if (userTagExists) {
        return res.status(400).json({ error: 'User already has this tag' });
      }

      // Create user-tag association
      await UserTags.insert({ user_id: userId, tag_id: (tag as any).id }).run();

      res.status(200).json({ message: 'Tag added successfully', tag });
    } catch (err: unknown) {
      console.error('Error adding tag:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  /**
   * Remove a tag from user's profile
   * @route DELETE /profile/remove-tag/:tagId
   * @access Protected
   */
  export const removeUserTag = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      const { tagId } = req.params;

      // Verify tag exists and belongs to user
      const userTags = await UserTags.select(['t.id', 't.name']).from('user_tags ut')
        .join('INNER', 'tags t', 'ut.tag_id = t.id').where('ut.user_id', userId)
        .run().then((result) => result.rows);
      const tagExists = userTags.some((tag: any) => tag.id == tagId);

      if (!tagExists) {
        return res.status(404).json({ error: 'Tag not found in user profile' });
      }

      // Remove user-tag association
      await pool.query(
        'DELETE FROM user_tags WHERE user_id = $1 AND tag_id = $2',
        [userId, tagId]
      );

      res.status(200).json({ message: 'Tag removed successfully' });
    } catch (err: unknown) {
      console.error('Error removing tag:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  /**
   * Update user's tags (replace all current tags with new ones)
   * @route PUT /profile/update-tags
   * @access Protected
   */
  export const updateUserTags = async (req: any, res: any): Promise<void | Response> => {
    try {
      const userId = req.user?.data.id;
      if (!userId) return res.status(401).json({ error: 'Unauthorized' });
      const tags = parseTags(req.body.tags);
      if (!tags) return res.status(400).json({ error: 'Tags must be an array' });
      await setTags(userId, tags);

      // Return updated tags
      const updatedTags = await UserTags.select(['t.id', 't.name']).from('user_tags ut')
        .join('INNER', 'tags t', 'ut.tag_id = t.id').where('ut.user_id', userId)
        .run().then((result) => result.rows);
      res
        .status(200)
        .json({ message: 'Tags updated successfully', tags: updatedTags });
    } catch (err: unknown) {
      console.error('Error updating tags:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  /**
   * Get all available tags (for tag suggestions)
   * @route GET /profile/available-tags
   * @access Protected
   */
  export const getAvailableTags = async (req: any, res: any): Promise<void> => {
    try {
      const result = await pool.query('SELECT id, name FROM tags ORDER BY name');
      res.status(200).json(result.rows);
    } catch (err: unknown) {
      console.error('Error fetching available tags:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  };

  // // =============================================================================
  // // LOCATION MANAGEMENT ROUTES
  // // =============================================================================

  /**
   * Updates the user's location (latitude, longitude) and reverse geocodes to get city and country
   * @route PUT /profile/location
   * @access Protected
   */
  export const updateLocation = async (req: any, res: any): Promise<void | Response> => {
    const { latitude, longitude } = req.body;
    const userId = req.user?.data.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });

    if (
      latitude == null || longitude == null ||
      !(Math.abs(Number(latitude)) <= 90) || !(Math.abs(Number(longitude)) <= 180)
    ) {
      return res
        .status(400)
        .json({ message: 'Latitude and longitude are required' });
    }

    try {
      let city, country;
      try {
        const geo = await reverseGeocode(latitude, longitude);
        city = geo.city;
        country = geo.country;
      } catch (geoError) {
        console.warn(`Reverse geocode failed for (${latitude}, ${longitude}):`, geoError);
      }
      
      const updateData: any = {
        latitude: latitude,
        longitude: longitude,
        updated_at: new Date(),
      };
      
      if (city) updateData.city = city;
      if (country) updateData.country = country;

      const updatedUser = await Profiles.update(updateData).where('user_id', userId).returning(['*'])
        .run().then(result => result.rows[0]);
      res
        .status(200)
        .json({ message: 'Location updated successfully', user: updatedUser });
    } catch (error: unknown) {
      res
        .status(500)
        .json({ message: 'Error updating location' });
    }
  };
