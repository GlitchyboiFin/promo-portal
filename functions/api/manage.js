// /api/manage (owner only): team passwords and the admin password and link. Generated secrets are returned once and never stored in readable form.
import { json, sameOrigin, readConfig, findLabelForPassword, readJson } from "../../lib/auth.js";
import {
  ensureSchema, getJsonSetting, setSetting, passwordKey, audit, temporaryPassword, nowIso, MANAGE_ROLES, niceToken, loosePassword, linkKey,
} from "../../lib/store.js";

function forbidden(session) {
  return !MANAGE_ROLES.has(session.role);
}

export async function onRequestGet(context) {
  const { env } = context;
  if (forbidden(context.data.session)) return json({ error: "Only the owner can manage access." }, 403);
  if (!(await ensureSchema(env))) return json({ storage: false });
  const [people, settings] = await env.DB.batch([
    env.DB.prepare("SELECT id, number, name, status, active FROM people ORDER BY sort, name"),
    env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('admin', 'updated_at')"),
  ]);
  const map = Object.fromEntries((settings.results || []).map((r) => [r.key, r.value]));
  const parse = (text) => {
    try {
      return JSON.parse(text || "null");
    } catch {
      return null;
    }
  };
  const admin = parse(map.admin) || {};
  return json({
    storage: true,
    updated_at: map.updated_at || null,
    people: (people.results || []).map((p) => ({ id: p.id, number: p.number, name: p.name, status: p.status, active: p.active === 1 })),
    admin: { password: !!admin.pwKey, link: !!admin.linkKey },
  });
}

async function passwordInUse(env, key, password, exceptPerson) {
  const config = readConfig(env);
  if (config && (await findLabelForPassword(config, password))) return true;
  const other = await env.DB.prepare("SELECT id FROM people WHERE pw_key = ? AND id <> ?").bind(key, exceptPerson || "").first();
  return !!other;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (forbidden(session)) return json({ error: "Only the owner can manage access." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected yet: add the D1 binding DB in Cloudflare." }, 503);
  const { body, error } = await readJson(request, 8192);
  if (error) return error;
  const action = body && body.action;
  const who = session.who;

  if (action === "reset-password" || action === "remove-password") {
    const person = await env.DB.prepare("SELECT id, name, status, version FROM people WHERE id = ?").bind(String(body.id || "")).first();
    if (!person) return json({ error: "That person was not found." }, 404);
    if (action === "remove-password") {
      await env.DB.batch([
        env.DB.prepare("UPDATE people SET pw_key = NULL, status = 'none', version = version + 1 WHERE id = ?").bind(person.id),
        audit(env, who, "password removed", null, null, { summary: "Password removed for " + person.name, person }),
      ]);
      return json({ ok: true });
    }
    // Readable temporary password, unique among everyone. Resetting raises the version: old sessions end.
    const admin = (await getJsonSetting(env, "admin")) || {};
    for (let attempt = 0; attempt < 5; attempt++) {
      const password = temporaryPassword();
      const key = await passwordKey(env, password, true);
      if (key === admin.pwKey || (await passwordInUse(env, key, password, person.id))) continue;
      try {
        await env.DB.batch([
          env.DB.prepare("UPDATE people SET pw_key = ?, status = 'temporary', version = version + 1, pw_set_at = ? WHERE id = ?").bind(key, nowIso(), person.id),
          audit(env, who, "password reset", null, null, { summary: "Password reset for " + person.name, person }),
        ]);
      } catch {
        continue;
      }
      return json({ ok: true, password, name: person.name });
    }
    return json({ error: "Could not create a unique password. Try again." }, 500);
  }

  if (action === "admin-password") {
    const password = String(body.password || "").trim();
    if (password.length < 6 || password.length > 200) return json({ error: "Use 6 to 200 characters." }, 400);
    const key = await passwordKey(env, password, true);
    if (await passwordInUse(env, key, password, null)) return json({ error: "That password is already in use. Choose another." }, 409);
    const admin = (await getJsonSetting(env, "admin")) || {};
    const next = { ...admin, pwKey: key, version: (admin.version || 0) + 1, linkVersion: admin.linkVersion || 0 };
    await env.DB.batch([
      setSetting(env, "admin", JSON.stringify(next)),
      audit(env, who, "admin password", null, null, { summary: admin.pwKey ? "Admin password changed" : "Admin password set" }),
    ]);
    return json({ ok: true });
  }

  if (action === "admin-link") {
    const admin = (await getJsonSetting(env, "admin")) || {};
    const token = niceToken(14);
    const next = { ...admin, linkKey: await linkKey(env, token, true), linkVersion: (admin.linkVersion || 0) + 1, version: admin.version || 0 };
    delete next.linkToken;
    await env.DB.batch([setSetting(env, "admin", JSON.stringify(next)), audit(env, who, "admin link", null, null, { summary: "Admin link renewed" })]);
    return json({ ok: true, link: new URL("/a/" + token, request.url).toString() });
  }

  // Turn the admin link off: it stops working and everyone who came in through it is signed out.
  if (action === "admin-link-off") {
    const admin = (await getJsonSetting(env, "admin")) || {};
    const next = { ...admin, linkKey: "", linkVersion: (admin.linkVersion || 0) + 1 };
    delete next.linkToken;
    await env.DB.batch([setSetting(env, "admin", JSON.stringify(next)), audit(env, who, "admin link", null, null, { summary: "Admin link turned off" })]);
    return json({ ok: true });
  }

  // Everyone without a password gets a temporary one: their last name (first + last name when two share a
  // last name), matched without caring about capitals or accents. They choose their own when they sign in.
  if (action === "lastname-passwords") {
    // One query for everyone (D1 allows only ~50 queries per request, so no per-person lookups).
    const everyone = (await env.DB.prepare("SELECT id, name, status, active, pw_key FROM people").all()).results || [];
    const people = everyone.filter((p) => p.active === 1);
    const takenKeys = new Set(everyone.map((p) => p.pw_key).filter(Boolean));
    const config = readConfig(env);
    const last = (n) => String(n).trim().split(/\s+/).pop();
    const counts = new Map();
    people.forEach((p) => counts.set(loosePassword(last(p.name)), (counts.get(loosePassword(last(p.name))) || 0) + 1));
    const todo = people.filter((p) => p.status === "none");
    const admin = (await getJsonSetting(env, "admin")) || {};
    const out = [];
    const updates = [];
    const used = new Set();
    for (const p of todo) {
      const base = loosePassword(last(p.name));
      const password = counts.get(base) > 1 ? loosePassword(p.name) : base;
      if (password.length < 3 || used.has(password)) continue;
      const key = await passwordKey(env, password, true);
      if (key === admin.pwKey || takenKeys.has(key) || (config && (await findLabelForPassword(config, password)))) continue;
      takenKeys.add(key);
      used.add(password);
      updates.push(env.DB.prepare("UPDATE people SET pw_key = ?, status = 'temporary', version = version + 1, pw_set_at = ? WHERE id = ? AND status = 'none'").bind(key, nowIso(), p.id));
      out.push({ name: p.name, password });
    }
    if (!updates.length) return json({ ok: true, people: [] });
    await env.DB.batch([...updates, audit(env, who, "passwords", null, null, { summary: "Last-name passwords given to " + updates.length + " people" })]);
    return json({ ok: true, people: out.sort((a, b) => a.name.localeCompare(b.name, "fi")) });
  }

  return json({ error: "Unknown action." }, 400);
}
