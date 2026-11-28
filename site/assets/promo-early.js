// Runs in <head> before the page is drawn: uses the role from the last visit so the menu and the page width
// are right from the first frame, and keeps the content hidden until the page script has drawn it.
(function () {
  "use strict";
  var html = document.documentElement;
  html.classList.add("booting");
  setTimeout(function () { html.classList.remove("booting"); }, 1500);
  var role = null;
  try { role = localStorage.getItem("promoRole"); } catch (e) { role = null; }
  if (role !== "user" && role !== "admin" && role !== "owner") return;
  html.classList.add("role-" + role);
  var path = location.pathname.replace(/\/+$/, "") || "/";
  if (role === "user" || path.indexOf("/person/") === 0) html.classList.add("narrow");
  else if (path === "/") html.classList.add("wide");
})();
