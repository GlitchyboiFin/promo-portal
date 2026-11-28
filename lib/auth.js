// Shared sign-in helpers for the Pages Functions (imported by functions/**/*.js).
// Kept outside functions/ so Cloudflare does not turn this file into a route.
//
// Session cookie:  fs_session = <payload>.<signature>
//   payload   = base64url(JSON {r: role, i: id, v: version, e: expiry unix seconds})
//   signature = base64url(HMAC-SHA256(signing secret, payload + "\n" + binding))
// Roles: "owner" (an APP_PASSWORDS entry; the binding includes that password, so changing or
// removing it signs that owner out), "admin" and "user" (the binding is the role; the version
// is checked against the database, so a password reset signs that person out).

export const COOKIE_NAME = "fs_session";
export const NEXT_COOKIE = "fs_next";
export const ERROR_COOKIE = "fs_login_error";
export const SESSION_SECONDS = 30 * 24 * 60 * 60; // 30 days
const ROLES = new Set(["owner", "admin", "user"]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Why the configuration could not be read (no values, only a short code), for the sign-in page.
// Only APP_PASSWORDS is required; SESSION_SECRET is optional (see signingSecret).
export function configProblem(env) {
  const raw = env && env.APP_PASSWORDS;
  if (raw === undefined) return "no-passwords";
  if (parsePasswords(raw).size === 0) return "passwords-unreadable-" + typeof raw;
  return null;
}

// Key for signing session cookies: SESSION_SECRET when set, otherwise derived from the
// (secret) APP_PASSWORDS value, so changing any owner password also signs everyone out.
function signingSecret(env) {
  const secret = env && env.SESSION_SECRET;
  if (typeof secret === "string" && secret.trim().length >= 16) return secret.trim();
  const raw = env.APP_PASSWORDS;
  return "derived-from-app-passwords:" + (typeof raw === "string" ? raw : JSON.stringify(raw));
}

// APP_PASSWORDS may be JSON text {"label":"password"}, a JSON-type variable (already an object),
// or a single plain password. Curly quotes from "smart" editors are straightened.
function parsePasswords(raw) {
  const passwords = new Map();
  let parsed = raw;
  if (typeof raw === "string") {
    const text = raw.replace(/[“”„″]/g, '"').trim();
    if (text === "") return passwords;
    if (text.startsWith("{")) {
      try {
        parsed = JSON.parse(text);
      } catch {
        return passwords;
      }
    } else {
      passwords.set("default", text);
      return passwords;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return passwords;
  for (const [label, password] of Object.entries(parsed)) {
    if (typeof password === "string" && password.trim().length > 0 && label.length > 0) {
      passwords.set(label, password);
    }
  }
  return passwords;
}

// Returns { secret, passwords } or null when configuration is missing/invalid (fail closed).
export function readConfig(env) {
  if (configProblem(env)) return null;
  return { secret: signingSecret(env), passwords: parsePasswords(env.APP_PASSWORDS) };
}

export function base64urlEncode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64urlDecode(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("bad base64url");
  let b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

async function hmac(key, message) {
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

// HMAC-SHA256 as lowercase hex (database password keys and the publishing key hash).
export async function hexHmac(secret, message) {
  const bytes = await hmac(await hmacKey(secret), message);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return hex;
}

// Random URL-safe token with the given number of random bytes (32 bytes -> 43 characters).
export function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return base64urlEncode(buffer);
}

// Constant-time comparison of two equal-length byte arrays.
function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Constant-time comparison of two strings (their length is not treated as secret).
export function stringsEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return bytesEqual(encoder.encode(a), encoder.encode(b));
}

// Checks a submitted password against every owner password in APP_PASSWORDS.
// Both sides are HMAC'd first so every comparison is over fixed-length digests,
// and the loop never exits early. Returns the matching label or null.
export async function findLabelForPassword(config, password) {
  const key = await hmacKey(config.secret);
  const submitted = await hmac(key, "pw:" + String(password).trim()); // Ignore stray spaces from copy-paste.
  let match = null;
  for (const [label, expected] of config.passwords) {
    const expectedDigest = await hmac(key, "pw:" + expected.trim());
    if (bytesEqual(submitted, expectedDigest) && match === null) match = label;
  }
  return match;
}

function binding(config, body) {
  return body.r === "owner" ? "owner:" + config.passwords.get(body.i) : body.r;
}

// session: { r: "owner"|"admin"|"user", i: id, v: version }
export async function createSessionCookieValue(config, session, nowSeconds) {
  const body = { r: session.r, i: String(session.i), v: Number(session.v) || 0, e: Math.floor(nowSeconds) + SESSION_SECONDS };
  const payload = base64urlEncode(encoder.encode(JSON.stringify(body)));
  const sig = await hmac(await hmacKey(config.secret), payload + "\n" + binding(config, body));
  return payload + "." + base64urlEncode(sig);
}

// Returns the signed session body {r, i, v, e} or null. Admin/user versions are checked by the caller.
export async function verifySessionCookieValue(config, value, nowSeconds) {
  if (typeof value !== "string" || value.length > 4096) return null;
  const dot = value.indexOf(".");
  if (dot <= 0 || dot !== value.lastIndexOf(".")) return null;
  let body, sig;
  try {
    body = JSON.parse(decoder.decode(base64urlDecode(value.slice(0, dot))));
    sig = base64urlDecode(value.slice(dot + 1));
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || !ROLES.has(body.r)) return null;
  if (typeof body.i !== "string" || body.i.length === 0 || body.i.length > 100) return null;
  if (!Number.isInteger(body.v) || !Number.isInteger(body.e) || body.e <= nowSeconds) return null;
  if (body.r === "owner" && !config.passwords.has(body.i)) return null; // Owner label removed.
  const expected = await hmac(await hmacKey(config.secret), value.slice(0, dot) + "\n" + binding(config, body));
  return bytesEqual(sig, expected) ? body : null;
}

export function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function sessionCookieHeader(value, maxAgeSeconds) {
  return (
    COOKIE_NAME + "=" + value +
    "; Max-Age=" + maxAgeSeconds +
    "; Path=/; HttpOnly; Secure; SameSite=Lax"
    // No Domain attribute on purpose: the cookie is host-only (sent only to the portal's own address).
  );
}

// Only allow same-site relative paths: must start with "/" but not "//" or "/\".
export function safeNext(next) {
  if (typeof next !== "string" || next.length === 0 || next.length > 2048) return "/";
  if (next.charAt(0) !== "/") return "/";
  if (next.charAt(1) === "/" || next.charAt(1) === "\\") return "/";
  if (/[\u0000-\u001f\u007f]/.test(next)) return "/";
  // Never bounce back to sign-in, sign-out, the API or an admin link after signing in.
  if (/^\/(login|logout)(\.html)?([/?#]|$)/.test(next) || /^\/(api|a)(\/|$)/.test(next)) return "/";
  return next;
}

export function redirect(location, requestUrl, extraHeaders) {
  // A Headers object is used as is so several Set-Cookie lines survive.
  const headers = extraHeaders instanceof Headers ? extraHeaders : new Headers(extraHeaders || {});
  headers.set("Location", new URL(location, requestUrl).toString());
  headers.set("Cache-Control", "no-store");
  return new Response(null, { status: 303, headers });
}

export function json(body, status = 200, extraHeaders) {
  const headers = extraHeaders instanceof Headers ? extraHeaders : new Headers(extraHeaders || {});
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers });
}

// State-changing browser requests must come from this site (blocks cross-site posts).
export function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return origin !== null && origin === new URL(request.url).origin;
}

// Where to go after signing in (10 minutes). Kept out of the URL so the address bar shows /login.
export function nextCookieHeader(next, maxAgeSeconds = 600) {
  return NEXT_COOKIE + "=" + encodeURIComponent(next) + "; Max-Age=" + maxAgeSeconds + "; Path=/; HttpOnly; Secure; SameSite=Lax";
}

// One-shot sign-in error flag ("password" or "setup:<code>"), read and cleared by /assets/login.js.
export function errorCookieHeader(kind = "password") {
  return ERROR_COOKIE + "=" + encodeURIComponent(kind) + "; Max-Age=30; Path=/; Secure; SameSite=Lax";
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Reads a JSON body of at most maxBytes. Returns {body} or {error: Response}.
export async function readJson(request, maxBytes = 1024 * 1024) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > maxBytes) return { error: json({ error: "Request too large." }, 413) };
  const text = await request.text();
  if (text.length > maxBytes) return { error: json({ error: "Request too large." }, 413) };
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { error: json({ error: "The body is not valid JSON." }, 400) };
  }
}
