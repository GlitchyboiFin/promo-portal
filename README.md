# Promo portal

A small private website for running a team of people who promote events on social media.
For every upcoming event it shows how many ads (posts, stories) each person has made, who has
reached the number needed for free entry, and who is coming. Team members sign in to see their
own numbers. The owner and admins see and edit the whole team in one table.

- No build step, no frameworks: plain HTML, CSS and JavaScript.
- Hosted for free on **Cloudflare Pages**. The server code runs as **Pages Functions**, and the
  data is kept in a **Cloudflare D1** database (SQLite).
- Password-only sign-in, three roles (owner, admin, team member). Every change is logged.

If you use an AI coding agent on this repository, point it to [AGENTS.md](AGENTS.md). It
describes the code in detail.

---

## What it does

### Roles

| Who | How they sign in | What they can do |
|---|---|---|
| **Owner** | a password stored as a Cloudflare secret (`APP_PASSWORDS`) | Everything, plus **Manage**: team passwords, the admin password and the admin link |
| **Admin** | the admin password, or a secret admin link `https://<your-site>/a/<token>` | See and edit the whole team, the history, guest lists, rules and promo material |
| **Team member** | their own password | See only their own numbers, tick "Joining!" for events, correct their own name and social media usernames |

### Pages

- **Ad history** (owner/admins, the start page): one row per person, one column per event.
  - **Upcoming events come first.** A **PAST** bar separates them from past events, and year
    columns show each person's total for a year.
  - **View picker:** *Now* shows the upcoming events and the 12 latest past events. *Year*
    shows one year (click its left side for the next year, its right side for the previous one).
    *All* shows everything.
  - **Editing:** click any number, name, event name or date to change it right there. Ctrl+Z
    undoes the last change.
  - **Full editors:** right-click a name or an event to open its full editor.
  - **Reordering:** press and hold a name to drag that person to another row.
  - **Colours:** each number is coloured by how close the person is to the event's access
    number. Editors can also mark a number yellow by hand.
  - **Joining:** a green dot means the person is coming; an orange dot means they are coming
    but have not reached the event's number yet.
  - **Yellow names:** a yellow name means "keep an eye on them". Notes about a person are only
    visible to the owner and admins.
  - **Other tools:**
    - Ctrl+F searches people.
    - Shift+click names to copy their upcoming events and ad counts.
    - Double-click an event name to open its guest list, or its date to open the event's
      Facebook page.
  - **Removed people:** they keep all their numbers and can be viewed (and restored) under
    **Removed**.
  - **Phone view:** a phone shows a compact version with up to 5 upcoming events.
- **My numbers** (team members): their upcoming events with progress, a "Joining!" box per
  event, and their past events from the last 12 months.
- **Guest list** (per event): everyone who is joining and has reached the event's number,
  updated live. It can be printed, downloaded as a Word file or copied as names. It can also be
  shared with a secret read-only link (names only) that the owner and admins can renew or turn off.
- **Promo material**: links (pictures, videos, texts) under each upcoming event.
- **Rules**: a text page everyone sees; owner/admins edit it with a live preview.
- **History** (owner/admins): every change, grouped by day, with who made it. It can be
  filtered by person or event.
- **Manage** (owner only):
  - Create or reset a team member's temporary password, or give everyone without a password
    their last name as a temporary password.
  - Set the admin password, and create or turn off the admin link.

### Passwords and safety

- **Team members:** the owner gives each person a temporary password. On first sign-in they
  must choose their own (8+ characters). A temporary password expires after 14 days.
- **Storage:** passwords and the admin link are stored only as keyed hashes, made with a
  random secret in the database and a second secret (`PASSWORD_PEPPER`) kept in Cloudflare.
  Nobody can read them back, and a copy of the database alone is useless for guessing them.
- **Sign-in protection:** 10 wrong passwords from one address lock that address for 15
  minutes. Many wrong passwords from everywhere only slow sign-in down; they never lock the
  whole team out.
- **Unique passwords without usernames:** sign-in is password only, so every password must be
  unique. A password someone else already has gets the same "please pick another" answer as a
  weak one, and counts as a wrong password for the lock-out.
- **Sessions:** signed, HTTP-only cookies valid for 30 days. Choosing or resetting a password,
  removing someone from the team, changing the admin password or renewing the admin link signs
  the affected people out everywhere else.
- **Headers:** strict security headers (`site/_headers`): no inline scripts, no framing,
  no outside resources.
- **Search engines:** the whole site is `noindex`, and `robots.txt` disallows everything.

---

## Setting it up (about 20 minutes)

You need a free [Cloudflare account](https://dash.cloudflare.com/sign-up) and a GitHub (or
GitLab) account. A custom domain is optional: the site also works on its free
`<project>.pages.dev` address.

### 1. Get the code

Fork this repository, or copy it into a new repository of your own. Keep it private if you
like; Cloudflare can deploy private repositories.

### 2. Create the database

1. In Cloudflare (dash.cloudflare.com): **Storage & databases** → **D1 SQL database** → **Create database**.
2. Name it, for example, `promo-portal`, and pick a location close to your users.

You do not need to create any tables: the site creates them on its first request (see
`migrations/0001_schema.sql` if you want to see or run the schema yourself).

### 3. Create the Pages project

1. In Cloudflare (dash.cloudflare.com): **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Pick your repository and the branch to publish (usually `main`).
3. Build settings:
   - **Framework preset:** None
   - **Build command:** *(leave empty)*
   - **Build output directory:** `site`
   - **Root directory:** *(leave empty: the repository root, so `functions/` and `lib/` are found)*
4. Click **Save and Deploy**. The first deploy works but cannot sign anyone in yet.

### 4. Connect the database

Pages project → **Settings** → **Bindings** → **Add** → **D1 database**:

- **Variable name:** `DB` (exactly this)
- **D1 database:** the one you created in step 2

Add it for **Production**. If you also use preview deployments (every other branch gets its own
address), give **Preview** its own, separate database so tests never touch real data.

### 5. Set the owner password

Pages project → **Settings** → **Variables and secrets** → **Add**, type **Secret**:

| Name | Value |
|---|---|
| `APP_PASSWORDS` | the owner password, e.g. `correct-horse-battery-staple-42`. For several owners use JSON: `{"anna": "first-long-password", "ben": "second-long-password"}` |
| `PASSWORD_PEPPER` | *(strongly recommended)* 48+ random characters. Every stored password is hashed with it once more, so a copy of the database alone is useless. **Set it once and never change or remove it**: every team and admin password depends on it. Keep a copy in your password manager. |
| `SESSION_SECRET` | *(optional)* 32+ random characters. It signs the session cookies. Without it a key is derived from `APP_PASSWORDS`, so changing the owner password signs everyone out. |

Make random values with, for example,
`python -c "import secrets; print(secrets.token_urlsafe(48))"`.

Use long, unique passwords: the owner can do everything. Add the same variables to **Preview**
if you use preview deployments (with their own values and their own database).

### 6. Deploy again

Settings only take effect on the next deployment. Push any commit, or go to **Deployments** →
the latest deployment → **⋯** → **Retry deployment**.

### 7. Add your domain (optional)

Pages project → **Custom domains** → **Set up a custom domain**, e.g. `promo.example.com`.
If the domain's DNS is on Cloudflare, the record is created for you. Otherwise add the CNAME
record Cloudflare shows you at your DNS provider. HTTPS is set up automatically.

### 8. First sign-in

1. Open `https://<your-site>/login` and sign in with the owner password.
2. **Add event**: give each event:
   - a short name (max 8 characters; it is the column heading)
   - the full name team members see
   - the event day
   - the number of ads needed for access
   - optionally its Facebook event link
3. **Add person**: add each team member, with their Instagram, Facebook and TikTok usernames.
4. **Manage** → give team members their temporary passwords and send each person their own.
   The "Copy" buttons prepare a message with the sign-in address.
5. **Manage** → create an admin link or set an admin password for your helpers.
6. Write the **Rules** page and add **Promo material** links.

### 9. Make it yours

- **Name:** the site is called "Promo portal". Change the brand in the `<header>` of every
  file in `site/promo/` and `site/login.html`, the page `<title>`s, and `P.SITE_NAME` in
  `site/assets/promo-common.js` (used in copied sign-in messages).
- **Time zone:** `TIME_ZONE` in `lib/store.js` and `P.TIME_ZONE` in
  `site/assets/promo-common.js` (keep them the same). It decides the day an event turns into a
  past event and how times are shown.
- **Colours and layout:** `site/assets/promo.css` (later rules win over earlier ones).
- **Who may edit / manage:** `EDIT_ROLES` and `MANAGE_ROLES` in `lib/store.js`.

### Updating

Every push to the connected branch deploys automatically, usually within a minute. The
database is upgraded automatically on the next request (see "Changing the database" in
AGENTS.md).

### Backups (optional)

`tools/backup_d1.py` saves every table to `backups/` as gzipped JSON and keeps about a month
of copies (this week, last week and one per week for the three weeks before). Run it once a
day with Windows Task Scheduler or cron. It needs Python 3 and three one-line files in the
repository root:

- `.cloudflare-token`: an API token with the **D1: Read** permission
- `.cloudflare-account`: your account id
- `.d1-database`: the database id

All three files are git-ignored. Never commit them.

---

## Trying it locally

You can click through every page on your own computer with made-up data. You need Python 3,
no Cloudflare:

```
python tools/make_demo_data.py      # writes tools/demo_data.json (40 invented people, 25 events)
python tools/preview_server.py      # open http://127.0.0.1:8788/
```

Switch roles with `/as/owner`, `/as/admin` and `/as/user`. The preview only imitates the
server, so edits live in memory and are gone when it stops.

To run the real server code (`functions/`, `lib/`) on your computer, you need Node.js:

1. Create a file `.dev.vars` in the repository root (it is git-ignored) with one line:
   `APP_PASSWORDS=your-local-test-password`
2. Run `npx wrangler pages dev site --d1 DB`. This starts the site at `http://localhost:8788`
   with an empty local database (kept in `.wrangler/`), separate from the one on Cloudflare.
3. Sign in at `http://localhost:8788/login` with the password from `.dev.vars`.

---

## Tests

`npm test` (Node.js 20 or newer; run `npm install` once) runs:

- `tests/rules.test.js`: the pure rules (ads in a cell, access, colours, password matching).
- `tests/portal.test.js`: the real server code on a throw-away local database, through HTTP like a
  browser: sign-in and lock-out, temporary passwords, choosing a password (old sessions end, a
  taken password looks like a weak one), what members may see and do, access and guest lists,
  removing people, the admin link, and adding `PASSWORD_PEPPER` to an existing database.

The tests never touch a Cloudflare database. Run them before every deploy.

## Files

```
site/                      Everything that is published (the Pages "build output directory")
  login.html               Sign-in page                          -> /login
  promo/index.html         Ad history / My numbers               -> /, /person/<id>
  promo/history.html       Change log (owner, admins)            -> /history
  promo/manage.html        Passwords and admin access (owner)    -> /manage
  promo/rules.html         Rules page                            -> /rules
  promo/material.html      Promo material                        -> /material
  promo/guestlist.html     Guest list of one event               -> /guestlist/<event id>, /g/<token>
  promo/choose-password.html  First sign-in of a team member     -> /choose-password
  promo/404.html           Not-found page
  _headers                 Security headers for every response
  assets/                  Styles, scripts, icon (scripts are plain files, no bundler)
functions/                 Cloudflare Pages Functions (server code)
  _middleware.js           Sign-in check and page routing for every request
  login.js, logout.js      Sign-in and sign-out
  a/[token].js             The secret admin link
  api/*.js                 JSON API used by the pages
lib/                       Shared server code: auth.js (sessions, cookies), store.js (database)
migrations/0001_schema.sql The database schema, for reference
tools/                     Local preview, demo data, backups
tests/                     Automated tests (npm test)
AGENTS.md                  Detailed notes for developers and AI coding agents
```

## Limits to know

- **Cloudflare's free plan** is plenty for a team of a few dozen people:
  - 100,000 requests a day
  - 5 million database rows read and 100,000 rows written a day
  - 5 GB of storage
- **D1 limits per request:** about 50 database queries and 100 KB per statement. The code
  batches its queries so it stays well under them.
- **Team size:** the table is built for one team of up to ~100 people and a few hundred events.

## When something does not work

| What you see | What to do |
|---|---|
| The sign-in page says "Sign-in is not set up" | `APP_PASSWORDS` is missing or empty. Add it (step 5) and deploy again (step 6). |
| The owner password does not work | Check the secret's value (no extra quotes or spaces), then deploy again. For JSON, every password must be in double quotes. |
| Pages say "Storage not connected yet" | The D1 binding is missing or not named `DB` (step 4). Deploy again after adding it. |
| "Too many wrong passwords. Wait 15 minutes" | The lock-out is on. Wait 15 minutes and try again. |
| A team member forgot their password | Owner: **Manage** → **Reset password** next to their name, and send them the new temporary password. |
| The admin link leaked | Owner: **Manage** → **New admin link** (or **Turn the admin link off**). Everyone who used the old link is signed out. |
| You forgot the owner password | Set a new `APP_PASSWORDS` value in Cloudflare and deploy again. |
| A change is not visible after a push | Check **Deployments** in the Pages project; a failed deployment keeps the previous version live. |
