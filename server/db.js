const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const dataDirectory = path.resolve(process.env.DATA_DIRECTORY || path.join(__dirname, '..', 'data'));
fs.mkdirSync(dataDirectory, { recursive: true });

const db = new Database(path.join(dataDirectory, 'island-shoreline.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('secure_delete = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('Super Admin', 'Editor')),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS google_login_nonces (
    nonce_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS admin_recovery_tokens (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS content (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    slug TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Draft',
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    deleted_at TEXT,
    UNIQUE(kind, slug)
  );
  CREATE INDEX IF NOT EXISTS content_lookup ON content(kind, status, deleted_at);
  CREATE TABLE IF NOT EXISTS content_drafts (
    content_id INTEGER PRIMARY KEY REFERENCES content(id) ON DELETE CASCADE,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS site_sections (
    name TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS media (
    id INTEGER PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    alt_text TEXT NOT NULL DEFAULT '',
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS site_section_drafts (
    name TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    user_email TEXT NOT NULL,
    action TEXT NOT NULL,
    section TEXT NOT NULL,
    item_id TEXT,
    timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY,
    external_id TEXT UNIQUE,
    author_name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    text TEXT NOT NULL,
    relative_time TEXT NOT NULL DEFAULT '',
    profile_photo_url TEXT NOT NULL DEFAULT '',
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS enquiries (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    listing_slug TEXT,
    status TEXT NOT NULL DEFAULT 'New',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS redirects (
    source TEXT PRIMARY KEY,
    destination TEXT NOT NULL,
    status_code INTEGER NOT NULL DEFAULT 301
  );
`);

const auditColumns = new Set(db.prepare('PRAGMA table_info(audit_log)').all().map(column => column.name));
if (!auditColumns.has('ip_address')) db.exec('ALTER TABLE audit_log ADD COLUMN ip_address TEXT');
if (!auditColumns.has('user_agent')) db.exec('ALTER TABLE audit_log ADD COLUMN user_agent TEXT');

const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(column => column.name));
if (userColumns.has('password_hash')) {
  db.prepare('UPDATE users SET active = 0').run();
  db.prepare("DELETE FROM sessions WHERE json_valid(data) AND json_type(data, '$.user') IS NOT NULL").run();
  db.exec('ALTER TABLE users DROP COLUMN password_hash');
}
if (userColumns.has('force_password_change')) db.exec('ALTER TABLE users DROP COLUMN force_password_change');
db.exec('DROP TABLE IF EXISTS password_resets; DROP TABLE IF EXISTS login_attempts;');

module.exports = db;
