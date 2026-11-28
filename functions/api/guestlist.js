// /api/guestlist (owner and admins): the live guest list of one event, and its share link.
//   GET  ?event=<id>                      -> {event, guests, share}
//   POST {event, action: "share"|"unshare"} -> creates or removes the secret read-only link /g/<token>.
// Guests = active team members who reached the event's number of ads and have not said no (see guestList).
import { json, sameOrigin, readJson } from "../../lib/auth.js";
import { ensureSchema, EDIT_ROLES, guestList, niceToken, audit } from "../../lib/store.js";

async function getEvent(env, id) {
  return env.DB.prepare("SELECT id, name, title, date, date_iso, minimum, facebook_url, guest_token FROM events WHERE id = ? AND kind = 'event'")
    .bind(String(id || "")).first();
}

function shareUrl(request, token) {
  return token ? new URL("/g/" + token, request.url).toString() : "";
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!EDIT_ROLES.has(context.data.session.role)) return json({ error: "Only the owner and admins can see guest lists." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected yet." }, 503);
  const event = await getEvent(env, new URL(request.url).searchParams.get("event"));
  if (!event) return json({ error: "That event was not found." }, 404);
  const guests = await guestList(env, event);
  return json({
    event: { id: event.id, name: event.name, title: event.title || "", date_iso: event.date_iso || "", date: event.date || "", minimum: event.minimum || "", facebook_url: event.facebook_url || "" },
    guests, share: shareUrl(request, event.guest_token), canEdit: true, generated: new Date().toISOString(),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (!EDIT_ROLES.has(session.role)) return json({ error: "Only the owner and admins can share guest lists." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected yet." }, 503);
  const { body, error } = await readJson(request, 2048);
  if (error) return error;
  const event = await getEvent(env, body && body.event);
  if (!event) return json({ error: "That event was not found." }, 404);
  const token = body.action === "share" ? niceToken(14) : "";
  if (body.action !== "share" && body.action !== "unshare") return json({ error: "Unknown action." }, 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE events SET guest_token = ? WHERE id = ?").bind(token, event.id),
    audit(env, session.who, "guest list link", null, null, { summary: (token ? (event.guest_token ? "Guest list link renewed: " : "Guest list link made: ") : "Guest list link turned off: ") + event.name, event }),
  ]);
  return json({ ok: true, share: shareUrl(request, token) });
}
