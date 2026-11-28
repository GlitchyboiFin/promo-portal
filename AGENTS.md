# Notes for developers and AI coding agents

Read this before changing anything. [README.md](README.md) explains what the portal does for
its users and how to host it. This file explains how the code works and the rules to keep.

## In one paragraph

A private website on **Cloudflare Pages**. Static files in `site/` are served as they are (no
build step, no bundler, no npm dependencies). Every request first goes through
`functions/_middleware.js`, which checks the session cookie and maps clean addresses (`/`,
`/history`, `/manage` …) to the HTML files in `site/promo/`. The pages are plain HTML shells.
Their scripts (`site/assets/*.js`) fetch JSON from `functions/api/*.js` and draw everything in
the browser. The data is in a **Cloudflare D1** (SQLite) database bound as `env.DB`. All
database code is in `lib/store.js`, and all cookie and session code is in `lib/auth.js`.

## Map

```
functions/_middleware.js   every request: public paths, sign-in check, role check, page routing, cache headers
functions/login.js         POST /login: password -> owner (APP_PASSWORDS) / admin / team member; brute-force lock
functions/logout.js        clears the cookie
functions/a/[token].js     GET /a/<token>: secret admin link -> admin session
functions/api/boot.js      GET /api/boot?d=...: the first data of a page as a script (see "How a page loads")
functions/api/me.js        GET: the table (owner/admins) or the member's own row (team member)
functions/api/edit.js      POST {action}: every edit by owner/admins (cells, people, events, PAST divider, order)
functions/api/history.js   GET: change log, 50 rows a page, filter by person/event
functions/api/manage.js    GET/POST (owner): temporary passwords, admin password, admin link
functions/api/password.js  POST: a team member chooses their own password
functions/api/profile.js   POST: a team member corrects their own name and social media usernames
functions/api/rsvp.js      POST: "Joining!" yes/no for an upcoming event
functions/api/rules.js     GET/POST ?page=rules: the Rules page text
functions/api/material.js  GET: upcoming events with their promo material links (light, for the Promo material page)
functions/api/guestlist.js GET/POST (owner/admins): live guest list of an event, share link on/off
functions/api/guest.js     GET (public, by token): names only, behind /g/<token>
lib/auth.js                cookies, HMAC signing, password config, redirects, json(), readJson(), sameOrigin()
lib/store.js               schema + automatic upgrades, roles, colours, sessions from the DB, loadAll/buildView, helpers
site/promo/*.html          page shells (header, menu, <div id="app">), one per page
site/assets/promo-early.js runs first in <head>: role-based menu from the last visit, hides the page until drawn
site/assets/promo-common.js window.Promo (P): el(), api(), dialog(), ask(), copy(), time(), icons, menu, settings
site/assets/promo.js       Ad history table (owner/admins), My numbers (members), person and event editors
site/assets/history.js, manage.js, rules.js, promo-material.js, promo-guestlist.js, password.js, login.js
site/assets/promo.css      all portal styles (on top of style.css)
site/_headers              security headers (CSP!) for every static file
tools/preview_server.py    local imitation of the API with demo data, for UI work
tools/make_demo_data.py    writes tools/demo_data.json (invented people and events)
tools/backup_d1.py         daily backup of every table through the Cloudflare API
```

## Roles and access (enforced on the server, never only in the browser)

- `owner`: signs in with a password from the `APP_PASSWORDS` secret. Can do everything,
  including `/manage`.
- `admin`: the admin password (hash in setting `admin.pwKey`) or the admin link (token in
  setting `admin.linkToken`). Can edit everything except Manage.
- `user` (team member): own password, stored as a hash in `people.pw_key`. Sees only their own
  row. Can answer "Joining!", change their own password, name and usernames.
- `EDIT_ROLES` / `MANAGE_ROLES` in `lib/store.js` decide who edits and who manages. Every
  API handler checks the role itself. The middleware only guarantees *someone* is signed in.
- `/api/me` filters on the server: a team member never receives other people's rows, notes,
  marks or guest-list tokens. Keep it that way when adding fields: add them inside the
  `if (editor)` part of `buildView` unless members may see them.

## Sign-in and sessions (`lib/auth.js`, `lib/store.js`, `functions/login.js`)

- **Cookie:** `fs_session = base64url(payload).signature`. The payload is
  `{r: role, i: id, v: version, e: expiry}`. The signature is HMAC-SHA256 with
  `SESSION_SECRET` (or a key derived from `APP_PASSWORDS`), and it binds the role (for owners
  also their password). The cookie is HttpOnly, Secure, SameSite=Lax, host-only, 30 days.
- **Validity:** `resolveSession` checks every request against the database.
  - Admin sessions must match `admin.version` / `admin.linkVersion`.
  - Member sessions must match `people.version`, and the person must be active with a password.
  - Raising a version signs those people out. Reset password, a new admin password and a new
    admin link all do this.
- **Stored passwords:** `HMAC-SHA256(pepper, "pw:" + password)`, where the pepper is a random
  secret in setting `pepper`, then wrapped once more with the `PASSWORD_PEPPER` Cloudflare secret
  when it is set (`passwordKey` / `wrapKey`). The admin link is stored the same way
  (`linkKey`); the token itself is never stored. When `PASSWORD_PEPPER` is first added,
  `wrapStoredKeys` wraps every stored key once, in one transaction, and leaves the marker
  setting `pw_wrap`. Never store, log or return a password except the one-time temporary
  password shown to the owner.
- **Why password-only sign-in still works:** the stored key must be the same for the same
  password (it is how the account is found), so passwords are unique. `/api/password` answers a
  taken password exactly like a weak one, and counts it as a failed sign-in for the lock-out.
- **Choosing a password** raises `people.version` (ending every other session) and sets a fresh
  cookie for the browser that chose it. Removing a person raises it too.
- **Temporary passwords:**
  - A temporary password puts the member in `status = 'temporary'`. The middleware then sends
    them to `/choose-password` until they pick their own (8+ characters, unique).
  - Temporary passwords expire after `TEMP_PASSWORD_DAYS` (14).
  - "Last name" temporary passwords are matched loosely (`loosePassword`: no case, accents or
    spaces).
- **Lock-out:** failures go to `login_fail` (`noteFailure`). 10 per address within 15 minutes
  lock that address (`signInState`); 300 in total only add a 2-second pause, so nobody can lock
  the whole team out.
- **Forms and API calls:** POST handlers check `sameOrigin(request)` (Origin/Referer) and read
  bodies with `readJson(request, maxBytes)`.

## Data model (`lib/store.js` → `SCHEMA`)

| Table | What it holds |
|---|---|
| `people` | `id` (slug), `number` (the "#" shown), `name`, social usernames `ig`, `fb`, `other` (TikTok), `handles` (optional free text), `active` (0 = removed, kept with all numbers), `removed_at`, `sort` (row order), password fields `pw_key`/`status` (none, temporary, set)/`version`/`pw_set_at`, owner/admin-only `notes` (one note per line) and `mark` ("yellow" = keep an eye on them) |
| `events` | `id`, `kind` (`event` or `year`: a year column showing totals), `name` (short, max 8 chars, column heading), `title` (full name), `date_iso`/`announced_iso` (YYYY-MM-DD) and their short forms `date`/`announced` ("05.02."), `minimum` (ads needed for access), `past` (0/1), `sort` (column order), `facebook_url`, `materials` (JSON list of `{label, url}`), `guest_token` (share link of the guest list, empty = off) |
| `counts` | one cell: `person_id`, `event_id`, `value` (text as typed: `"3"`, `"2+1"`, `"x"`; its digit sum is the number of ads), `color_override` (NULL = automatic, or `yellow`/`magenta` marked by hand) |
| `rsvp` | "Joining!" answers: `person_id`, `event_id`, `coming` 0/1 |
| `settings` | key → value (JSON or text): `pepper`, `admin`, `updated_at`, `rules`, `schema_version` |
| `audit` | change log: `at`, `who` (`owner`, `admin-link`, `admin-password`, `user:<id>`), `what`, readable `summary`, person/event ids **and names** (so history survives renames and removals), `before`/`after` JSON |
| `login_fail` | failed sign-ins for the lock-out |

**Rules worth knowing:**

- **One access rule:** `hasAccess(value, minimum)` = the cell's digit sum reaches the event's
  `minimum`. The same rule decides the green colour, who counts as joining (access and no answer
  = joining), and the guest list (access and not "no"). Hand-marked colours never change it. The
  page has the same rule in `hasAccess` in `promo.js`; keep them equal.
- **Colours** are computed, not stored (`computedColor`): green with access, red under
  `BASIC_MINIMUM`, plain otherwise; `color_override` wins over the computed colour.
- **PAST follows the dates:** `syncPast` runs first in `loadAll` and marks an event past from
  the day after its `date_iso`, in `TIME_ZONE`.
- **Year columns:** a year column named like `2027` adds up every event dated in that
  calendar year (`buildView`).
- **Default zeros:** a new event gets `0` for every active person, and a new person gets `0`
  for every upcoming event.
- **Current event names are unique** (`currentNameTaken`).
- **Every write is audited:** put an `audit(...)` statement in the same `env.DB.batch([...])`
  as the change, so both happen or neither does. Also call `touch(env)` when numbers or people
  change; it updates "Last updated".

### Changing the database

There are no manual migrations. `ensureSchema` runs on the first request of every worker:

1. If setting `schema_version` equals `SCHEMA_VERSION`, it does nothing (one cheap read).
2. Otherwise it runs every `CREATE TABLE/INDEX IF NOT EXISTS` in `SCHEMA`, adds any missing
   column listed in `ADDED_COLUMNS` with `ALTER TABLE`, and stores the new version.

To add a column:

1. Add it to `SCHEMA` (for new databases).
2. Add it to `ADDED_COLUMNS` (for existing ones).
3. Raise `SCHEMA_VERSION`.
4. Update `migrations/0001_schema.sql` so it still matches.
5. Read the column in `loadAll` / the handler's own query.

Never drop or rename columns on a live database without a plan for the data.

## How a page loads

1. **`promo-early.js`** (in `<head>`, runs first):
   - Sets `role-<role>` and layout classes from `localStorage`, so the menu and page width
     are right from the first frame.
   - Adds `html.booting`, which keeps `body` hidden (`visibility: hidden`) until the page is
     drawn, for at most 1.5 s.
2. **`/api/boot?d=<page>`** (a normal `<script>` in `<head>`):
   - The server runs the page's own GET handler and answers `window.promoBoot = {url, status, data}`.
   - `P.api(path)` uses `promoBoot` once when the path matches instead of fetching again.
   - Because the page waits for this script, the browser keeps showing the page you came from
     until the new one is ready, so changing page is one clean switch.
3. **The page script** draws everything, then calls `P.ready()`, which removes `booting`.
   Every page script must call `P.ready()` (or show `P.notice`, which also does).
4. **Speculation rules:**
   - Signed-in pages send a `Speculation-Rules` header (`/assets/speculation.json`), so
     Chromium browsers prepare a page while the pointer rests on its link.
   - `/logout`, `/login`, `/a/*`, `/g/*` and `/api/*` are excluded. Keep it so: a prepared page
     must never sign anyone out or change data.
5. **Caching:**
   - HTML and API answers are `private, no-store`.
   - `/assets/*` is `private, no-cache`: the browser keeps the file and checks it with its
     ETag, so a deploy is picked up on the next page load.

When you add a page:

1. Add its HTML shell (copy an existing one in `site/promo/`) and its route in
   `_middleware.js`.
2. Add a `d=` source in `functions/api/boot.js` and the `<script src="/api/boot?d=...">` line.
3. Add its menu item to every page's `<nav>` (with `data-roles` if it is not for everyone).

## Front-end conventions

- **No inline anything:** the Content-Security-Policy is `script-src 'self'; style-src 'self'`.
  - No inline `<script>`, no `onclick=""` attributes and no `style=""` in HTML.
  - Setting `element.style` or CSS variables from JavaScript is fine.
  - Every script is a file in `site/assets/`.
- **Building DOM:** use `P.el(tag, attrs, children)`. Attributes `text`, `class` and `on*`
  handlers are supported. Never build HTML strings from data: `text` is always escaped.
- **Server calls:** go through `P.api(path, {body})`. It handles 401 (to `/login`), forced
  password change and errors (`err.message` is readable).
- **Dialogs:** `P.dialog(title, fields, actions)` for editors, `P.ask(question)` for yes/no.
  Fields share a line when they have the same `row`.
- **Ad history table** (`promo.js`, `renderTeam`):
  - `viewColumns()` picks the columns for the view (Now / year / All); the constant
    `NOW_PAST` sets how many past events *Now* shows.
  - The left columns are sticky (`stickAt`). Filters and search hide rows with
    `visibility: collapse`, so column widths never change.
  - Inline editing lays an `<input>` exactly over the cell (`inlineEdit`, `editCell`). The cell
    must never change size while editing.
  - Every edit calls `remember(label, undoActions)`, so Ctrl+Z works.
  - `fitToScreen` sizes the table box so only the table scrolls (never the page). On a
    computer it shrinks row height (`--rowh`, 16–26 px) until the whole team fits.
  - `pinHeader` measures the header rows so the sticky header never shifts.
- **Phone layout:** `max-width: 700px` media queries plus the `.phone` class (narrow screens
  get names and at most 5 upcoming events).
- **CSS:** `promo.css` is split into sections by area, and the same element is often styled
  in more than one section. Later rules win. Before changing a look, search the file for every
  rule on that selector, or add your rule at the end.
- **Times:** shown in `P.TIME_ZONE` (keep it equal to `TIME_ZONE` in `lib/store.js`). Dates
  are shown as `DD.MM.` / `DD.MM.YYYY`.

## Cloudflare limits that shape the code

- Free plan: about **50 D1 queries per request** and **10 ms CPU** per request.
  - Read with one `env.DB.batch([...])` instead of many awaits, as `loadAll` does.
  - Never query inside a loop over people or events. Load once, then work in memory.
- One D1 statement can be at most 100 KB, and a batch is atomic (all or nothing).
- `ensureSchema` costs one read per new worker. Do not add work there.

## Security checklist for every change

- Check the role in the handler (`EDIT_ROLES.has(session.role)` etc.) and `sameOrigin` on
  every POST.
- Validate and clean every input on the server (`cleanText`, `cleanHandle`, `cleanIsoDate`,
  `cleanHttpsUrl`, `cleanFacebookUrl`, length limits). Bind values with `?`; never paste user
  text into SQL.
- **Never log, audit or return passwords or tokens**, except the one-time secret shown to the
  owner on Manage. History summaries must not contain secrets.
- **Public routes** (`isPublic` in the middleware, `/g/<token>`, `/api/guest`) must expose
  nothing beyond what they do now: the guest list shows names only.
- Do not commit `.cloudflare-*`, `.d1-database`, `.dev.vars`, `backups/` or any real data.
  `tools/demo_data.json` is generated and ignored.

## Testing and checking your work

1. **Automated tests:** `npm test` (Node.js 20+, `npm install` once). They start the real
   server code with `wrangler pages dev` on a throw-away local database and test it through HTTP
   (see README, "Tests"). Add a test for every rule or permission you change. Never point tests
   at a Cloudflare database.
2. **UI:**
   - Run `python tools/make_demo_data.py` and `python tools/preview_server.py`, then open
     `http://127.0.0.1:8788/as/owner` (or `/as/admin`, `/as/user`).
   - `tools/preview_server.py` imitates the API in memory: when you add an API field or
     action that the UI needs, add it there too.
   - Check desktop (e.g. 1920×1080 and 2560×1440) and phone (~400 px wide), and the browser
     console for errors.
3. **Real server code on your computer** (needs Node.js):
   - `npx wrangler pages dev site --d1 DB` runs `functions/` and `lib/` with a local database;
     put `APP_PASSWORDS=...` in `.dev.vars` first (see README, "Trying it locally").
   - Without Node, at least check that every file in `functions/` and `lib/` loads as an ES
     module: serve the repository with any static server that sends `.js` as JavaScript, open
     it in a browser and run `await import("/functions/api/edit.js")` (etc.) in the console.
     A typo or a missing export throws.
4. **On Cloudflare:**
   - Deploy to a **preview branch**: Pages builds every branch at
     `<branch>.<project>.pages.dev`.
   - Give the Preview environment its own D1 database binding so tests never touch real data.

Deploying is `git push` to the production branch. Cloudflare deploys in about a minute. There
is nothing to build. Run `npm test` first.

## Style of the code base

- Plain modern JavaScript (ES2020), no TypeScript, no runtime dependencies (wrangler is a
  development dependency for the tests only).
- Small functions with a comment saying *why* when it is not obvious.
- Readable user-facing text: short, friendly English sentences. History summaries read like
  "Aino Virtanen · Nebula: 3 → 5" or "Event changed: Nebula: date 07.12. → 08.12.".
- Keep files' header comments up to date: each file starts with what it does and who may
  call it.
