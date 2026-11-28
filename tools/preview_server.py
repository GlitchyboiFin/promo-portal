"""Local preview of the portal pages with demo data (no Cloudflare, no database, no sign-in).

    python tools/make_demo_data.py            # writes tools/demo_data.json (made-up people and events)
    python tools/preview_server.py            # then open http://127.0.0.1:8788/

Switch role: /as/owner, /as/admin, /as/user. Edits are kept in memory only (gone when the server stops).
Optional arguments: preview_server.py [site folder] [data file]."""
import secrets, json, sys, http.server, urllib.parse
from pathlib import Path
HERE = Path(__file__).resolve().parent
SITE = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "site"
SNAP = json.loads(Path(sys.argv[2] if len(sys.argv) > 2 else HERE / "demo_data.json").read_text(encoding="utf-8"))
ROLE = {"role": "owner"}
RSVP = {}  # answers given in this preview session (person id -> {event id: bool})
import datetime
TODAY = datetime.date.today().isoformat()
# Like the portal: PAST follows the dates; the divider goes before the first past column.
_cols = [{**{k: v for k, v in c.items() if k != "key"}, "id": c["key"]} for c in SNAP["columns"] if c["kind"] != "past"]
for c in _cols:
    if c["kind"] == "event" and c.get("date_iso"): c["past"] = c["date_iso"] < TODAY
columns, _done = [], False
for c in _cols:
    if c.get("past") and not _done: columns.append({"kind": "past"}); _done = True
    columns.append(c)
MATERIALS = {}
SHARES = {}  # preview only: guest list share token -> event id
def view():
    editor = ROLE["role"] != "user"
    people = SNAP["people"][2:3] if not editor else SNAP["people"]
    out = []
    for p in people:
        cells = {c["id"]: {**p["cells"].get(c["id"], {"text": "", "color": "none"}), "manual": p["cells"].get(c["id"], {}).get("color") in ("yellow", "magenta")} for c in columns if "id" in c}
        for c in columns:  # year totals = that calendar year's events, like the portal
            if c.get("kind") == "year" and str(c.get("name", "")).isdigit():
                vals = [p["cells"].get(e["id"], {}).get("text", "") for e in columns if e.get("kind") == "event" and str(e.get("date_iso") or "").startswith(c["name"])]
                nums = [sum(int(x) for x in __import__("re").findall(r"\d+", v)) for v in vals if __import__("re").search(r"\d", v)]
                cells[c["id"]] = {"text": str(sum(nums)) if nums else "", "color": "none"}
        q = {"id": p["id"], "number": p["number"], "name": p["name"], "handles": p["handles"], "fb": p.get("fb", ""), "ig": p.get("ig", ""), "other": p.get("other", ""), "cells": cells, "coming": {**p.get("coming", {}), **RSVP.get(p["id"], {})}}
        if editor: q.update(active=p.get("active", True), status="none", other=p.get("other", ""), notes=p.get("notes", ""), mark=p.get("mark", ""), removed_at=p.get("removed_at", ""))
        out.append(q)
    return {"role": ROLE["role"], "who": ROLE["role"], "name": out[0]["name"] if ROLE["role"] == "user" else None,
            "canEdit": editor, "canManage": ROLE["role"] == "owner",
            "storage": True, "updated_at": SNAP["published_at"], "columns": [{**c, "materials": MATERIALS.get(c.get("id"), [])} for c in columns], "people": out}
_first_event = next(c for c in columns if c.get("kind") == "event")
HISTORY = {"rows": [
    {"id": 3, "at": SNAP["published_at"], "who": "Admin (link)", "summary": SNAP["people"][2]["name"] + ": " + _first_event["name"] + " 3 → 5", "person": {"id": SNAP["people"][2]["id"], "name": SNAP["people"][2]["name"]}, "event": {"id": _first_event["id"], "name": _first_event["name"]}},
    {"id": 2, "at": SNAP["published_at"], "who": "Owner", "summary": "Number marked yellow by hand", "person": {"id": SNAP["people"][0]["id"], "name": SNAP["people"][0]["name"]}, "event": {"id": _first_event["id"], "name": _first_event["name"]}},
    {"id": 1, "at": SNAP["published_at"], "who": "Owner", "summary": "Person added: " + SNAP["people"][1]["name"], "person": {"id": SNAP["people"][1]["id"], "name": SNAP["people"][1]["name"]}}],
    "more": False, "people": [{"id": p["id"], "name": p["name"], "active": 1 if p.get("active", True) else 0} for p in SNAP["people"]], "events": [{"id": c["id"], "name": c["name"]} for c in columns if c.get("kind") == "event"]}
def manage():
    return {"storage": True, "updated_at": SNAP["published_at"], "admin": {"link": True, "password": True},
            "people": [{"id": p["id"], "name": p["name"], "number": p["number"], "active": True, "status": ["none", "temporary", "set"][i % 3]} for i, p in enumerate(SNAP["people"])]}
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=str(SITE), **k)
    def send_json(self, data, code=200):
        body = json.dumps(data, ensure_ascii=False).encode(); self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/as/"):
            ROLE["role"] = path[4:].strip("/") or "owner"; self.send_response(302); self.send_header("Location", "/"); self.end_headers(); return
        if path == "/api/boot":
            d = (urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("d") or [""])[0]
            src = {"me": ("/api/me", view), "manage": ("/api/manage", manage)}.get(d)
            body = ("window.promoBoot = " + json.dumps({"url": src[0], "status": 200, "data": src[1]()} if src else None) + ";").encode("utf-8")
            self.send_response(200); self.send_header("Content-Type", "application/javascript; charset=utf-8"); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body); return
        if path == "/api/me": return self.send_json(view())
        if path == "/api/material":
            v = view()
            return self.send_json({"role": v["role"], "canEdit": v["canEdit"], "storage": True, "updated_at": v["updated_at"],
                                   "events": [c for c in v["columns"] if c.get("kind") == "event" and not c.get("past")]})
        if path in ("/api/guestlist", "/api/guest"):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            ev = next((c for c in columns if c.get("kind") == "event" and (c.get("id") == (q.get("event") or [""])[0] or SHARES.get((q.get("token") or [""])[0]) == c.get("id"))), None)
            if not ev: return self.send_json({"error": "This guest list link does not work (any more)."}, 404)
            import re
            need = int(ev["minimum"]) if str(ev.get("minimum") or "").isdigit() else 0
            guests = []
            for p in SNAP["people"]:
                if p.get("active", True) is False: continue
                posts = sum(int(x) for x in re.findall(r"\d+", p["cells"].get(ev["id"], {}).get("text", "")))
                said = RSVP.get(p["id"], {}).get(ev["id"])
                if need and posts >= need and said is not False: guests.append({"name": p["name"], "number": p["number"], "posts": posts})
            guests.sort(key=lambda g: g["name"])
            token = next((t for t, e in SHARES.items() if e == ev["id"]), "")
            out = {"event": {k: ev.get(k, "") for k in ("id", "name", "title", "date", "date_iso", "minimum", "facebook_url")}, "guests": guests,
                   "generated": SNAP["published_at"], "canEdit": path == "/api/guestlist"}
            if path == "/api/guestlist": out["share"] = ("http://127.0.0.1:8788/g/" + token) if token else ""
            else: out["guests"] = [{"name": g["name"]} for g in guests]
            return self.send_json(out)
        if path == "/api/history": return self.send_json({**HISTORY, "role": ROLE["role"], "storage": True})
        if path == "/api/manage": return self.send_json(manage())
        if path == "/api/rules": return self.send_json({"page": "rules", "title": "Rules", "role": ROLE["role"], "canEdit": ROLE["role"] != "user", "storage": True, "updated_at": SNAP["published_at"],
            "text": "\n".join(["# Promo rules", "Post a story or a feed post about each event you promote.", "",
                               "- Tag the organiser in every post", "- Post about every event you join",
                               "- Reach the event's number to get access", "", "# Contact", "Questions: example@example.com"])})
        page = {"/": "/promo/index.html", "/history": "/promo/history.html", "/manage": "/promo/manage.html", "/choose-password": "/promo/choose-password.html", "/rules": "/promo/rules.html", "/material": "/promo/material.html"}.get(path)
        if page is None and path.startswith("/person/"): page = "/promo/index.html"
        if page is None and (path.startswith("/guestlist/") or path.startswith("/g/")): page = "/promo/guestlist.html"
        if page: self.path = page
        return super().do_GET()
    def do_POST(self):
        if self.path.startswith("/api/rsvp"):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0)) or 0) or b"{}")
            pid = body.get("person_id") or SNAP["people"][2]["id"]
            RSVP.setdefault(pid, {})[body.get("event_id")] = bool(body.get("coming"))
            return self.send_json({"ok": True, "coming": body.get("coming")})
        if self.path.startswith("/api/manage") or self.path.startswith("/api/edit") or self.path.startswith("/api/guestlist"):
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0)) or 0) or b"{}")
            # Preview only: show what a reset gives, and keep promo material in memory so the page can be tried.
            if body.get("action") == "lastname-passwords":
                import unicodedata, collections
                loose = lambda t: "".join(ch for ch in unicodedata.normalize("NFD", t) if unicodedata.category(ch) != "Mn").lower().replace(" ", "")
                act = [p for p in SNAP["people"] if p.get("active", True) is not False]
                cnt = collections.Counter(loose(p["name"].split()[-1]) for p in act)
                return self.send_json({"ok": True, "people": sorted([{"name": p["name"], "password": loose(p["name"]) if cnt[loose(p["name"].split()[-1])] > 1 else loose(p["name"].split()[-1])} for p in act], key=lambda x: x["name"])})
            if body.get("action") == "reset-password":
                name = next((p["name"] for p in SNAP["people"] if p["id"] == body.get("id")), "")
                return self.send_json({"ok": True, "name": name, "password": "preview-" + secrets.token_hex(3)})
            # Preview only: person changes, numbers and drag-and-drop are kept in memory until the server stops.
            people = SNAP["people"]
            person = next((p for p in people if p["id"] == (body.get("id") or body.get("person"))), None)
            if body.get("action") == "person-update" and person:
                for key in ("name", "number", "fb", "ig", "other", "notes", "mark"):
                    if key in body: person[key] = body[key]
                if "active" in body: person["active"] = bool(body["active"])
                return self.send_json({"ok": True})
            if body.get("action") == "cell" and person:
                import re
                value = str(body.get("value", "")).strip()
                total = sum(int(x) for x in re.findall(r"\d+", value))
                event = next((c for c in columns if c.get("id") == body.get("event")), {})
                need = int(event.get("minimum") or 0) if str(event.get("minimum") or "").isdigit() else 0
                color = "" if not re.search(r"\d", value) else "red" if total < 2 else "green" if need and total >= need else "none"
                person["cells"][body["event"]] = {"text": value, "color": color or "none"}
                return self.send_json({"ok": True})
            if body.get("action") == "person-place" and person:
                people.remove(person)
                target = next((i for i, p in enumerate(people) if p["id"] == body.get("before")), len(people))
                people.insert(target, person)
                return self.send_json({"ok": True})
            if body.get("action") in ("share", "unshare") and self.path.startswith("/api/guestlist"):
                for t in [t for t, e in SHARES.items() if e == body.get("event")]: del SHARES[t]
                if body["action"] == "share":
                    t = secrets.token_hex(7); SHARES[t] = body.get("event")
                    return self.send_json({"ok": True, "share": "http://127.0.0.1:8788/g/" + t})
                return self.send_json({"ok": True, "share": ""})
            if body.get("action") == "event-update" and "materials" not in body:
                event = next((c for c in columns if c.get("id") == body.get("id")), None)
                if event:
                    for key in ("name", "date_iso", "announced_iso", "minimum", "facebook_url", "title"):
                        if key in body: event[key] = body[key]
                    if body.get("date_iso"): event["date"] = body["date_iso"][8:10] + "." + body["date_iso"][5:7] + "."
                    if body.get("announced_iso"): event["announced"] = body["announced_iso"][8:10] + "." + body["announced_iso"][5:7] + "."
                    return self.send_json({"ok": True})
            if body.get("action") == "event-update" and "materials" in body:
                MATERIALS[body.get("id")] = [m for m in body["materials"] if str(m.get("url", "")).startswith("https://")]
                return self.send_json({"ok": True})
        self.send_json({"ok": False, "error": "Preview only: changes are not saved."}, 400)
    def log_message(self, *a): pass
    def end_headers(self):  # never let the browser keep an old copy while iterating
        self.send_header("Cache-Control", "no-store"); super().end_headers()
http.server.ThreadingHTTPServer(("127.0.0.1", 8788), H).serve_forever()
