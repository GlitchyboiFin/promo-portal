// /logout: clears the session cookie and returns to the sign-in page.
import { sessionCookieHeader, redirect } from "../lib/auth.js";

export function onRequest(context) {
  return redirect("/login", context.request.url, { "Set-Cookie": sessionCookieHeader("", 0) });
}
