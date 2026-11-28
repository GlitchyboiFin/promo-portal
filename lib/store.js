// Portal data: Cloudflare D1 database bound as DB.
// Tables are created on first use (CREATE TABLE IF NOT EXISTS), so nobody has to run SQL by hand;
// migrations/0001_schema.sql holds the same schema for reference.
import { readConfig, verifySessionCookieValue, getCookie, hexHmac, randomToken, COOKIE_NAME } from "./auth.js";

// Who may edit numbers, events, the PAST divider and people. Password and key management is owner only.
export const EDIT_ROLES = new Set(["owner", "admin"]);
export const MANAGE_ROLES = new Set(["owner"]);

// The portal's time zone: decides the day an event becomes past and how times are shown.
// The browser side has the same setting in site/assets/promo-common.js (P.TIME_ZONE).
export const TIME_ZONE = "Europe/Helsinki";
export const EDIT_COLORS = new Set(["yellow", "magenta"]);

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY, number TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, handles TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
    pw_key TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'none', version INTEGER NOT NULL DEFAULT 0,
    fb TEXT NOT NULL DEFAULT '', ig TEXT NOT NULL DEFAULT '', other TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '', mark TEXT NOT NULL DEFAULT '', pw_set_at TEXT NOT NULL DEFAULT '',
    removed_at TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL DEFAULT '', announced TEXT NOT NULL DEFAULT '',
    minimum TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event','year')),
    past INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
    date_iso TEXT NOT NULL DEFAULT '', announced_iso TEXT NOT NULL DEFAULT '', facebook_url TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    materials TEXT NOT NULL DEFAULT '[]', guest_token TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS counts (
    person_id TEXT NOT NULL, event_id TEXT NOT NULL, value TEXT NOT NULL DEFAULT '', color_override TEXT,
    PRIMARY KEY (person_id, event_id))`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '', person_id TEXT, person_name TEXT, event_id TEXT, event_name TEXT,
    before TEXT, after TEXT)`,
  `CREATE INDEX IF NOT EXISTS audit_person ON audit (person_id, id)`,
  `CREATE INDEX IF NOT EXISTS audit_event ON audit (event_id, id)`,
  `CREATE TABLE IF NOT EXISTS login_fail (ip TEXT NOT NULL, at INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_fail_ip ON login_fail (ip, at)`,
  `CREATE TABLE IF NOT EXISTS rsvp (
    person_id TEXT NOT NULL, event_id TEXT NOT NULL, coming INTEGER NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (person_id, event_id))`,
];

// Columns added after the first release, as [table, column, type]. A database created before a column
// existed gets it via ALTER TABLE on the next request (remember to raise SCHEMA_VERSION too).
// Example: ["people", "phone", "TEXT NOT NULL DEFAULT ''"]
const ADDED_COLUMNS = [];

let schemaReady = null;

// Raise this whenever SCHEMA or ADDED_COLUMNS change: a database already at this version skips the
// table checks (one quick read instead of a write batch on every fresh worker, so pages open faster).
const SCHEMA_VERSION = "1";

async function createSchema(env) {
  let current = {};
  try {
    const rows = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('schema_version', 'pw_wrap', 'admin')").all();
    current = Object.fromEntries((rows.results || []).map((r) => [r.key, r.value]));
  } catch {
    // No settings table yet: create everything below.
  }
  if (current.schema_version !== SCHEMA_VERSION) await upgradeTables(env);
  await wrapStoredKeys(env, current.pw_wrap || "");
  let admin = null;
  try {
    admin = JSON.parse(current.admin || "null");
  } catch {
    admin = null;
  }
  if (admin && admin.linkToken) await hashAdminLink(env);
}

async function upgradeTables(env) {
  await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
  const [people, events] = await env.DB.batch([
    env.DB.prepare("SELECT name FROM pragma_table_info('people')"),
    env.DB.prepare("SELECT name FROM pragma_table_info('events')"),
  ]);
  const have = { people: new Set((people.results || []).map((r) => r.name)), events: new Set((events.results || []).map((r) => r.name)) };
  const alters = ADDED_COLUMNS.filter(([table, column]) => !have[table].has(column))
    .map(([table, column, type]) => env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`));
  if (alters.length) await env.DB.batch(alters);
  await setSetting(env, "schema_version", SCHEMA_VERSION).run();
}

// Creates or upgrades the tables once per worker instance. Returns false when no database is bound.
export async function ensureSchema(env) {
  if (!env || !env.DB) return false;
  if (!schemaReady) {
    schemaReady = createSchema(env).catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
  return true;
}

// Today's date in the portal's time zone as YYYY-MM-DD.
export function todayLocal() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

// PAST follows the dates: a dated event is past from the day after its event day (portal time zone).
// Only rows whose state is wrong are written, so this is a no-op most of the time. Put it first in a
// batch so the reads after it already see the right state.
export function syncPast(env) {
  const today = todayLocal();
  return env.DB.prepare(
    "UPDATE events SET past = (date_iso < ?) WHERE kind = 'event' AND COALESCE(date_iso, '') <> '' AND past <> (date_iso < ?)"
  ).bind(today, today);
}

export function nowIso() {
  return new Date().toISOString();
}

export async function getSetting(env, key) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
  return row ? row.value : null;
}

export function setSetting(env, key, value) {
  return env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value);
}

export async function getJsonSetting(env, key) {
  const text = await getSetting(env, key);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Secret mixed into every stored password hash. Kept in the database (not derived from the owner's
// password), so changing APP_PASSWORDS never breaks the team's passwords.
export async function getPepper(env, create) {
  let pepper = await getSetting(env, "pepper");
  if (!pepper && create) {
    pepper = randomToken(32);
    await env.DB.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('pepper', ?)").bind(pepper).run();
    pepper = await getSetting(env, "pepper"); // Another request may have won the race.
  }
  return pepper;
}

// The PASSWORD_PEPPER secret (set in Cloudflare, never in the database). When it is set, every stored
// password and link key is HMAC'ed once more with it, so a copy of the database alone is useless for
// guessing passwords. Never change or remove it once set: every team and admin password would stop working.
function pepperSecret(env) {
  const value = env && typeof env.PASSWORD_PEPPER === "string" ? env.PASSWORD_PEPPER.trim() : "";
  return value.length >= 32 ? value : "";
}

async function wrapKey(env, inner) {
  const secret = pepperSecret(env);
  return secret ? hexHmac(secret, "wrap:" + inner) : inner;
}

// Stored form of a team/admin password: HMAC-SHA256(pepper, "pw:" + password), lowercase hex,
// wrapped with PASSWORD_PEPPER when that secret is set.
export async function passwordKey(env, password, create) {
  const pepper = await getPepper(env, create);
  if (!pepper) return null;
  return wrapKey(env, await hexHmac(pepper, "pw:" + String(password).trim()));
}

// Stored form of the admin link's token (the token itself is never stored).
export async function linkKey(env, token, create) {
  const pepper = await getPepper(env, create);
  if (!pepper) return null;
  return wrapKey(env, await hexHmac(pepper, "link:" + String(token).trim()));
}

// When PASSWORD_PEPPER is first set: wrap every stored key once, in one transaction. The marker row goes
// in first, so a second worker doing the same at the same moment fails as a whole and changes nothing.
async function wrapStoredKeys(env, marker) {
  const secret = pepperSecret(env);
  if (!secret) return;
  const fingerprint = await hexHmac(secret, "fingerprint");
  if (marker) return; // already wrapped (a different fingerprint means the secret was changed: see pepperSecret)
  const people = (await env.DB.prepare("SELECT id, pw_key FROM people WHERE pw_key IS NOT NULL AND pw_key <> ''").all()).results || [];
  const admin = (await getJsonSetting(env, "admin")) || {};
  const statements = [env.DB.prepare("INSERT INTO settings (key, value) VALUES ('pw_wrap', ?)").bind(fingerprint)];
  if (people.length) {
    const lit = (v) => "'" + String(v).replace(/'/g, "''") + "'";
    const cases = [];
    for (const p of people) cases.push(`WHEN id = ${lit(p.id)} AND pw_key = ${lit(p.pw_key)} THEN ${lit(await hexHmac(secret, "wrap:" + p.pw_key))}`);
    statements.push(env.DB.prepare(`UPDATE people SET pw_key = CASE ${cases.join(" ")} ELSE pw_key END WHERE pw_key IS NOT NULL AND pw_key <> ''`));
  }
  const next = { ...admin };
  if (admin.pwKey) next.pwKey = await hexHmac(secret, "wrap:" + admin.pwKey);
  if (admin.linkKey) next.linkKey = await hexHmac(secret, "wrap:" + admin.linkKey);
  if (admin.pwKey || admin.linkKey) statements.push(setSetting(env, "admin", JSON.stringify(next)));
  try {
    await env.DB.batch(statements);
  } catch {
    // Another worker wrapped them first.
  }
}

// An admin link made before links were stored as keys: keep it working, but store only its key.
async function hashAdminLink(env) {
  const admin = await getJsonSetting(env, "admin");
  if (!admin || !admin.linkToken) return;
  const next = { ...admin, linkKey: await linkKey(env, admin.linkToken, true) };
  delete next.linkToken;
  await setSetting(env, "admin", JSON.stringify(next)).run();
}

// One change-log row. `what` is a short machine label, `info.summary` the readable line shown on the
// History page; person/event ids and names make the log filterable. Never pass password values here.
export function audit(env, who, what, before, after, info = {}) {
  const asJson = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
  return env.DB.prepare(
    "INSERT INTO audit (at, who, what, summary, person_id, person_name, event_id, event_name, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(
    nowIso(), who, what, info.summary || what,
    info.person ? info.person.id : null, info.person ? info.person.name : null,
    info.event ? info.event.id : null, info.event ? info.event.name : null,
    asJson(before), asJson(after)
  );
}

export function touch(env) {
  return setSetting(env, "updated_at", nowIso());
}

// Short, readable, unguessable token for links (admin link, shared guest lists): 14 characters from
// 31 letters/digits without look-alikes (about 69 bits).
const NICE = "abcdefghjkmnpqrstuvwxyz23456789";
export function niceToken(length = 14) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += NICE[b % NICE.length];
  return out;
}

// A temporary password stops working after this many days (the person asks for a new one).
export const TEMP_PASSWORD_DAYS = 14;
export function tempExpired(person) {
  if (!person || person.status !== "temporary" || !person.pw_set_at) return false;
  return Date.now() - Date.parse(person.pw_set_at) > TEMP_PASSWORD_DAYS * 86400000;
}

// Temporary last-name passwords are matched loosely: lower case, no accents (ä -> a), no spaces.
export function loosePassword(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, "");
}

// The guest list of an event: active team members who reached the event's number of ads and have not said
// they are not coming. Sorted by name. Shared by the editors' page and the public share link.
export async function guestList(env, event) {
  const need = Number(String(event.minimum || "").trim());
  const [people, counts, rsvp] = await env.DB.batch([
    env.DB.prepare("SELECT id, number, name FROM people WHERE active = 1"),
    env.DB.prepare("SELECT person_id, value FROM counts WHERE event_id = ?").bind(event.id),
    env.DB.prepare("SELECT person_id, coming FROM rsvp WHERE event_id = ?").bind(event.id),
  ]);
  const value = new Map((counts.results || []).map((c) => [c.person_id, c.value]));
  const answer = new Map((rsvp.results || []).map((r) => [r.person_id, r.coming]));
  if (!(need > 0)) return [];
  return (people.results || [])
    .map((p) => ({ name: p.name, number: p.number, value: value.get(p.id), posts: digitSum(value.get(p.id)), answered: answer.has(p.id) ? answer.get(p.id) === 1 : null }))
    .filter((g) => hasAccess(g.value, event.minimum) && g.answered !== false)
    .map(({ value: _, ...g }) => g)
    .sort((a, b) => a.name.localeCompare(b.name, "fi"));
}

// Sum of every number in a cell, e.g. "3+1" -> 4, "x" -> 0.
export function digitSum(text) {
  return (String(text || "").match(/\d+/g) || []).reduce((sum, part) => sum + Number(part), 0);
}

// Access to an event: the cell's ads (digit sum, so "3+4" = 7) reach the event's number. The same rule
// decides the green colour, who counts as joining, and the guest list.
export function hasAccess(value, minimum) {
  const need = Number(String(minimum || "").trim());
  return need > 0 && /\d/.test(String(value || "")) && digitSum(value) >= need;
}

// Automatic colour: green with access, red under the basic minimum, otherwise none (also for text like "x").
export const BASIC_MINIMUM = 2;
export function computedColor(value, minimum) {
  if (!/\d/.test(String(value || ""))) return "none";
  if (hasAccess(value, minimum)) return "green";
  return digitSum(value) < BASIC_MINIMUM ? "red" : "none";
}

export function slugify(text) {
  const slug = String(text || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return slug || "person";
}

export function newId(prefix) {
  return prefix + "-" + randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "x");
}

export function cleanText(value, max = 200) {
  return String(value === undefined || value === null ? "" : value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}

// Owner/admin notes about a person: several lines kept (shown as bullet points), other control characters dropped.
export function cleanNotes(value, max = 2000) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .split("\n").map((line) => line.trim().replace(/^[-•*]\s*/, "")).filter(Boolean).join("\n").slice(0, max);
}

// Person marks: "" (none) or "yellow" (keep an eye on them).
export const PERSON_MARKS = new Set(["", "yellow"]);

// A social-media handle: letters, digits, . _ - (max 60), a leading @ is dropped. Returns null when invalid.
export function cleanHandle(value) {
  const text = String(value === undefined || value === null ? "" : value).trim().replace(/^@+/, "");
  if (text.length > 60 || !/^[A-Za-z0-9._-]*$/.test(text)) return null;
  return text;
}

// YYYY-MM-DD that is a real date, or "".
export function cleanIsoDate(value) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(text + "T00:00:00Z");
  return !isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : "";
}

// "2026-02-05" -> "05.02." (the short form shown in the table).
export function shortDate(iso) {
  return iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." : "";
}

// A Facebook link (https, facebook.com / fb.com / fb.me), or "" when empty. Returns null when invalid.
// Promo material links of an event: [{label, url}] (stored as JSON).
export function parseMaterials(text) {
  try {
    const list = JSON.parse(text || "[]");
    return Array.isArray(list) ? list.filter((m) => m && typeof m.url === "string").map((m) => ({ label: String(m.label || ""), url: m.url })) : [];
  } catch {
    return [];
  }
}

// Cleans a materials list from a request: at most 30 links, each https://, labels up to 80 characters.
// Returns {list} or {error}.
export function cleanMaterials(value) {
  if (!Array.isArray(value)) return { error: "Materials must be a list." };
  if (value.length > 30) return { error: "At most 30 materials per event." };
  const list = [];
  for (const item of value) {
    const url = cleanHttpsUrl(item && item.url);
    if (!url) return { error: "Every material needs an https:// link." };
    list.push({ label: cleanText(item.label, 80), url });
  }
  return { list };
}

// Any https:// link (promo material folders: Google Drive, Dropbox ...). "" = none, null = invalid.
export function cleanHttpsUrl(value) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  if (!text) return "";
  if (text.length > 500) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return url.protocol === "https:" ? url.toString() : null;
}

export function cleanFacebookUrl(value) {
  const text = String(value === undefined || value === null ? "" : value).trim();
  if (!text) return "";
  if (text.length > 300) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !/(^|\.)(facebook\.com|fb\.com|fb\.me)$/i.test(url.hostname)) return null;
  return url.toString();
}

// Who signed in, checked against the database: {role, id, who, status?, name?} or null.
export async function resolveSession(env, request) {
  const config = readConfig(env);
  const cookie = getCookie(request, COOKIE_NAME);
  if (!config || !cookie) return null;
  const body = await verifySessionCookieValue(config, cookie, Math.floor(Date.now() / 1000));
  if (!body) return null;
  if (body.r === "owner") return { role: "owner", id: body.i, who: "owner" };
  if (!(await ensureSchema(env))) return null;
  if (body.r === "admin") {
    const admin = await getJsonSetting(env, "admin");
    if (!admin) return null;
    const version = body.i === "link" ? admin.linkVersion : admin.version;
    if (!Number.isInteger(version) || version !== body.v) return null;
    if (body.i === "link" ? !admin.linkKey : !admin.pwKey) return null;
    return { role: "admin", id: body.i, who: body.i === "link" ? "admin-link" : "admin-password" };
  }
  const person = await env.DB.prepare("SELECT id, name, status, version, active FROM people WHERE id = ?").bind(body.i).first();
  if (!person || person.active !== 1 || person.status === "none" || person.version !== body.v) return null;
  return { role: "user", id: person.id, who: "user:" + person.id, status: person.status, name: person.name };
}

export async function loadAll(env, personId = null) {
  // personId: only that person's rows (a team member's own page); null: everyone (owner/admins).
  const one = personId !== null;
  const where = one ? " WHERE person_id = ?" : "";
  const bind = (stmt) => (one ? stmt.bind(personId) : stmt);
  const [, events, people, counts, updated, rsvp] = await env.DB.batch([
    syncPast(env),
    env.DB.prepare("SELECT id, name, date, announced, minimum, kind, past, sort, date_iso, announced_iso, facebook_url, title, materials, guest_token FROM events ORDER BY sort, id"),
    one
      ? env.DB.prepare("SELECT id, number, name, handles, active, sort, status, fb, ig, other, notes, mark, removed_at FROM people WHERE id = ?").bind(personId)
      : env.DB.prepare("SELECT id, number, name, handles, active, sort, status, fb, ig, other, notes, mark, removed_at FROM people ORDER BY sort, name"),
    bind(env.DB.prepare("SELECT person_id, event_id, value, color_override FROM counts" + where)),
    env.DB.prepare("SELECT value FROM settings WHERE key = 'updated_at'"),
    bind(env.DB.prepare("SELECT person_id, event_id, coming FROM rsvp" + where)),
  ]);
  return {
    events: events.results || [],
    people: people.results || [],
    counts: counts.results || [],
    updatedAt: updated.results && updated.results[0] ? updated.results[0].value : null,
    rsvp: rsvp.results || [],
  };
}

// Table view: columns in order with a {kind:"past"} divider before the first past column,
// and each person's cells with their display colour. Year columns show the sum of their group
// (the events after them up to the next year column). Users only get themselves, without notes or marks.
export function buildView(all, options) {
  const { personId = null, editor = false, includeInactive = false } = options || {};
  const columns = [];
  let dividerDone = false;
  for (const e of all.events) {
    if (e.past === 1 && !dividerDone) {
      columns.push({ kind: "past" });
      dividerDone = true;
    }
    columns.push({
      id: e.id, kind: e.kind, name: e.name, date: e.date, announced: e.announced, minimum: e.minimum, past: e.past === 1,
      date_iso: e.date_iso || "", announced_iso: e.announced_iso || "", facebook_url: e.facebook_url || "", title: e.title || "",
      materials: parseMaterials(e.materials),
      ...(editor ? { guest_token: e.guest_token || "" } : {}),
    });
  }
  if (!dividerDone) columns.push({ kind: "past" });

  // Year column -> the events it adds up. A year column named like "2027" counts every event dated in that
  // calendar year (1.1.–31.12.); other year columns count the events after them up to the next year column.
  const yearMembers = new Map();
  let currentYear = null;
  for (const e of all.events) {
    if (e.kind === "year") {
      currentYear = e.id;
      yearMembers.set(e.id, []);
    } else if (currentYear) {
      yearMembers.get(currentYear).push(e.id);
    }
  }
  for (const e of all.events) {
    if (e.kind === "year" && /^\d{4}$/.test(String(e.name || "").trim())) {
      const year = String(e.name).trim();
      yearMembers.set(e.id, all.events.filter((x) => x.kind === "event" && String(x.date_iso || "").slice(0, 4) === year).map((x) => x.id));
    }
  }

  const byCell = new Map();
  for (const c of all.counts) byCell.set(c.person_id + "\u0000" + c.event_id, c);

  const people = [];
  for (const p of all.people) {
    if (personId !== null && p.id !== personId) continue;
    if (!includeInactive && p.active !== 1) continue;
    const cells = {};
    for (const e of all.events) {
      const stored = byCell.get(p.id + "\u0000" + e.id);
      const override = stored && stored.color_override ? stored.color_override : null;
      if (e.kind === "year") {
        const members = yearMembers.get(e.id) || [];
        let any = false;
        let total = 0;
        for (const id of members) {
          const c = byCell.get(p.id + "\u0000" + id);
          if (c && /\d/.test(c.value)) {
            any = true;
            total += digitSum(c.value);
          }
        }
        cells[e.id] = { text: any ? String(total) : "", color: override || "none" };
      } else {
        const value = stored ? stored.value : "";
        cells[e.id] = { text: value, color: override || computedColor(value, e.minimum), manual: !!override };
      }
    }
    // "other" holds the TikTok handle; everyone allowed to see the person gets it.
    const coming = {};
    for (const r of all.rsvp || []) if (r.person_id === p.id) coming[r.event_id] = r.coming === 1;
    const person = { id: p.id, number: p.number, name: p.name, handles: p.handles, fb: p.fb || "", ig: p.ig || "", other: p.other || "", cells, coming };
    if (editor) {
      person.other = p.other || "";
      person.active = p.active === 1;
      person.status = p.status;
      person.notes = p.notes || "";
      person.mark = p.mark || "";
      person.removed_at = p.removed_at || "";
    }
    people.push(person);
  }
  return { updated_at: all.updatedAt, columns, people };
}

// Renumbers rows by their current order (10, 20, 30 ...) in one statement, so moves and inserts stay
// simple and a request never needs one query per row (the free plan allows only 50 queries per request).
export function renumberEvents(env) {
  return env.DB.prepare(
    "UPDATE events SET sort = (SELECT rn * 10 FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY sort, id) AS rn FROM events) r WHERE r.id = events.id)"
  ).run();
}

export function renumberPeople(env) {
  return env.DB.prepare(
    "UPDATE people SET sort = (SELECT rn * 10 FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY sort, name) AS rn FROM people) r WHERE r.id = people.id)"
  ).run();
}

// Readable temporary password: three short words and two digits, e.g. "kuu-mehu-42".
const WORDS = [
  "aalto", "aamu", "ilta", "kesa", "talvi", "kevat", "syksy", "kuu", "tahti", "aurinko", "pilvi", "sade", "lumi", "tuuli",
  "meri", "jarvi", "joki", "metsa", "kivi", "puu", "lehti", "kukka", "omena", "mansikka", "mustikka", "mehu", "kahvi", "tee",
  "leipa", "juusto", "pulla", "kakku", "sitruuna", "banaani", "kirsikka", "paaryna", "luumu", "persikka", "melooni", "kiivi",
  "kissa", "koira", "kettu", "karhu", "susi", "janis", "orava", "pollo", "kotka", "lokki", "joutsen", "hai", "valas", "delfiini",
  "rumpu", "kitara", "basso", "biitti", "disko", "valo", "laser", "tanssi", "laulu", "rytmi", "beat", "bass", "drop", "vibe",
  "neon", "sky", "star", "moon", "sun", "wave", "storm", "fire", "ice", "gold", "silver", "blue", "green", "pink", "red",
  "night", "party", "club", "stage", "crowd", "echo", "pulse", "tempo", "loop", "remix", "vinyl", "radio", "sound", "flash",
];

export function temporaryPassword() {
  const pick = new Uint32Array(4);
  crypto.getRandomValues(pick);
  const words = [0, 1, 2].map((i) => WORDS[pick[i] % WORDS.length]);
  return words.join("-") + "-" + String(10 + (pick[3] % 90));
}

// Sign-in throttling. Each wrong password (and each password a member may not choose) is recorded per
// address. 10 within 15 minutes lock that address for the rest of the 15 minutes. Many failures from
// everywhere together only slow sign-in down (they never lock out the whole team).
export const LOCK_WINDOW_SECONDS = 15 * 60;
const LOCK_PER_ADDRESS = 10;
const SLOW_IN_TOTAL = 300;

export async function signInState(env, ip) {
  const since = Math.floor(Date.now() / 1000) - LOCK_WINDOW_SECONDS;
  const [mine, all] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS n FROM login_fail WHERE ip = ? AND at > ?").bind(ip, since),
    env.DB.prepare("SELECT COUNT(*) AS n FROM login_fail WHERE at > ?").bind(since),
  ]);
  return { locked: (mine.results[0].n || 0) >= LOCK_PER_ADDRESS, busy: (all.results[0].n || 0) >= SLOW_IN_TOTAL };
}

export async function noteFailure(env, ip) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO login_fail (ip, at) VALUES (?, ?)").bind(ip, now),
    env.DB.prepare("DELETE FROM login_fail WHERE at < ?").bind(now - 86400),
  ]);
}
