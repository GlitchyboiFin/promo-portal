// POST /api/rsvp {event_id, coming: true|false}: "Are you coming to this event?"
// A team member answers for themself; owner/admins may also answer for anyone by adding person_id.
// Only current (upcoming) events can be answered. Every change is in the history.
import { json, sameOrigin, readJson } from "../../lib/auth.js";
import { syncPast, ensureSchema, audit, EDIT_ROLES } from "../../lib/store.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected." }, 503);
  const { body, error } = await readJson(request, 1024);
  if (error) return error;
  if (!body || typeof body.event_id !== "string" || typeof body.coming !== "boolean") {
    return json({ error: "Send event_id and coming (true or false)." }, 400);
  }

  let personId = session.id;
  if (session.role !== "user") {
    if (!EDIT_ROLES.has(session.role) || typeof body.person_id !== "string") return json({ error: "Choose a person." }, 400);
    personId = body.person_id;
  }

  const [, person, event, current] = await env.DB.batch([
    syncPast(env),
    env.DB.prepare("SELECT id, name FROM people WHERE id = ?").bind(personId),
    env.DB.prepare("SELECT id, name, title, past, kind FROM events WHERE id = ?").bind(body.event_id),
    env.DB.prepare("SELECT coming FROM rsvp WHERE person_id = ? AND event_id = ?").bind(personId, body.event_id),
  ]);
  const p = person.results && person.results[0];
  const e = event.results && event.results[0];
  if (!p) return json({ error: "Please sign in again." }, 401);
  if (!e || e.kind !== "event") return json({ error: "That event was not found." }, 404);
  if (e.past === 1) return json({ error: "That event is already over." }, 409);
  const before = current.results && current.results[0] ? current.results[0].coming === 1 : null;
  if (before === body.coming) return json({ ok: true, coming: body.coming, unchanged: true });

  const label = e.title || e.name;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO rsvp (person_id, event_id, coming, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(person_id, event_id) DO UPDATE SET coming = excluded.coming, updated_at = excluded.updated_at"
    ).bind(p.id, e.id, body.coming ? 1 : 0, new Date().toISOString()),
    audit(env, session.who, "rsvp", { coming: before }, { coming: body.coming }, {
      summary: `${p.name} ${body.coming ? "is coming to" : "is not coming to"} ${label}`,
      person: p,
      event: { id: e.id, name: e.name },
    }),
  ]);
  return json({ ok: true, coming: body.coming });
}
