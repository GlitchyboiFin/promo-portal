// The Rules page text (?page=rules): the rules and who to contact.
// GET /api/rules?page=rules: everyone signed in. POST /api/rules?page=rules {text}: owner/admins replace the text
// (audited). Stored in the settings key "rules". (Promo material links live on the events: see /api/material.)
import { json, sameOrigin, readJson } from "../../lib/auth.js";
import { ensureSchema, getJsonSetting, setSetting, audit, nowIso, EDIT_ROLES } from "../../lib/store.js";

const MAX_LENGTH = 20000;
const PAGES = { rules: "Rules" };

function pageOf(request) {
  const page = new URL(request.url).searchParams.get("page") || "rules";
  return Object.prototype.hasOwnProperty.call(PAGES, page) ? page : null;
}

export async function onRequestGet(context) {
  const { env, request } = context;
  const session = context.data.session;
  const page = pageOf(request);
  if (!page) return json({ error: "Unknown page." }, 404);
  const base = { role: session.role, canEdit: EDIT_ROLES.has(session.role), page, title: PAGES[page] };
  if (!(await ensureSchema(env))) return json({ ...base, storage: false, text: "", updated_at: null });
  const rules = (await getJsonSetting(env, page)) || {};
  return json({ ...base, storage: true, text: rules.text || "", updated_at: rules.updated_at || null });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  const page = pageOf(request);
  if (!page) return json({ error: "Unknown page." }, 404);
  if (!EDIT_ROLES.has(session.role)) return json({ error: "Only the owner and admins can change this page." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected." }, 503);
  const { body, error } = await readJson(request, MAX_LENGTH * 4 + 1024);
  if (error) return error;
  if (!body || typeof body.text !== "string") return json({ error: "Send the page as text." }, 400);
  // Keep line breaks and tabs, drop other control characters.
  const text = body.text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  if (text.length > MAX_LENGTH) return json({ error: `Keep the text under ${MAX_LENGTH} characters.` }, 400);
  const before = (await getJsonSetting(env, page)) || {};
  if ((before.text || "") === text) return json({ ok: true, unchanged: true, text, updated_at: before.updated_at || null });
  const next = { text, updated_at: nowIso(), who: session.who };
  await env.DB.batch([
    setSetting(env, page, JSON.stringify(next)),
    audit(env, session.who, page, { length: (before.text || "").length }, { length: text.length }, { summary: PAGES[page] + " updated" }),
  ]);
  return json({ ok: true, text, updated_at: next.updated_at });
}
