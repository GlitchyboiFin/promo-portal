// GET /api/material: the upcoming events and their promo material links, for the Promo material page.
// Much lighter than /api/me (no people or numbers), so the page opens quickly.
import { json } from "../../lib/auth.js";
import { ensureSchema, EDIT_ROLES, parseMaterials } from "../../lib/store.js";

export async function onRequestGet(context) {
  const { env } = context;
  const session = context.data.session;
  const base = { role: session.role, canEdit: EDIT_ROLES.has(session.role) };
  if (!(await ensureSchema(env))) return json({ ...base, storage: false, events: [] });
  const [events, updated] = await env.DB.batch([
    env.DB.prepare("SELECT id, name, title, date, date_iso, materials FROM events WHERE kind = 'event' AND past = 0 ORDER BY sort, id"),
    env.DB.prepare("SELECT value FROM settings WHERE key = 'updated_at'"),
  ]);
  return json({
    ...base,
    storage: true,
    updated_at: updated.results && updated.results[0] ? updated.results[0].value : null,
    events: (events.results || []).map((e) => ({
      id: e.id, name: e.name, title: e.title || "", date: e.date || "", date_iso: e.date_iso || "", materials: parseMaterials(e.materials),
    })),
  });
}
