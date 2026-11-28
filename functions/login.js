// POST /login
// Password only: owner passwords come from APP_PASSWORDS; the admin and team passwords are looked up
// in the database by their hash. Sets the session cookie and goes to the wanted page.
import {
  readConfig, configProblem, findLabelForPassword, createSessionCookieValue, sessionCookieHeader,
  safeNext, redirect, getCookie, nextCookieHeader, errorCookieHeader, delay, NEXT_COOKIE, SESSION_SECONDS,
} from "../lib/auth.js";
import { ensureSchema, passwordKey, getJsonSetting, loosePassword, tempExpired, signInState, noteFailure } from "../lib/store.js";

const FAILURE_DELAY_MS = 600;

async function findSession(env, config, password) {
  const owner = await findLabelForPassword(config, password);
  if (owner) return { session: { r: "owner", i: owner, v: 0 } };
  if (!(await ensureSchema(env))) return null;
  const key = await passwordKey(env, password, false);
  if (!key) return null;
  const person = await env.DB.prepare("SELECT id, status, version, active, pw_set_at FROM people WHERE pw_key = ?").bind(key).first();
  if (person && person.active === 1 && person.status !== "none" && !tempExpired(person)) {
    return { session: { r: "user", i: person.id, v: person.version }, temporary: person.status === "temporary" };
  }
  // Temporary last-name passwords: "Virtanen", "virtanen" and "VIRTANEN" all work (also "vaananen" for Väänänen).
  const loose = loosePassword(password);
  if (loose && loose !== password) {
    const looseKey = await passwordKey(env, loose, false);
    const temp = await env.DB.prepare("SELECT id, status, version, active, pw_set_at FROM people WHERE pw_key = ? AND status = 'temporary'").bind(looseKey).first();
    if (temp && temp.active === 1 && !tempExpired(temp)) return { session: { r: "user", i: temp.id, v: temp.version }, temporary: true };
  }
  const admin = await getJsonSetting(env, "admin");
  if (admin && admin.pwKey && admin.pwKey === key) return { session: { r: "admin", i: "pw", v: admin.version } };
  return null;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let password = "";
  const next = safeNext(decodeNext(getCookie(request, NEXT_COOKIE)));
  try {
    const form = await request.formData();
    password = String(form.get("password") || "").trim();
  } catch {
    // Not a form submission: treat as a failed attempt.
  }

  const config = readConfig(env);
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  let storage = false;
  try {
    storage = !!(config && (await ensureSchema(env)));
  } catch {
    storage = false;
  }
  // Too many wrong passwords from this address: locked for the rest of 15 minutes. Many failures from
  // everywhere together only add a pause, so nobody can lock the whole team out.
  const state = storage ? await signInState(env, ip).catch(() => ({ locked: false, busy: false })) : { locked: false, busy: false };
  if (state.busy) await delay(2000);
  if (state.locked) {
    await delay(FAILURE_DELAY_MS);
    const headers = new Headers();
    headers.append("Set-Cookie", errorCookieHeader("locked"));
    return redirect("/login", request.url, headers);
  }
  let found = null;
  if (config && password && password.length <= 200) {
    try {
      found = await findSession(env, config, password);
    } catch {
      found = null;
    }
  }

  if (!found) {
    if (storage && password) await noteFailure(env, ip).catch(() => {});
    await delay(FAILURE_DELAY_MS);
    const headers = new Headers();
    // "setup" tells the owner the Cloudflare variables are missing or unreadable (reveals no password).
    headers.append("Set-Cookie", errorCookieHeader(config ? "password" : "setup:" + configProblem(env)));
    return redirect("/login", request.url, headers);
  }

  const value = await createSessionCookieValue(config, found.session, Math.floor(Date.now() / 1000));
  const headers = new Headers();
  headers.append("Set-Cookie", sessionCookieHeader(value, SESSION_SECONDS));
  headers.append("Set-Cookie", nextCookieHeader("", 0));
  return redirect(found.temporary ? "/choose-password" : next, request.url, headers);
}

// GET /login falls through to the static sign-in page (site/login.html).
export function onRequestGet(context) {
  return context.next();
}

function decodeNext(value) {
  if (!value) return "/";
  try {
    return decodeURIComponent(value);
  } catch {
    return "/";
  }
}
