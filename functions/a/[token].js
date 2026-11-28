// GET /a/<token>: the secret admin link. Signs the visitor in as an admin without a
// password and goes to the team view. "New admin link" on the Manage page replaces the token and
// raises linkVersion, which signs out everyone who came in through the old link.
import { readConfig, createSessionCookieValue, sessionCookieHeader, redirect, stringsEqual, delay, SESSION_SECONDS } from "../../lib/auth.js";
import { ensureSchema, getJsonSetting, linkKey } from "../../lib/store.js";

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const token = String(params.token || "");
  const config = readConfig(env);
  let admin = null;
  try {
    if (config && (await ensureSchema(env))) admin = await getJsonSetting(env, "admin");
  } catch {
    admin = null;
  }
  const key = admin && admin.linkKey && token.length >= 12 && token.length <= 64 ? await linkKey(env, token, false) : null;
  if (!key || !stringsEqual(key, admin.linkKey)) {
    await delay(600);
    return redirect("/login", request.url);
  }
  const value = await createSessionCookieValue(config, { r: "admin", i: "link", v: admin.linkVersion }, Math.floor(Date.now() / 1000));
  return redirect("/", request.url, { "Set-Cookie": sessionCookieHeader(value, SESSION_SECONDS), "Referrer-Policy": "no-referrer" });
}
