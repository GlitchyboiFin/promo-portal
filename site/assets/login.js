// Shows the sign-in error once. The server sets a short-lived fs_login_error cookie
// ("password" or "setup") so the address bar stays a clean /login.
// External file (not inline) so the Content-Security-Policy can stay script-src 'self'.
(function () {
  var match = document.cookie.match(/(?:^|;\s*)fs_login_error=([^;]*)/);
  if (!match) return;
  var kind = decodeURIComponent(match[1]);
  var setup = kind.indexOf("setup") === 0;
  var message = document.getElementById(setup ? "login-setup" : "login-error");
  if (message) {
    if (setup) message.textContent += " (" + kind.slice(6) + ")";
    if (kind === "locked") message.textContent = "Too many wrong passwords. Wait 15 minutes and try again.";
    message.hidden = false;
  }
  document.cookie = "fs_login_error=; Max-Age=0; Path=/; Secure; SameSite=Lax";
})();
