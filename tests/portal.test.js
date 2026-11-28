// End-to-end tests of the portal's server code (Pages Functions + local D1) through HTTP, like a browser.
// Run: npm test   (starts wrangler on ports 8791/8792 with a throw-away database; takes about a minute)
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startSite, browser, freshDataDir, removeDir, OWNER_PASSWORD } from "./helpers.js";

const PEPPER = "test-pepper-0123456789abcdefghijklmnopqrstuvwxyz";
let site;
let dataDir;
const state = {};

function errorFlag(res) {
  return res.headers.getSetCookie().map((c) => /^fs_login_error=([^;]*)/.exec(c)).filter(Boolean).map((m) => decodeURIComponent(m[1]))[0] || "";
}

before(async () => {
  dataDir = freshDataDir();
  site = await startSite({ port: 8791, dataDir });
});

after(async () => {
  if (site) await site.stop();
  removeDir(dataDir);
});

test("signed out: pages go to sign-in, the API answers 401", async () => {
  const b = browser(site.url);
  const page = await b.get("/");
  assert.equal(page.status, 303);
  assert.match(page.location, /\/login$/);
  assert.equal((await b.get("/api/me")).status, 401);
  assert.equal((await b.get("/manage")).status, 303);
});

test("owner signs in and sets up an event and two people", async () => {
  const owner = browser(site.url);
  const login = await owner.login(OWNER_PASSWORD);
  assert.equal(login.status, 303);
  assert.ok(owner.cookie, "session cookie set");
  const me = await owner.get("/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.canManage, true);

  const day = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const event = await owner.post("/api/edit", { action: "event-add", name: "Nebula", minimum: "5", date_iso: day });
  assert.equal(event.status, 200, event.text);
  state.event = event.data.id;
  for (const name of ["Aino Virtanen", "Eetu Korhonen"]) {
    const person = await owner.post("/api/edit", { action: "person-add", name });
    assert.equal(person.status, 200, person.text);
    state[name] = person.data.id;
  }
  const after = await owner.get("/api/me");
  const aino = after.data.people.find((p) => p.id === state["Aino Virtanen"]);
  assert.equal(aino.cells[state.event].text, "0", "a new person starts at 0 for upcoming events");
  state.owner = owner;
});

test("a member signs in with a temporary password and must choose their own", async () => {
  const reset = await state.owner.post("/api/manage", { action: "reset-password", id: state["Aino Virtanen"] });
  assert.equal(reset.status, 200, reset.text);
  const aino = browser(site.url);
  const login = await aino.login(reset.data.password);
  assert.equal(login.status, 303);
  assert.match(login.location, /\/choose-password$/);
  const me = await aino.get("/api/me");
  assert.equal(me.status, 403);
  assert.equal(me.data.mustChangePassword, true);

  const weak = await aino.post("/api/password", { password: "password" });
  assert.equal(weak.status, 400);
  state.pickAnother = weak.data.error;
  const named = await aino.post("/api/password", { password: "virtanen2024" });
  assert.equal(named.data.error, state.pickAnother, "a password made of their own name is refused");

  const temporaryCookie = aino.cookie;
  const chosen = await aino.post("/api/password", { password: "blue lantern river 42" });
  assert.equal(chosen.status, 200, chosen.text);
  assert.notEqual(aino.cookie, temporaryCookie, "a fresh session cookie is issued");
  assert.equal((await aino.get("/api/me")).status, 200);

  const old = browser(site.url);
  old.cookie = temporaryCookie;
  assert.equal((await old.get("/api/me")).status, 401, "the session from the temporary password ends");
  state.aino = aino;
  state.ainoPassword = "blue lantern river 42";
});

test("a password that someone else has looks exactly like a weak one", async () => {
  const reset = await state.owner.post("/api/manage", { action: "reset-password", id: state["Eetu Korhonen"] });
  const eetu = browser(site.url);
  await eetu.login(reset.data.password);
  const taken = await eetu.post("/api/password", { password: state.ainoPassword });
  assert.equal(taken.status, 400);
  assert.equal(taken.data.error, state.pickAnother);
  const owners = await eetu.post("/api/password", { password: OWNER_PASSWORD });
  assert.equal(owners.data.error, state.pickAnother);
  state.eetu = eetu;
});

test("a member sees only their own row and cannot use editor pages or APIs", async () => {
  const me = await state.aino.get("/api/me");
  assert.equal(me.data.people.length, 1);
  assert.equal(me.data.people[0].id, state["Aino Virtanen"]);
  assert.equal(me.data.people[0].notes, undefined, "notes are never sent to members");
  assert.equal((await state.aino.post("/api/edit", { action: "person-add", name: "X" })).status, 403);
  assert.equal((await state.aino.get("/api/history")).status, 403);
  assert.equal((await state.aino.get("/api/manage")).status, 403);
  assert.equal((await state.aino.get(`/api/guestlist?event=${state.event}`)).status, 403);
  assert.equal((await state.aino.get("/manage")).status, 404);
});

test("access, colour, joining and the guest list follow one rule", async () => {
  const set = await state.owner.post("/api/edit", { action: "cell", person: state["Aino Virtanen"], event: state.event, value: "2+3" });
  assert.equal(set.status, 200, set.text);
  const me = await state.aino.get("/api/me");
  assert.equal(me.data.people[0].cells[state.event].color, "green", "2+3 = 5 reaches 5");
  let guests = (await state.owner.get(`/api/guestlist?event=${state.event}`)).data.guests.map((g) => g.name);
  assert.deepEqual(guests, ["Aino Virtanen"], "access and no answer = on the list");

  await state.owner.post("/api/edit", { action: "cell", person: state["Aino Virtanen"], event: state.event, color: "yellow" });
  guests = (await state.owner.get(`/api/guestlist?event=${state.event}`)).data.guests.map((g) => g.name);
  assert.deepEqual(guests, ["Aino Virtanen"], "a hand-marked colour does not change access");

  const no = await state.aino.post("/api/rsvp", { event_id: state.event, coming: false });
  assert.equal(no.status, 200, no.text);
  guests = (await state.owner.get(`/api/guestlist?event=${state.event}`)).data.guests;
  assert.equal(guests.length, 0, "said no = not on the list");

  await state.owner.post("/api/edit", { action: "cell", person: state["Eetu Korhonen"], event: state.event, value: "4" });
  guests = (await state.owner.get(`/api/guestlist?event=${state.event}`)).data.guests;
  assert.equal(guests.length, 0, "4 of 5 = not on the list");
});

test("removing a member ends their session, and restoring does not bring it back", async () => {
  const removed = await state.owner.post("/api/edit", { action: "person-update", id: state["Eetu Korhonen"], active: false });
  assert.equal(removed.status, 200, removed.text);
  assert.equal((await state.eetu.get("/api/me")).status, 401);
  await state.owner.post("/api/edit", { action: "person-update", id: state["Eetu Korhonen"], active: true });
  assert.equal((await state.eetu.get("/api/me")).status, 401);
});

test("the admin link signs in as admin, and turning it off signs those admins out", async () => {
  const made = await state.owner.post("/api/manage", { action: "admin-link" });
  assert.equal(made.status, 200, made.text);
  const path = new URL(made.data.link).pathname;
  const admin = browser(site.url);
  const open = await admin.get(path);
  assert.equal(open.status, 303);
  assert.ok(admin.cookie);
  const me = await admin.get("/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.data.canEdit, true);
  assert.equal((await admin.get("/api/manage")).status, 403, "admins do not manage");
  const wrong = browser(site.url);
  await wrong.get(path.slice(0, -1) + (path.endsWith("a") ? "b" : "a"));
  assert.equal(wrong.cookie, "", "a wrong token signs nobody in");

  await state.owner.post("/api/manage", { action: "admin-link-off" });
  assert.equal((await admin.get("/api/me")).status, 401);
  const again = await state.owner.post("/api/manage", { action: "admin-link" });
  state.linkPath = new URL(again.data.link).pathname;
});

test("setting PASSWORD_PEPPER keeps every password and the admin link working", async () => {
  await site.stop();
  site = await startSite({ port: 8792, dataDir, vars: { PASSWORD_PEPPER: PEPPER } });
  const aino = browser(site.url);
  const login = await aino.login(state.ainoPassword);
  assert.equal(login.status, 303);
  assert.ok(aino.cookie, "the member's password still works after the keys were wrapped");
  assert.equal((await aino.get("/api/me")).status, 200);
  const admin = browser(site.url);
  await admin.get(state.linkPath);
  assert.ok(admin.cookie, "the admin link still works");
  const wrongPw = browser(site.url);
  await wrongPw.login("not the right password");
  assert.equal(wrongPw.cookie, "");
});

test("the stored keys really changed: without the secret the same password no longer works", async () => {
  await site.stop();
  site = await startSite({ port: 8793, dataDir });
  const aino = browser(site.url);
  await aino.login(state.ainoPassword);
  assert.equal(aino.cookie, "");
  await site.stop();
  site = await startSite({ port: 8794, dataDir, vars: { PASSWORD_PEPPER: PEPPER } });
  const again = browser(site.url);
  await again.login(state.ainoPassword);
  assert.ok(again.cookie, "with the secret back it works again");
});

test("ten wrong passwords lock that address for a while (run last)", async () => {
  const b = browser(site.url);
  let res;
  for (let i = 0; i < 12 && errorFlag(res || { headers: new Headers() }) !== "locked"; i++) res = await b.login("wrong password " + i);
  assert.equal(errorFlag(res), "locked");
  res = await b.login(OWNER_PASSWORD);
  assert.equal(errorFlag(res), "locked", "even the right password waits once the address is locked");
  assert.equal(b.cookie, "");
});
