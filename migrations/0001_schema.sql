-- Portal database schema (Cloudflare D1 / SQLite).
-- You do not have to run this: lib/store.js creates the same tables automatically on the first request.
-- It is here for reference, or to set up a database by hand:
--   npx wrangler d1 execute <database-name> --remote --file migrations/0001_schema.sql

CREATE TABLE IF NOT EXISTS people (
  id TEXT PRIMARY KEY, number TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, handles TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
  pw_key TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'none', version INTEGER NOT NULL DEFAULT 0,
  fb TEXT NOT NULL DEFAULT '', ig TEXT NOT NULL DEFAULT '', other TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', mark TEXT NOT NULL DEFAULT '', pw_set_at TEXT NOT NULL DEFAULT '',
  removed_at TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL DEFAULT '', announced TEXT NOT NULL DEFAULT '',
  minimum TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event','year')),
  past INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  date_iso TEXT NOT NULL DEFAULT '', announced_iso TEXT NOT NULL DEFAULT '', facebook_url TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
  materials TEXT NOT NULL DEFAULT '[]', guest_token TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS counts (
  person_id TEXT NOT NULL, event_id TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', color_override TEXT,
  PRIMARY KEY (person_id, event_id));

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '', person_id TEXT, person_name TEXT, event_id TEXT, event_name TEXT,
  before TEXT, after TEXT);

CREATE INDEX IF NOT EXISTS audit_person ON audit (person_id, id);

CREATE INDEX IF NOT EXISTS audit_event ON audit (event_id, id);

CREATE TABLE IF NOT EXISTS login_fail (ip TEXT NOT NULL, at INTEGER NOT NULL);

CREATE INDEX IF NOT EXISTS login_fail_ip ON login_fail (ip, at);

CREATE TABLE IF NOT EXISTS rsvp (
  person_id TEXT NOT NULL, event_id TEXT NOT NULL, coming INTEGER NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (person_id, event_id));
