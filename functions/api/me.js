// GET /api/me: who is signed in and the numbers they may see. Team members get only their own row
// (filtered here on the server) and never the owner/admin-only notes and marks.
import { json } from "../../lib/auth.js";
import { ensureSchema, loadAll, buildView, EDIT_ROLES, MANAGE_ROLES } from "../../lib/store.js";

export async function onRequestGet(context) {
  const { env } = context;
  const session = context.data.session;
  const editor = EDIT_ROLES.has(session.role);
  const base = {
    role: session.role,
    who: session.who,
    name: session.name || null,
    canEdit: editor,
    canManage: MANAGE_ROLES.has(session.role),
  };
  if (!(await ensureSchema(env))) return json({ ...base, storage: false });
  const personId = session.role === "user" ? session.id : null;
  const all = await loadAll(env, personId);
  const view = buildView(all, { personId, editor, includeInactive: editor });
  return json({ ...base, storage: true, ...view });
}
