// GET /api/history?person=<id>&event=<id>&before=<row id>: the change log for owner and admins,
// newest first, 50 rows at a time. Rows carry readable summaries only (never password values).
import { json } from "../../lib/auth.js";
import { ensureSchema, EDIT_ROLES } from "../../lib/store.js";

const PAGE = 50;

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!EDIT_ROLES.has(context.data.session.role)) return json({ error: "You cannot see the history." }, 403);
  const role = context.data.session.role;
  if (!(await ensureSchema(env))) return json({ role, storage: false, rows: [] });
  const url = new URL(request.url);
  const person = (url.searchParams.get("person") || "").slice(0, 100);
  const event = (url.searchParams.get("event") || "").slice(0, 100);
  const before = Number(url.searchParams.get("before") || 0);
  const where = [];
  const args = [];
  if (person) {
    where.push("a.person_id = ?");
    args.push(person);
  }
  if (event) {
    where.push("a.event_id = ?");
    args.push(event);
  }
  if (Number.isInteger(before) && before > 0) {
    where.push("a.id < ?");
    args.push(before);
  }
  const sql =
    "SELECT a.id, a.at, a.who, a.summary, a.person_id, COALESCE(p.name, a.person_name) AS person_name, " +
    "a.event_id, COALESCE(e.name, a.event_name) AS event_name, w.name AS user_name " +
    "FROM audit a LEFT JOIN people p ON p.id = a.person_id LEFT JOIN events e ON e.id = a.event_id " +
    "LEFT JOIN people w ON a.who = 'user:' || w.id " +
    (where.length ? "WHERE " + where.join(" AND ") + " " : "") +
    "ORDER BY a.id DESC LIMIT " + (PAGE + 1);
  const rows = (await env.DB.prepare(sql).bind(...args).all()).results || [];
  const more = rows.length > PAGE;
  const page = rows.slice(0, PAGE).map((r) => ({
    id: r.id,
    at: r.at,
    who: whoLabel(r.who, r.user_name),
    summary: r.summary,
    person: r.person_id ? { id: r.person_id, name: r.person_name || r.person_id } : null,
    event: r.event_id ? { id: r.event_id, name: r.event_name || r.event_id } : null,
  }));
  const [people, events] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, active FROM people ORDER BY sort, name"),
    env.DB.prepare("SELECT id, name, kind FROM events ORDER BY sort"),
  ]);
  return json({ role, storage: true, rows: page, more, people: people.results || [], events: events.results || [] });
}

function whoLabel(who, userName) {
  if (who === "owner") return "Owner";
  if (who === "admin-password") return "Admin (password)";
  if (who === "admin-link") return "Admin (link)";
  if (who && who.startsWith("user:")) return userName || who.slice(5);
  return who || "";
}
