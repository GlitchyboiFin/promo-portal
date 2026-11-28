// GET /api/boot?d=me|history|manage|material|rules: the page's data as a small script
// (window.promoBoot = {...}). Pages load it in <head>, so their data is already there when the page
// script runs (the browser keeps showing the page you came from until then).
// It answers exactly what the matching /api/... GET would (same sign-in and role checks).
import { onRequestGet as me } from "./me.js";
import { onRequestGet as history } from "./history.js";
import { onRequestGet as manage } from "./manage.js";
import { onRequestGet as material } from "./material.js";
import { onRequestGet as rules } from "./rules.js";

const SOURCES = {
  me: ["/api/me", me],
  history: ["/api/history", history],
  manage: ["/api/manage", manage],
  material: ["/api/material", material],
  rules: ["/api/rules?page=rules", rules],
};

export async function onRequestGet(context) {
  const which = new URL(context.request.url).searchParams.get("d") || "";
  const source = SOURCES[which];
  let payload = null;
  if (source) {
    const [path, handler] = source;
    try {
      const inner = new Request(new URL(path, context.request.url).toString(), { method: "GET", headers: context.request.headers });
      const res = await handler({ ...context, request: inner });
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      payload = { url: path, status: res.status, data };
    } catch {
      payload = null; // The page asks again the normal way.
    }
  }
  const body = "window.promoBoot = " + JSON.stringify(payload).replace(/</g, "\u003c").replace(/\u2028/g, "\u2028").replace(/\u2029/g, "\u2029") + ";\n";
  return new Response(body, {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
