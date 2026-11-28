// POST /api/edit {action, ...}: editing for EDIT_ROLES (owner and admins). Every change is written to the
// audit log with who made it and a readable summary for the History page.
import { json, sameOrigin, readJson } from "../../lib/auth.js";
import {
  ensureSchema, audit, touch, cleanText, cleanHandle, cleanIsoDate, cleanFacebookUrl, cleanMaterials, parseMaterials, shortDate, slugify, newId,
  renumberEvents, renumberPeople, EDIT_ROLES, EDIT_COLORS, cleanNotes, PERSON_MARKS,
} from "../../lib/store.js";

const COLOR_LABEL = { yellow: "yellow", magenta: "pink", green: "green", red: "red", blue: "blue", grey: "grey" };

function minText(e) {
  const parts = [];
  if (e.date) parts.push(e.date);
  if (e.minimum) parts.push("min " + e.minimum);
  return parts.length ? " (" + parts.join(", ") + ")" : "";
}

async function getEvent(env, id) {
  return env.DB.prepare("SELECT id, name, date, announced, minimum, kind, past, sort, date_iso, announced_iso, facebook_url, title, materials FROM events WHERE id = ?")
    .bind(String(id || "")).first();
}

async function getPerson(env, id) {
  return env.DB.prepare("SELECT id, number, name, handles, active, sort, fb, ig, other, notes, mark FROM people WHERE id = ?").bind(String(id || "")).first();
}

// Current event names must stay unique (people and editors tell events apart by their short name).
async function currentNameTaken(env, name, exceptId) {
  const row = await env.DB.prepare("SELECT id FROM events WHERE kind = 'event' AND past = 0 AND lower(name) = lower(?) AND id <> ?")
    .bind(name, exceptId || "").first();
  return !!row;
}

// Event fields from the request, falling back to the existing values. A new date_iso / announced_iso also
// rewrites the short "DD.MM." text shown in the table. Returns {error} for an invalid Facebook link.
function eventFields(body, existing) {
  const pick = (key, max) => (body[key] === undefined ? (existing ? existing[key] || "" : "") : cleanText(body[key], max));
  const fields = {
    name: pick("name", 60), title: pick("title", 120), date: pick("date", 30), announced: pick("announced", 30), minimum: pick("minimum", 10),
    date_iso: existing ? existing.date_iso || "" : "", announced_iso: existing ? existing.announced_iso || "" : "",
    facebook_url: existing ? existing.facebook_url || "" : "",
    materials: existing ? JSON.stringify(parseMaterials(existing.materials)) : "[]",
  };
  for (const [iso, text] of [["date_iso", "date"], ["announced_iso", "announced"]]) {
    if (body[iso] === undefined) continue;
    const value = cleanIsoDate(body[iso]);
    if (String(body[iso] || "").trim() && !value) return { error: "Use a real date." };
    if (value && value !== fields[iso] && body[text] === undefined) fields[text] = shortDate(value);
    fields[iso] = value;
  }
  if (body.materials !== undefined) {
    const m = cleanMaterials(body.materials);
    if (m.error) return { error: m.error };
    fields.materials = JSON.stringify(m.list);
  }
  if (body.facebook_url !== undefined) {
    const url = cleanFacebookUrl(body.facebook_url);
    if (url === null) return { error: "The Facebook link must be an https://facebook.com/... address." };
    fields.facebook_url = url;
  }
  return fields;
}

function handleField(body, key, existing) {
  if (body[key] === undefined) return existing || "";
  return cleanHandle(body[key]);
}

const HANDLE_LABEL = { fb: "Facebook", ig: "Instagram", other: "TikTok" };

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (!EDIT_ROLES.has(session.role)) return json({ error: "You cannot edit." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected yet: add the D1 binding DB in Cloudflare." }, 503);
  const { body, error } = await readJson(request, 16384);
  if (error) return error;
  if (!body || typeof body !== "object") return json({ error: "Nothing to do." }, 400);
  const who = session.who;
  const action = body.action;

  // ---------- cells ----------
  if (action === "cell") {
    const person = await getPerson(env, body.person);
    const event = await getEvent(env, body.event);
    if (!person || !event) return json({ error: "That cell was not found." }, 404);
    const before = await env.DB.prepare("SELECT value, color_override FROM counts WHERE person_id = ? AND event_id = ?")
      .bind(person.id, event.id).first();
    const oldValue = before ? before.value : "";
    const oldColor = before ? before.color_override : null;
    let value = oldValue;
    if (body.value !== undefined && event.kind === "event") value = cleanText(body.value, 40);
    let color = oldColor;
    if (body.color !== undefined) {
      if (body.color === "" || body.color === "auto" || body.color === null) color = null;
      else if (EDIT_COLORS.has(body.color)) color = body.color;
      else return json({ error: "Colour can be yellow, pink or automatic." }, 400);
    }
    if (value === oldValue && color === oldColor) return json({ ok: true, unchanged: true });
    const statements = [
      env.DB.prepare(
        "INSERT INTO counts (person_id, event_id, value, color_override) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(person_id, event_id) DO UPDATE SET value = excluded.value, color_override = excluded.color_override"
      ).bind(person.id, event.id, value, color),
      touch(env),
    ];
    if (value !== oldValue) {
      statements.push(audit(env, who, "cell", { value: oldValue }, { value }, {
        summary: `${person.name} · ${event.name}: ${oldValue || "empty"} → ${value || "empty"}`, person, event,
      }));
    }
    if (color !== oldColor) {
      statements.push(audit(env, who, "colour", { color: oldColor }, { color }, {
        summary: `Colour: ${person.name} · ${event.name} → ${color ? COLOR_LABEL[color] || color : "automatic"}`, person, event,
      }));
    }
    await env.DB.batch(statements);
    return json({ ok: true });
  }

  // ---------- events ----------
  if (action === "event-add") {
    const kind = body.kind === "year" ? "year" : "event";
    const fields = eventFields(body, null);
    if (fields.error) return json({ error: fields.error }, 400);
    if (!fields.name) return json({ error: "Give the event a name." }, 400);
    if (kind === "event" && (await currentNameTaken(env, fields.name, null))) return json({ error: "A current event already has that name." }, 409);
    // New columns go last among the current ones, just before the PAST divider.
    const last = await env.DB.prepare("SELECT MAX(sort) AS s FROM events WHERE past = 0").first();
    const first = await env.DB.prepare("SELECT MIN(sort) AS s FROM events").first();
    const sort = last && last.s !== null ? last.s + 5 : first && first.s !== null ? first.s - 5 : 10;
    const event = { id: newId("ev"), kind, ...fields, past: 0, sort };
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO events (id, name, date, announced, minimum, kind, past, sort, date_iso, announced_iso, facebook_url, title) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)"
      ).bind(event.id, event.name, event.date, event.announced, event.minimum, kind, sort, event.date_iso, event.announced_iso, event.facebook_url, event.title || ""),
      // Everyone on the team starts at 0 for a new event.
      ...(kind === "event" ? [env.DB.prepare("INSERT INTO counts (person_id, event_id, value, color_override) SELECT id, ?, '0', NULL FROM people WHERE active = 1 ON CONFLICT DO NOTHING").bind(event.id)] : []),
      audit(env, who, "event added", null, event, { summary: `${kind === "year" ? "Year column" : "Event"} added: ${event.name}${minText(event)}`, event }),
      touch(env),
    ]);
    await renumberEvents(env);
    return json({ ok: true, id: event.id });
  }

  if (action === "event-update") {
    const event = await getEvent(env, body.id);
    if (!event) return json({ error: "That event was not found." }, 404);
    const fields = eventFields(body, event);
    if (fields.error) return json({ error: fields.error }, 400);
    if (!fields.name) return json({ error: "Give the event a name." }, 400);
    if (event.kind === "event" && event.past === 0 && fields.name.toLowerCase() !== event.name.toLowerCase() && (await currentNameTaken(env, fields.name, event.id))) {
      return json({ error: "A current event already has that name." }, 409);
    }
    const changes = [];
    if (fields.name !== event.name) changes.push(`renamed from ${event.name}`);
    for (const [key, label] of [["title", "full name"], ["date", "date"], ["announced", "announced"], ["minimum", "min"], ["date_iso", "event day"], ["announced_iso", "published"]]) {
      if ((fields[key] || "") !== (event[key] || "")) changes.push(`${label} ${event[key] || "–"} → ${fields[key] || "–"}`);
    }
    if ((fields.facebook_url || "") !== (event.facebook_url || "")) {
      changes.push(!fields.facebook_url ? "Facebook link removed" : event.facebook_url ? "Facebook link changed" : "Facebook link added");
    }
    const numbersChanged = changes.length > 0;
    const materialsBefore = JSON.stringify(parseMaterials(event.materials));
    if (fields.materials !== materialsBefore) {
      const n = JSON.parse(fields.materials).length;
      changes.push(`promo material updated (${n} link${n === 1 ? "" : "s"})`);
    }
    if (!changes.length) return json({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare("UPDATE events SET name = ?, title = ?, date = ?, announced = ?, minimum = ?, date_iso = ?, announced_iso = ?, facebook_url = ?, materials = ? WHERE id = ?")
        .bind(fields.name, fields.title || "", fields.date, fields.announced, fields.minimum, fields.date_iso, fields.announced_iso, fields.facebook_url, fields.materials, event.id),
      audit(env, who, "event changed", event, { ...event, ...fields }, { summary: `Event changed: ${fields.name}: ${changes.join(", ")}`, event: { id: event.id, name: fields.name } }),
      // Promo material alone does not change the numbers' "Last updated".
      ...(numbersChanged ? [touch(env)] : []),
    ]);
    return json({ ok: true });
  }

  if (action === "event-delete") {
    const event = await getEvent(env, body.id);
    if (!event) return json({ error: "That event was not found." }, 404);
    const counts = (await env.DB.prepare("SELECT person_id, value, color_override FROM counts WHERE event_id = ?").bind(event.id).all()).results || [];
    await env.DB.batch([
      env.DB.prepare("DELETE FROM counts WHERE event_id = ?").bind(event.id),
      env.DB.prepare("DELETE FROM rsvp WHERE event_id = ?").bind(event.id),
      env.DB.prepare("DELETE FROM events WHERE id = ?").bind(event.id),
      audit(env, who, "event deleted", { event, counts }, null, { summary: `Event deleted: ${event.name}${minText(event)}, ${counts.filter((c) => c.value).length} filled cells`, event }),
      touch(env),
    ]);
    return json({ ok: true });
  }

  if (action === "event-move") {
    const event = await getEvent(env, body.id);
    if (!event) return json({ error: "That event was not found." }, 404);
    const right = Number(body.direction) > 0;
    const neighbour = await env.DB.prepare(
      right ? "SELECT id, past, sort FROM events WHERE sort > ? ORDER BY sort LIMIT 1" : "SELECT id, past, sort FROM events WHERE sort < ? ORDER BY sort DESC LIMIT 1"
    ).bind(event.sort).first();
    const crossesPast = right ? event.past === 0 && (!neighbour || neighbour.past === 1) : event.past === 1 && (!neighbour || neighbour.past === 0);
    if (crossesPast) {
      // Moving over the PAST divider: the column changes side instead of swapping with a neighbour.
      const past = right ? 1 : 0;
      if (!past && event.kind === "event" && (await currentNameTaken(env, event.name, event.id))) return json({ error: "A current event already has that name." }, 409);
      await env.DB.batch([
        env.DB.prepare("UPDATE events SET past = ? WHERE id = ?").bind(past, event.id),
        audit(env, who, "past moved", { past: event.past }, { past }, { summary: `PAST moved: ${event.name} is now ${past ? "past" : "current"}`, event }),
        touch(env),
      ]);
      return json({ ok: true });
    }
    if (!neighbour) return json({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare("UPDATE events SET sort = ? WHERE id = ?").bind(neighbour.sort, event.id),
      env.DB.prepare("UPDATE events SET sort = ? WHERE id = ?").bind(event.sort, neighbour.id),
      audit(env, who, "event moved", null, null, { summary: `Event moved ${right ? "right" : "left"}: ${event.name}`, event }),
      touch(env),
    ]);
    return json({ ok: true });
  }

  if (action === "past-divider") {
    // {before: id} puts the divider just before that column; {before: null} makes everything current.
    const target = body.before ? await getEvent(env, body.before) : null;
    if (body.before && !target) return json({ error: "That event was not found." }, 404);
    const limit = target ? target.sort : 2147483647;
    const current = (await env.DB.prepare("SELECT lower(name) AS n FROM events WHERE kind = 'event' AND sort < ?").bind(limit).all()).results || [];
    if (new Set(current.map((r) => r.n)).size !== current.length) return json({ error: "Two current events would have the same name. Rename one first." }, 409);
    await env.DB.batch([
      env.DB.prepare("UPDATE events SET past = CASE WHEN sort >= ? THEN 1 ELSE 0 END").bind(limit),
      audit(env, who, "past moved", null, { before: target ? target.id : null }, {
        summary: target ? `PAST moved: ${target.name} is now the first past column` : "PAST moved: every column is current", event: target || undefined,
      }),
      touch(env),
    ]);
    return json({ ok: true });
  }

  // ---------- people ----------
  if (action === "person-add") {
    const name = cleanText(body.name, 80);
    if (!name) return json({ error: "Give the person a name." }, 400);
    let id = slugify(name);
    for (let n = 2; await getPerson(env, id); n++) id = slugify(name) + "-" + n;
    const last = await env.DB.prepare("SELECT MAX(sort) AS s FROM people").first();
    const fb = handleField(body, "fb", "");
    const ig = handleField(body, "ig", "");
    const other = body.other === undefined ? "" : cleanText(body.other, 120);
    if (fb === null || ig === null) return json({ error: "Handles can contain letters, digits, . _ and - (max 60)." }, 400);
    // A new person gets the next free number unless one is given.
    let number = cleanText(body.number, 10);
    if (!number) {
      const top = await env.DB.prepare("SELECT MAX(CAST(number AS INTEGER)) AS n FROM people WHERE number <> ''").first();
      number = String(((top && top.n) || 0) + 1);
    }
    const person = { id, number, name, handles: cleanText(body.handles, 200), fb, ig, other };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO people (id, number, name, handles, active, sort, status, version, fb, ig, other) VALUES (?, ?, ?, ?, 1, ?, 'none', 0, ?, ?, ?)")
        .bind(id, person.number, name, person.handles, ((last && last.s) || 0) + 10, fb, ig, other),
      // A new person starts at 0 for every upcoming event (past events stay empty: they were not on the team).
      env.DB.prepare("INSERT INTO counts (person_id, event_id, value, color_override) SELECT ?, id, '0', NULL FROM events WHERE kind = 'event' AND past = 0 ON CONFLICT DO NOTHING").bind(id),
      audit(env, who, "person added", null, person, { summary: `Person added: ${name}`, person }),
      touch(env),
    ]);
    return json({ ok: true, id });
  }

  if (action === "person-update") {
    const person = await getPerson(env, body.id);
    if (!person) return json({ error: "That person was not found." }, 404);
    const next = {
      name: body.name === undefined ? person.name : cleanText(body.name, 80),
      number: body.number === undefined ? person.number : cleanText(body.number, 10),
      handles: body.handles === undefined ? person.handles : cleanText(body.handles, 200),
      active: body.active === undefined ? person.active : body.active ? 1 : 0,
      fb: handleField(body, "fb", person.fb),
      ig: handleField(body, "ig", person.ig),
      other: body.other === undefined ? person.other || "" : cleanText(body.other, 120),
      notes: body.notes === undefined ? person.notes || "" : cleanNotes(body.notes),
      mark: body.mark === undefined ? person.mark || "" : String(body.mark || ""),
    };
    if (!PERSON_MARKS.has(next.mark)) return json({ error: "Unknown mark." }, 400);
    if (!next.name) return json({ error: "Give the person a name." }, 400);
    if (next.fb === null || next.ig === null) return json({ error: "Handles can contain letters, digits, . _ and - (max 60)." }, 400);
    const changes = [];
    if (next.name !== person.name) changes.push(`renamed from ${person.name}`);
    if (next.number !== person.number) changes.push(`number ${person.number || "–"} → ${next.number || "–"}`);
    if (next.handles !== person.handles) changes.push(`handles ${person.handles || "–"} → ${next.handles || "–"}`);
    for (const key of ["fb", "ig", "other"]) {
      if ((next[key] || "") !== (person[key] || "")) changes.push(`${HANDLE_LABEL[key]} ${person[key] || "–"} → ${next[key] || "–"}`);
    }
    if (next.active !== person.active) changes.push(next.active ? "restored to the team" : "removed from the team");
    if (next.notes !== (person.notes || "")) changes.push(next.notes ? "notes changed" : "notes cleared");
    if (next.mark !== (person.mark || "")) changes.push(next.mark ? "marked yellow (keep an eye on them)" : "yellow mark removed");
    if (!changes.length) return json({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare("UPDATE people SET name = ?, number = ?, handles = ?, active = ?, fb = ?, ig = ?, other = ?, notes = ?, mark = ?, removed_at = CASE WHEN ? = active THEN removed_at WHEN ? = 0 THEN ? ELSE '' END, version = version + (CASE WHEN active = 1 AND ? = 0 THEN 1 ELSE 0 END) WHERE id = ?")
        .bind(next.name, next.number, next.handles, next.active, next.fb, next.ig, next.other, next.notes, next.mark, next.active, next.active, new Date().toISOString(), next.active, person.id),
      audit(env, who, "person changed", person, next, { summary: `Person changed: ${next.name}: ${changes.join(", ")}`, person: { id: person.id, name: next.name } }),
      touch(env),
    ]);
    return json({ ok: true });
  }

  if (action === "person-move") {
    const person = await getPerson(env, body.id);
    if (!person) return json({ error: "That person was not found." }, 404);
    const down = Number(body.direction) > 0;
    const neighbour = await env.DB.prepare(
      down ? "SELECT id, sort FROM people WHERE sort > ? ORDER BY sort LIMIT 1" : "SELECT id, sort FROM people WHERE sort < ? ORDER BY sort DESC LIMIT 1"
    ).bind(person.sort).first();
    if (!neighbour) return json({ ok: true, unchanged: true });
    await env.DB.batch([
      env.DB.prepare("UPDATE people SET sort = ? WHERE id = ?").bind(neighbour.sort, person.id),
      env.DB.prepare("UPDATE people SET sort = ? WHERE id = ?").bind(person.sort, neighbour.id),
      audit(env, who, "person moved", null, null, { summary: `Person moved ${down ? "down" : "up"}: ${person.name}`, person }),
    ]);
    await renumberPeople(env);
    return json({ ok: true });
  }

  // Drag and drop in the Ad history table: put a person just before another one (or last when `before` is empty).
  if (action === "person-place") {
    const person = await getPerson(env, body.id);
    if (!person) return json({ error: "That person was not found." }, 404);
    let sort;
    if (body.before) {
      const target = await getPerson(env, body.before);
      if (!target) return json({ error: "That person was not found." }, 404);
      if (target.id === person.id) return json({ ok: true, unchanged: true });
      sort = target.sort - 5;
    } else {
      const last = await env.DB.prepare("SELECT MAX(sort) AS s FROM people").first();
      sort = ((last && last.s) || 0) + 10;
    }
    await env.DB.batch([
      env.DB.prepare("UPDATE people SET sort = ? WHERE id = ?").bind(sort, person.id),
      audit(env, who, "person moved", null, null, { summary: `Person moved: ${person.name}`, person }),
    ]);
    await renumberPeople(env);
    return json({ ok: true });
  }

  return json({ error: "Unknown action." }, 400);
}
