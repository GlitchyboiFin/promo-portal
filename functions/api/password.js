// POST /api/password {password}: a team member chooses their own password (required after a temporary one).
// Sign-in is password only, so every password must be unique. A password that is taken gets the same
// answer as a weak one ("please pick another"), counts as a failed sign-in for the address, and the
// address is locked after too many (see signInState), so this page cannot be used to test passwords.
// Choosing a password ends every other session of that person; this browser gets a fresh one.
import { json, sameOrigin, readConfig, findLabelForPassword, createSessionCookieValue, sessionCookieHeader, SESSION_SECONDS, delay, readJson } from "../../lib/auth.js";
import { ensureSchema, passwordKey, getJsonSetting, audit, loosePassword, nowIso, signInState, noteFailure } from "../../lib/store.js";

const PICK_ANOTHER = "Please pick another password: something only you would think of. Three or four unrelated words work well.";
const COMMON = new Set([
  "password", "salasana", "qwertyui", "qwertyuiop", "asdfghjk", "12345678", "123456789", "1234567890", "87654321",
  "iloveyou", "sunshine", "princess", "football", "whatever", "trustno1", "letmein1", "password1", "salasana1",
]);

// Too easy to guess for this person: common, one repeated character, digits only (shorter than 12), or
// built from their own name.
function weak(password, name) {
  const loose = loosePassword(password);
  if (COMMON.has(loose) || /^(.)\1+$/.test(loose) || (/^\d+$/.test(loose) && loose.length < 12)) return true;
  return loosePassword(name).length >= 3 && String(name).split(/\s+/).some((part) => {
    const p = loosePassword(part);
    return p.length >= 3 && loose.replace(/\d+/g, "") === p;
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (session.role !== "user") return json({ error: "Only team members choose their password here." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected." }, 503);
  const { body, error } = await readJson(request, 4096);
  if (error) return error;
  const password = String((body && body.password) || "").trim();
  if (password.length < 8) return json({ error: "Use at least 8 characters." }, 400);
  if (password.length > 200) return json({ error: "That password is too long." }, 400);

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if ((await signInState(env, ip)).locked) return json({ error: "Too many tries. Wait 15 minutes and try again." }, 429);

  const person = await env.DB.prepare("SELECT id, name, pw_key, status, version FROM people WHERE id = ?").bind(session.id).first();
  if (!person) return json({ error: "Please sign in again." }, 401);
  const key = await passwordKey(env, password, true);
  const looseKey = person.status === "temporary" ? await passwordKey(env, loosePassword(password), true) : null;
  if (key === person.pw_key || (looseKey && looseKey === person.pw_key)) {
    return json({ error: person.status === "temporary" ? "Choose a new password, not the temporary one." : "That is already your password." }, 400);
  }
  if (weak(password, person.name)) return json({ error: PICK_ANOTHER }, 400);
  const config = readConfig(env);
  const taken =
    (config && (await findLabelForPassword(config, password))) ||
    (await env.DB.prepare("SELECT id FROM people WHERE pw_key = ? AND id <> ?").bind(key, person.id).first()) ||
    ((await getJsonSetting(env, "admin")) || {}).pwKey === key;
  if (taken) {
    await noteFailure(env, ip).catch(() => {});
    await delay(600);
    return json({ error: PICK_ANOTHER }, 400);
  }

  const version = person.version + 1;
  try {
    const [update] = await env.DB.batch([
      env.DB.prepare("UPDATE people SET pw_key = ?, status = 'set', pw_set_at = ?, version = ? WHERE id = ? AND version = ?")
        .bind(key, nowIso(), version, person.id, person.version),
      audit(env, session.who, "password chosen", null, null, { summary: "Password chosen by " + person.name, person }),
    ]);
    if (!update.meta || update.meta.changes !== 1) return json({ error: "Please sign in again." }, 401);
  } catch {
    await noteFailure(env, ip).catch(() => {});
    return json({ error: PICK_ANOTHER }, 400); // Unique index: someone took it meanwhile.
  }
  const cookie = await createSessionCookieValue(config, { r: "user", i: person.id, v: version }, Math.floor(Date.now() / 1000));
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader(cookie, SESSION_SECONDS) });
}
