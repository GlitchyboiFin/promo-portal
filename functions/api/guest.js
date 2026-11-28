// GET /api/guest?token=<token> (public): the read-only guest list behind a shared link /g/<token>.
// Only names are shown. A wrong or turned-off token gets a plain "not found".
import { json, delay } from "../../lib/auth.js";
import { ensureSchema, guestList } from "../../lib/store.js";

export async function onRequestGet(context) {
  const { request, env } = context;
  const token = String(new URL(request.url).searchParams.get("token") || "");
  if (!/^[a-z0-9]{12,40}$/.test(token) || !(await ensureSchema(env))) {
    await delay(400);
    return json({ error: "This guest list link does not work (any more)." }, 404);
  }
  const event = await env.DB.prepare("SELECT id, name, title, date, date_iso, minimum FROM events WHERE guest_token = ? AND kind = 'event'").bind(token).first();
  if (!event) {
    await delay(400);
    return json({ error: "This guest list link does not work (any more)." }, 404);
  }
  const guests = (await guestList(env, event)).map((g) => ({ name: g.name }));
  return json({ event: { name: event.name, title: event.title || "", date_iso: event.date_iso || "", date: event.date || "" }, guests, canEdit: false, generated: new Date().toISOString() });
}
