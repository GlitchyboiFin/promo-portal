// Global middleware: every request to the portal passes through here.
//
//   Public (no sign-in): /login, /logout, /assets/*, /favicon*, /robots.txt, the admin link /a/<token>,
//   a shared guest list /g/<token> and its data /api/guest.
//   Everything else needs a signed-in owner, admin or team member (context.data.session).
//   Pages are served from site/promo/ under clean addresses:
//     "/" and "/person/<id>"  -> promo/index.html   (everyone; team members see only themselves)
//     "/rules", "/material"   -> promo/rules.html, promo/material.html
//     "/history"              -> promo/history.html (owner, admins)
//     "/guestlist/<event id>" -> promo/guestlist.html (owner, admins)
//     "/manage"               -> promo/manage.html  (owner)
//     "/choose-password"      -> promo/choose-password.html (team members)
import { redirect, safeNext, nextCookieHeader, json } from "../lib/auth.js";
import { resolveSession, EDIT_ROLES, MANAGE_ROLES } from "../lib/store.js";

// Decoded, lower-cased path with repeated slashes collapsed, used only for the allow/deny checks
// so "/%61pi/", "//api/" or "/API/" cannot slip past. Null for undecodable or upward-walking paths.
function normalizePath(pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const BACKSLASH = String.fromCharCode(92);
  p = p.split(BACKSLASH).join("/").replace(/\/{2,}/g, "/").toLowerCase();
  if (p.includes("/../") || p.endsWith("/..") || /[\u0000-\u001f]/.test(p)) return null;
  return p;
}

// Paths that work without signing in.
function isPublic(path) {
  return (
    path === "/login" ||
    path === "/login.html" ||
    path === "/logout" ||
    path.startsWith("/assets/") ||
    path.startsWith("/favicon") ||
    /^\/a\/[^/]+$/.test(path) ||
    path === "/api/guest"
  );
}

// Serves site/promo/404.html with a 404 status (asking the asset server for a missing path
// under /promo/ returns the nearest 404.html).
async function notFound(env, request) {
  const url = new URL(request.url);
  url.pathname = "/promo/__not_found__";
  url.search = "";
  const asset = await env.ASSETS.fetch(new Request(url.toString(), { method: "GET" }));
  const headers = new Headers(asset.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(asset.body, { status: 404, headers });
}

function withPortalHeaders(response) {
  const copy = new Response(response.body, response);
  copy.headers.set("X-Robots-Tag", "noindex, nofollow");
  copy.headers.set("Cache-Control", "private, no-store");
  return copy;
}

// Serves a portal page from site/promo/ under the visitor's own address.
async function serve(env, request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  url.search = "";
  return env.ASSETS.fetch(new Request(url.toString(), { method: "GET", headers: request.headers }));
}

async function handle(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const check = normalizePath(url.pathname);
  if (check === null) return notFound(env, request);

  if (check === "/robots.txt") {
    return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  // A shared guest list (read-only, no sign-in): the page reads /api/guest?token=...
  if (/^\/g\/[a-z0-9]{6,40}\/?$/.test(check)) return serve(env, request, "/promo/guestlist");
  if (isPublic(check)) return context.next();

  const isApi = check === "/api" || check.startsWith("/api/");
  let session = null;
  try {
    session = await resolveSession(env, request);
  } catch {
    session = null; // Database error: treat as signed out rather than failing open.
  }
  if (!session) {
    if (isApi) return json({ error: "Please sign in again." }, 401);
    // The wanted page goes in a short-lived cookie so the address bar shows a clean /login.
    return redirect("/login", request.url, { "Set-Cookie": nextCookieHeader(safeNext(url.pathname)) });
  }
  context.data.session = session;

  // A team member signing in with a temporary password must choose their own first.
  if (session.role === "user" && session.status === "temporary" && check !== "/choose-password" && check !== "/api/password") {
    if (isApi) return json({ error: "Choose your own password first.", mustChangePassword: true }, 403);
    return redirect("/choose-password", request.url);
  }

  if (isApi) return context.next();

  if (check === "/" || /^\/person\/[^/]+\/?$/.test(check)) return serve(env, request, "/promo/");
  if (check === "/rules") return serve(env, request, "/promo/rules");
  if (check === "/material") return serve(env, request, "/promo/material");
  if (check === "/manage" && MANAGE_ROLES.has(session.role)) return serve(env, request, "/promo/manage");
  if (/^\/guestlist\/[^/]+\/?$/.test(check) && EDIT_ROLES.has(session.role)) return serve(env, request, "/promo/guestlist");
  if (check === "/history" && EDIT_ROLES.has(session.role)) return serve(env, request, "/promo/history");
  if (check === "/choose-password" && session.role === "user") return serve(env, request, "/promo/choose-password");
  return notFound(env, request);
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const response = withPortalHeaders(await handle(context));
  // Styles, scripts and icons: the browser keeps its copy and only asks "changed?" (a quick 304),
  // instead of downloading everything again on every page change.
  if (url.pathname.startsWith("/assets/") && (response.status === 200 || response.status === 304)) response.headers.set("Cache-Control", "private, no-cache");
  // Signed-in pages: the browser prepares the page a link points to while the pointer rests on it
  // (rules in /assets/speculation.json), so changing page shows the finished page at once.
  if (context.data.session && response.status === 200 && (response.headers.get("Content-Type") || "").includes("text/html")) {
    response.headers.set("Speculation-Rules", '"/assets/speculation.json"');
  }
  return response;
}
