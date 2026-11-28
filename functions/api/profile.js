// POST /api/profile {name?, fb?, ig?, other?}: a signed-in team member corrects their OWN first and last name and
// Facebook, Instagram and TikTok (stored in the `other` column) handles.
// Letters, digits, . _ - (max 60); a leading @ is dropped; empty clears it. Every change is in the history.
// (Editors change anyone's handles through /api/edit person-update.)
import { json, sameOrigin, readJson } from "../../lib/auth.js";
import { ensureSchema, audit, cleanHandle, cleanText } from "../../lib/store.js";

const LABEL = { fb: "Facebook", ig: "Instagram", other: "TikTok" };

export async function onRequestPost(context) {
  const { request, env } = context;
  const session = context.data.session;
  if (session.role !== "user") return json({ error: "Only team members edit their own profile here." }, 403);
  if (!sameOrigin(request)) return json({ error: "Request blocked." }, 403);
  if (!(await ensureSchema(env))) return json({ error: "Storage not connected." }, 503);
  const { body, error } = await readJson(request, 2048);
  if (error) return error;
  if (!body || typeof body !== "object" || (body.name === undefined && body.fb === undefined && body.ig === undefined && body.other === undefined)) return json({ error: "Nothing to change." }, 400);

  const person = await env.DB.prepare("SELECT id, name, fb, ig, other FROM people WHERE id = ?").bind(session.id).first();
  if (!person) return json({ error: "Please sign in again." }, 401);
  const next = { fb: person.fb || "", ig: person.ig || "", other: person.other || "" };
  for (const key of ["fb", "ig", "other"]) {
    if (body[key] === undefined) continue;
    const value = cleanHandle(body[key]);
    if (value === null) return json({ error: `${LABEL[key]}: use letters, digits, dots, underscores or dashes (max 60).` }, 400);
    next[key] = value;
  }
  let name = person.name;
  if (body.name !== undefined) {
    name = cleanText(body.name, 80).replace(/\s+/g, " ");
    if (name.length < 2) return json({ error: "Write your first and last name." }, 400);
  }
  const statements = [];
  if (name !== person.name) {
    statements.push(audit(env, session.who, "profile", { name: person.name }, { name }, { summary: `Renamed themselves: ${person.name} → ${name}`, person: { ...person, name } }));
  }
  for (const key of ["fb", "ig", "other"]) {
    if (next[key] === (person[key] || "")) continue;
    statements.push(audit(env, session.who, "profile", { [key]: person[key] || "" }, { [key]: next[key] }, {
      summary: `${person.name} updated ${LABEL[key]}: ${person[key] || "–"} → ${next[key] || "–"}`,
      person,
    }));
  }
  if (!statements.length) return json({ ok: true, name, fb: next.fb, ig: next.ig, other: next.other, unchanged: true });
  await env.DB.batch([
    env.DB.prepare("UPDATE people SET name = ?, fb = ?, ig = ?, other = ? WHERE id = ?").bind(name, next.fb, next.ig, next.other, person.id),
    ...statements,
  ]);
  return json({ ok: true, name, fb: next.fb, ig: next.ig, other: next.other });
}
