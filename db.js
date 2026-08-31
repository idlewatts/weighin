'use strict';
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.WEIGHIN_DATA || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'weighin.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL UNIQUE,
  color_slot INTEGER NOT NULL,
  unit       TEXT    NOT NULL DEFAULT 'lb',
  start_kg   REAL    NOT NULL,
  is_admin   INTEGER NOT NULL DEFAULT 0,
  goal_kg    REAL,
  step_goal  INTEGER,
  avatar     BLOB,
  avatar_at  TEXT,
  created_at TEXT    NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT    PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT    NOT NULL,
  last_seen  TEXT    NOT NULL
);
-- One row per person per DAY. The day that falls on a week boundary is that
-- week's official weigh-in; every other row is an extra reading that shows on
-- the chart but never moves the leaderboard.
CREATE TABLE IF NOT EXISTS weights (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day       TEXT    NOT NULL,
  kg        REAL    NOT NULL,
  logged_at TEXT    NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS steps (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     TEXT    NOT NULL,
  count   INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_steps_day ON steps(day);
`);

/* ---------- settings ---------- */

const qGet = db.prepare('SELECT value FROM settings WHERE key = ?');
const qSet = db.prepare(
  'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

const getSetting = (key, fallback = null) => {
  const row = qGet.get(key);
  return row === undefined ? fallback : row.value;
};
const setSetting = (key, value) => qSet.run(key, String(value));

/* ---------- migrations ---------- */

/* Weigh-ins used to be keyed by week *index*. That silently relabelled every entry
   whenever the challenge start date moved: "week 0" kept its number but came to mean
   a different set of dates. Key them by the week's actual start date instead, the way
   steps have always been, so moving the start date re-buckets history truthfully. */
function migrateWeightsToDates() {
  const cols = db.prepare('PRAGMA table_info(weights)').all().map((c) => c.name);
  if (cols.includes('week_start') || !cols.includes('week')) return;

  const start = getSetting('start_date');
  db.exec('BEGIN');
  try {
    db.exec(`CREATE TABLE weights_new (
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      week_start TEXT    NOT NULL,
      kg         REAL    NOT NULL,
      logged_at  TEXT    NOT NULL,
      PRIMARY KEY (user_id, week_start)
    )`);

    if (start) {
      const [y, m, d] = start.split('-').map(Number);
      const base = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
      const ins = db.prepare(
        'INSERT OR REPLACE INTO weights_new(user_id, week_start, kg, logged_at) VALUES(?,?,?,?)'
      );
      for (const r of db.prepare('SELECT user_id, week, kg, logged_at FROM weights').all()) {
        const iso = new Date((base + r.week * 7) * 86400000).toISOString().slice(0, 10);
        ins.run(r.user_id, iso, r.kg, r.logged_at);
      }
    }

    db.exec('DROP TABLE weights');
    db.exec('ALTER TABLE weights_new RENAME TO weights');
    db.exec('COMMIT');
    console.log('[db] migrated weigh-ins from week numbers to dates');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
migrateWeightsToDates();

/* Weigh-ins went from one-per-week to one-per-day, so people can record extra
   readings between weigh-in days. The old `week_start` values already were the
   weigh-in days, so this is a straight rename — no data moves. */
function migrateWeightsToDaily() {
  const cols = db.prepare('PRAGMA table_info(weights)').all().map((c) => c.name);
  if (!cols.includes('week_start')) return;
  db.exec('ALTER TABLE weights RENAME COLUMN week_start TO day');
  console.log('[db] weigh-ins are now per-day; existing rows kept as weigh-in days');
}
migrateWeightsToDaily();

/* Profile photos live in the database rather than on disk: the backup stays a
   single file, and the container needs no extra writable path. They are small —
   the browser crops and re-encodes to roughly 25 KB before uploading. */
function migrateAddAvatars() {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (cols.includes('avatar')) return;
  db.exec('ALTER TABLE users ADD COLUMN avatar BLOB');
  db.exec('ALTER TABLE users ADD COLUMN avatar_at TEXT');
  console.log('[db] users can now have profile photos');
}
migrateAddAvatars();

/* Opt-in: keep your absolute weights off the shared views. Percentages, ranks and
   steps stay visible, so the competition is unaffected. */
function migrateAddPrivateWeights() {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (cols.includes('private_weights')) return;
  db.exec('ALTER TABLE users ADD COLUMN private_weights INTEGER NOT NULL DEFAULT 0');
  console.log('[db] members can now keep their weights private');
}
migrateAddPrivateWeights();

/* ---------- passwords ---------- */

const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({
  salt,
  hash: crypto.scryptSync(pw, salt, 64).toString('hex'),
});

const verifyPassword = (pw, salt, hash) => {
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(pw, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return candidate.length === known.length && crypto.timingSafeEqual(candidate, known);
};

/* ---------- sessions ---------- */

const newToken = () => crypto.randomBytes(32).toString('base64url');

const createSession = (userId = null) => {
  const token = newToken();
  const now = new Date().toISOString();
  db.prepare('INSERT INTO sessions(token, user_id, created_at, last_seen) VALUES(?,?,?,?)')
    .run(token, userId, now, now);
  return token;
};

const getSession = (token) => {
  if (!token) return null;
  const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
  if (!row) return null;
  db.prepare('UPDATE sessions SET last_seen = ? WHERE token = ?').run(new Date().toISOString(), token);
  return row;
};

const bindSession = (token, userId) =>
  db.prepare('UPDATE sessions SET user_id = ? WHERE token = ?').run(userId, token);

const dropSession = (token) => db.prepare('DELETE FROM sessions WHERE token = ?').run(token);

module.exports = {
  db, DB_PATH, DATA_DIR,
  getSetting, setSetting,
  hashPassword, verifyPassword,
  createSession, getSession, bindSession, dropSession,
};
