// Test helpers: start the real site (Pages Functions + a throw-away local D1 database) with wrangler,
// and a tiny HTTP client that keeps one cookie jar per "browser". No real data is ever used.
import { spawn, execSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const OWNER_PASSWORD = "owner-test-password-123";

export function freshDataDir() {
  return mkdtempSync(join(tmpdir(), "portal-test-"));
}

export function removeDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows may still hold a file for a moment; the folder is in the temp directory anyway.
  }
}

// Starts `wrangler pages dev` and resolves {url, stop} once it answers.
export async function startSite({ port, dataDir, vars = {} }) {
  const bindings = { APP_PASSWORDS: OWNER_PASSWORD, ...vars };
  const args = [join(ROOT, "node_modules", "wrangler", "bin", "wrangler.js"), "pages", "dev", "site", "--d1", "DB", "--ip", "127.0.0.1", "--port", String(port),
    "--persist-to", dataDir, "--compatibility-date", "2026-11-27", "--log-level", process.env.PORTAL_TEST_LOG || "error", "--show-interactive-dev-session=false"];
  for (const [key, value] of Object.entries(bindings)) args.push("--binding", `${key}=${value}`);
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: process.env.PORTAL_TEST_LOG ? "inherit" : "ignore" });
  const url = `http://127.0.0.1:${port}`;
  // Up = answers twice in a row, half a second apart (wrangler may restart its server once while starting).
  let ok = 0;
  for (let i = 0; i < 160 && ok < 2; i++) {
    try {
      const res = await fetch(url + "/login");
      ok = res.status === 200 ? ok + 1 : 0;
    } catch {
      ok = 0;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (ok < 2) throw new Error("The site did not start on " + url);
  // Stops the server and waits a moment so the database files are free for the next start.
  const stop = async () => {
    if (process.platform === "win32") {
      try {
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
      } catch {
        // already gone
      }
    } else {
      child.kill("SIGTERM");
    }
    await new Promise((r) => setTimeout(r, 1500));
  };
  return { url, stop };
}

// A "browser": remembers the session cookie, sends the Origin header like the pages do.
export function browser(url) {
  let cookie = "";
  async function request(method, path, { json, form, headers = {} } = {}) {
    const h = { Origin: url, ...headers };
    if (cookie) h.Cookie = cookie;
    let body;
    if (json !== undefined) {
      h["Content-Type"] = "application/json";
      body = JSON.stringify(json);
    } else if (form !== undefined) {
      h["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(url + path, { method, headers: h, body, redirect: "manual" });
    for (const line of res.headers.getSetCookie()) {
      const m = /^fs_session=([^;]*)/.exec(line);
      if (m) cookie = m[1] ? "fs_session=" + m[1] : "";
    }
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    return { status: res.status, location: res.headers.get("location") || "", data, text, headers: res.headers };
  }
  return {
    get: (path, opts) => request("GET", path, opts),
    post: (path, json) => request("POST", path, { json }),
    login: (password) => request("POST", "/login", { form: { password } }),
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
  };
}
