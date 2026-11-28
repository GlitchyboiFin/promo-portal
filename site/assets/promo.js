// Promo portal: a team member's own numbers, or (owner/admins) the team table with editing.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var app = document.getElementById("app");
  var me = null;
  var editing = false;

  async function load() {
    try {
      me = await P.api("/api/me");
    } catch (e) {
      app.textContent = "";
      app.append(P.notice(e.message, true));
      return;
    }
    P.setNav(me.role);
    render();
    P.ready();
  }

  // Reload after an edit, keeping the table's scroll position.
  async function reload() {
    var scroller = document.querySelector(".table-scroll");
    var keep = scroller ? [scroller.scrollLeft, scroller.scrollTop] : null;
    var y = window.scrollY;
    await load();
    var again = document.querySelector(".table-scroll");
    if (keep && again) {
      again.scrollLeft = keep[0];
      again.scrollTop = keep[1];
    }
    window.scrollTo(0, y);
  }

  function render() {
    app.textContent = "";
    if (!me.storage) {
      app.append(P.notice(me.role === "owner"
        ? "Storage not connected yet: add the D1 database binding DB to the Pages project in Cloudflare, then redeploy (see README)."
        : "The numbers are not available yet.", true));
      return;
    }
    var match = location.pathname.match(/^\/person\/([^/]+)\/?$/);
    if (me.role === "user") {
      if (me.people[0]) renderPerson(me.people[0], false);
      else app.append(P.notice("Your numbers are not available yet."));
      return;
    }
    if (match) {
      var id = decodeURIComponent(match[1]);
      var person = me.people.find(function (p) { return p.id === id; });
      if (person) return renderPerson(person, true);
    }
    renderTeam();
  }

  // ---------- dates and links ----------

  // "2026-02-05" -> "05.02.2026"; falls back to the stored short text ("05.02.").
  function fullDate(iso, text) {
    if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso.slice(8, 10) + "." + iso.slice(5, 7) + "." + iso.slice(0, 4);
    return text || "";
  }

  function todayIso(offsetDays) {
    var d = new Date();
    d.setDate(d.getDate() + (offsetDays || 0));
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function instagramUrl(handle) {
    return "https://www.instagram.com/" + encodeURIComponent(handle) + "/";
  }

  function tiktokUrl(handle) {
    return "https://www.tiktok.com/@" + encodeURIComponent(handle);
  }

  function facebookUrl(handle) {
    return "https://www.facebook.com/" + encodeURIComponent(handle);
  }

  // ["21:40", "27.11."] in the portal's time zone.
  function timeThenDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var parts = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(d).forEach(function (x) { parts[x.type] = x.value; });
    return [parts.hour + ":" + parts.minute, parts.day + "." + parts.month + "."];
  }

  // ---------- one person (the team member's own view) ----------

  // Every event has a basic minimum (BASIC_MINIMUM, the same as in lib/store.js); the event's own number
  // ("minimum") is the threshold for event access. Colours come from the server.
  var BASIC_MINIMUM = 2;
  var MARK_LABEL = { yellow: "Marked by the team lead", magenta: "Marked by the team lead", blue: "Marked", grey: "Marked" };

  function postsOf(text) {
    return (String(text || "").match(/\d+/g) || []).reduce(function (sum, n) { return sum + Number(n); }, 0);
  }

  function stateOf(cell) {
    if (MARK_LABEL[cell.color]) return { key: cell.color, label: MARK_LABEL[cell.color] };
    if (cell.color === "green") return { key: "green", label: "Event access reached" };
    if (cell.color === "red" || postsOf(cell.text) < BASIC_MINIMUM) return { key: "red", label: "Under the minimum" };
    return { key: "none", label: "Minimum reached" };
  }

  // Events from the last 12 months: every current event, plus past events dated within a year.
  function visibleEvents() {
    var cutoff = todayIso(-365);
    return me.columns.filter(function (c) {
      if (c.kind !== "event") return false;
      if (!c.past) return true;
      return !!c.date_iso && c.date_iso >= cutoff;
    });
  }

  // Instagram / Facebook handle with a small edit box that opens right next to it.
  // Instagram / Facebook / TikTok as a chip: brand icon, @handle, a small pen that opens the edit box.
  var ICON_OF = { ig: "instagram", fb: "facebook", other: "tiktok" };
  function socialLink(p, key, label, urlFor) {
    var canEdit = me.role === "user" || me.canEdit;
    var wrap = el("span", { class: "social chip chip-" + key });
    function show() {
      wrap.textContent = "";
      var icon = P.icon(ICON_OF[key]);
      if (p[key]) wrap.append(el("a", { href: urlFor(p[key]), target: "_blank", rel: "noopener", title: label + " @" + p[key], "aria-label": label + " @" + p[key] }, [icon, el("span", { class: "handle", text: "@" + p[key] })]));
      else wrap.append(el("span", { class: "empty", title: "No " + label + " yet", "aria-label": "No " + label + " yet" }, [icon, el("span", { class: "handle", text: "-" })]));
      if (canEdit) wrap.append(el("button", { type: "button", class: "edit-btn", title: "Edit " + label, "aria-label": "Edit " + label, onclick: openBox }, [P.icon("pen")]));
    }
    function openBox(e) {
      e.stopPropagation();
      closeBoxes();
      var input = el("input", { type: "text", value: p[key] || "", placeholder: "username", autocomplete: "off", autocapitalize: "off", spellcheck: false, "aria-label": label + " username" });
      var error = el("p", { class: "form-error", hidden: true });
      var save = el("button", { type: "submit", class: "btn small", text: "Save" });
      var box = el("form", {
        class: "pop",
        onclick: function (ev) { ev.stopPropagation(); },
        onkeydown: function (ev) { if (ev.key === "Escape") closeBoxes(); },
        onsubmit: async function (ev) {
          ev.preventDefault();
          save.disabled = true;
          var body = {};
          body[key] = input.value;
          try {
            if (me.role === "user") {
              var r = await P.api("/api/profile", { body: body });
              p[key] = r[key];
            } else {
              body.action = "person-update";
              body.id = p.id;
              await P.api("/api/edit", { body: body });
              p[key] = input.value.trim().replace(/^@+/, "");
            }
            closeBoxes();
            show();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            save.disabled = false;
          }
        },
      }, [el("div", { class: "pop-row" }, [el("span", { class: "pop-at", text: "@" }), input, save]), error]);
      wrap.append(box);
      input.focus();
      input.select();
    }
    show();
    return wrap;
  }

  // The person's name as the page title; members (and editors) can correct it with the small pen.
  function nameHeading(p) {
    var h1 = el("h1", { class: "name-edit" });
    function show() {
      h1.textContent = "";
      h1.append(el("span", { text: p.name }));
      if (me.role === "user" || me.canEdit) h1.append(el("button", { type: "button", class: "edit-btn", title: "Change your name", "aria-label": "Change name", onclick: openBox }, [P.icon("pen")]));
    }
    function openBox(e) {
      e.stopPropagation();
      closeBoxes();
      var input = el("input", { type: "text", value: p.name, maxlength: 80, autocomplete: "name", "aria-label": "First and last name" });
      var error = el("p", { class: "form-error", hidden: true });
      var save = el("button", { type: "submit", class: "btn small", text: "Save" });
      var box = el("form", {
        class: "pop pop-name",
        onclick: function (ev) { ev.stopPropagation(); },
        onkeydown: function (ev) { if (ev.key === "Escape") closeBoxes(); },
        onsubmit: async function (ev) {
          ev.preventDefault();
          save.disabled = true;
          try {
            if (me.role === "user") {
              var r = await P.api("/api/profile", { body: { name: input.value } });
              p.name = r.name;
            } else {
              await P.api("/api/edit", { body: { action: "person-update", id: p.id, name: input.value } });
              p.name = input.value.trim();
            }
            closeBoxes();
            show();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            save.disabled = false;
          }
        },
      }, [el("p", { class: "pop-title" }, [el("strong", { text: "First and last name" })]), el("div", { class: "pop-row" }, [input, save]), error]);
      h1.append(box);
      input.focus();
      input.select();
    }
    show();
    return h1;
  }

  function closeBoxes() {
    document.querySelectorAll(".pop").forEach(function (b) { b.remove(); });
  }
  document.addEventListener("click", closeBoxes);

  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  // "Fri 27.11.2026" for the event day.
  function eventDay(c) {
    if (c.date_iso && /^\d{4}-\d{2}-\d{2}$/.test(c.date_iso)) {
      var d = new Date(c.date_iso + "T12:00:00Z");
      return WEEKDAYS[d.getUTCDay()] + " " + fullDate(c.date_iso);
    }
    return c.date || "";
  }

  // "Joining!" tick box on the left: plain when unticked, yellow when ticked before access is reached,
  // green when ticked and access is granted. Past events are read-only.
  // "Joining!" tick box. Not answered yet + access granted counts as joining (ticked by default); the member is
  // then asked to confirm (askGranted). Unticking asks "Are you sure…?" first.
  var toConfirm = [];
  function rsvpBox(c, p, granted) {
    p.coming = p.coming || {};
    if (c.past) return p.coming[c.id] === true ? el("span", { class: "went", text: "✓ Went" }) : el("span", { class: "went", "aria-hidden": "true" });
    var answered = typeof p.coming[c.id] === "boolean";
    var box = el("input", { type: "checkbox", checked: answered ? p.coming[c.id] : granted, "aria-label": "Joining " + (c.title || c.name) });
    var label = el("label", { class: "rsvp" + (granted ? " granted" : ""), title: "Tick if you are joining" }, [box, el("span", { text: "Joining!" })]);
    async function save(want) {
      box.checked = want;
      box.disabled = true;
      try {
        var body = { event_id: c.id, coming: want };
        if (me.role !== "user") body.person_id = p.id;
        await P.api("/api/rsvp", { body: body });
        p.coming[c.id] = want;
      } catch (err) {
        box.checked = !want;
        alert(err.message);
      } finally {
        box.disabled = false;
      }
    }
    box.addEventListener("click", function (e) { e.stopPropagation(); });
    box.addEventListener("change", async function () {
      var want = box.checked;
      if (!want) {
        box.checked = true;
        if (!(await P.ask("Are you sure you are not going to the event?", { icon: "🤔", sub: splitTitle(c)[0], yes: "Not going", no: "I'm going", tone: "stop" }))) return;
      }
      save(want);
    });
    if (granted && !answered && me.role === "user" && !wasAsked(p, c)) toConfirm.push({ name: splitTitle(c)[0], save: save, person: p, event: c });
    return label;
  }

  // Access granted to an event the member has not answered yet: ask, one event at a time.
  function askedKey(p, c) {
    return "promoAsked:" + p.id + ":" + c.id;
  }
  function wasAsked(p, c) {
    try { return localStorage.getItem(askedKey(p, c)) === "1"; } catch (e) { return false; }
  }

  async function askGranted() {
    var list = toConfirm;
    toConfirm = [];
    if (!list.length) return;
    // Let the page settle first, so the question does not pop up while it is still drawing.
    await new Promise(function (r) { setTimeout(r, 450); });
    for (var i = 0; i < list.length; i++) {
      try { localStorage.setItem(askedKey(list[i].person, list[i].event), "1"); } catch (e) { /* private mode */ }
      var yes = await P.ask("Are you coming to " + list[i].name + "?", { required: true, icon: "🎉", sub: "You got event access!", yes: "Yes, I'm coming", no: "No" });
      await list[i].save(yes);
    }
  }

  // The event day as a small box: weekday, day.month, year.
  function dateBox(c) {
    if (c.date_iso && /^\d{4}-\d{2}-\d{2}$/.test(c.date_iso)) {
      var d = new Date(c.date_iso + "T12:00:00Z");
      return el("div", { class: "datebox", "aria-label": "Event date " + eventDay(c) }, [
        el("span", { class: "wd", text: WEEKDAYS[d.getUTCDay()] }),
        el("span", { class: "dm", text: c.date_iso.slice(8, 10) + "." + c.date_iso.slice(5, 7) + "." }),
        el("span", { class: "yr", text: c.date_iso.slice(0, 4) }),
      ]);
    }
    return el("div", { class: "datebox" }, [el("span", { class: "dm", text: c.date || "–" })]);
  }

  // "Gunz for Hire (NL): 15th Anniversary Tour" ->["Gunz for Hire (NL)", "15th Anniversary Tour"].
  function splitTitle(c) {
    var full = c.title || c.name;
    var at = full.indexOf(": ");
    return at > 0 ? [full.slice(0, at), full.slice(at + 2)] : [full, ""];
  }

  // Short status on the right: how many more posts are needed, or what was reached.
  function whatsLeft(posts, access, key, past) {
    if (key === "yellow" || key === "magenta") return "Marked by the team lead";
    var need = access ? Number(access) - posts : 0;
    if (access && need <= 0) return "🎉 ACCESS GRANTED 🎉";
    if (past) return posts < BASIC_MINIMUM ? "Minimum not reached" : "Minimum reached";
    if (posts < BASIC_MINIMUM) return (BASIC_MINIMUM - posts) + " more to reach the minimum";
    return access ? need + " more for event access" : "Minimum reached";
  }

  // Posts towards event access as small segments (at most 10, so 30-post events stay readable).
  function progressBar(posts, access, key) {
    var total = Math.min(Number(access), 10);
    var filled = Math.min(total, Math.round((Math.min(posts, Number(access)) / Number(access)) * total));
    var bar = el("span", { class: "bar bar-" + key, "aria-hidden": "true" });
    for (var i = 0; i < total; i++) bar.append(el("i", { class: i < filled ? "on" : "" }));
    return bar;
  }

  // One tinted row per event: date, name (opens the Facebook event), subtitle, number and progress.
  function eventRow(c, p) {
    var cell = p.cells[c.id] || { text: "", color: "none" };
    var state = stateOf(cell);
    var posts = postsOf(cell.text);
    var published = me.role === "user" ? "" : fullDate(c.announced_iso, c.announced);
    var parts = splitTitle(c);
    var name = c.facebook_url
      ? el("a", { class: "ev-name", href: c.facebook_url, target: "_blank", rel: "noopener", text: parts[0], title: "Open the Facebook event" })
      : el("span", { class: "ev-name", text: parts[0] });
    var access = /^\d+$/.test(String(c.minimum || "")) && Number(c.minimum) > 0 ? c.minimum : "";
    var granted = hasAccess(c, cell);
    return el("li", { class: "ev s-" + state.key, title: state.label }, [
      rsvpBox(c, p, granted),
      dateBox(c),
      el("div", { class: "ev-text" }, [
        el("p", { class: "ev-title" }, [name]),
        parts[1] ? el("span", { class: "ev-sub", text: parts[1] }) : null,
        published ? el("span", { class: "ev-meta", text: "Event published " + published }) : null,
      ]),
      el("div", { class: "ev-num", "aria-label": posts + " posts" + (access ? " of " + access + " for event access" : "") + ". " + state.label }, [
        el("span", { class: "count" }, [el("span", { class: "num", text: cell.text || "0" }), access ? el("span", { class: "of", text: "/ " + access }) : null]),
        access ? progressBar(posts, access, state.key) : null,
      ]),
      granted
        ? el("span", { class: "ev-left granted", "aria-label": "Access granted" }, [
            el("span", { class: "party", text: "🎉", "aria-hidden": "true" }),
            el("span", { class: "words" }, [el("span", { text: "ACCESS" }), el("span", { text: "GRANTED" })]),
            el("span", { class: "party", text: "🎉", "aria-hidden": "true" }),
          ])
        : el("span", { class: "ev-left", text: whatsLeft(posts, access, state.key, c.past) }),
    ]);
  }

  function renderPerson(p, back) {
    toConfirm = [];
    P.layout("narrow");
    var section = el("section", { class: "portal person-view" });
    if (back) section.append(el("a", { class: "back", href: "/", text: "← Team" }));
    var events = visibleEvents();
    var byDate = function (a, b) { return (a.date_iso || "9999").localeCompare(b.date_iso || "9999"); };
    var current = events.filter(function (c) { return !c.past; }).sort(byDate);
    var past = events.filter(function (c) { return c.past; }).sort(function (a, b) { return byDate(b, a); });
    section.append(el("header", { class: "profile" }, [
      el("div", { class: "who" }, [
        nameHeading(p),
        el("div", { class: "socials" }, [
          socialLink(p, "ig", "Instagram", instagramUrl),
          socialLink(p, "fb", "Facebook", facebookUrl),
          socialLink(p, "other", "TikTok", tiktokUrl),
        ]),
      ]),
    ]));

    var list = el("section", { class: "events" }, [
      el("div", { class: "events-head" }, [
        el("h2", { text: "Upcoming events" }),
        me.updated_at
          ? el("span", { class: "updated" }, [el("em", { text: "Last updated:" }), " ", el("strong", { text: timeThenDate(me.updated_at)[0] + "\u2002" + timeThenDate(me.updated_at)[1] })])
          : el("span", { class: "updated", text: "No numbers yet" }),
      ]),
    ]);
    if (current.length) list.append(el("ul", { class: "ev-list" }, current.map(function (c) { return eventRow(c, p); })));
    else list.append(el("p", { class: "empty", text: "No upcoming events right now." }));
    if (past.length) {
      list.append(el("details", { class: "past-box" }, [
        el("summary", {}, [el("span", { text: "Past 12 months" })]),
        el("ul", { class: "ev-list past" }, past.map(function (c) { return eventRow(c, p); })),
      ]));
    }
    section.append(list);
    app.append(section);
    askGranted();
  }

  // ---------- team table (owner / admins) ----------

  var view = "now"; // "now" = upcoming + the latest past events, "all", or a calendar year like "2026"
  try { view = sessionStorage.getItem("adView") || "now"; } catch (e) { view = "now"; }
  function setView(next) {
    view = next;
    try { sessionStorage.setItem("adView", next); sessionStorage.removeItem("adScroll"); } catch (e) { /* private mode */ }
    render();
  }
  var recent = null; // recent changes for the side panel (loaded once per page view)

  function eventYear(c) {
    return c.date_iso ? c.date_iso.slice(0, 4) : "";
  }

  function yearsOf() {
    var years = {};
    me.columns.forEach(function (c) { if (c.kind === "event" && eventYear(c)) years[eventYear(c)] = true; });
    return Object.keys(years).sort().reverse();
  }

  function dayMonth(iso, text) {
    return iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.slice(8, 10) + "." + iso.slice(5, 7) + "." : text || "";
  }

  // Columns for the chosen view: upcoming events first, then past ones (the server marks events before
  // today as past). Each year's total sits at the left end of that year's events and counts every event
  // dated in that calendar year. A year with only upcoming events has no numbers yet, so it gets no total.
  // In "Now" the total of the latest year with numbers comes first, at the very left.
  function viewColumns() {
    // Newest first by event day. Upcoming events without a day go first, past ones without a day go last.
    function dayKey(c) { return c.date_iso || (c.past ? "0000" : "9999"); }
    var allEvents = me.columns.filter(function (c) { return c.kind === "event"; })
      .map(function (c, i) { return { c: c, i: i }; })
      .sort(function (a, b) { return dayKey(b.c).localeCompare(dayKey(a.c)) || a.i - b.i; })
      .map(function (x) { return x.c; });
    var pastSeen = 0;
    var v = view;
    var events = allEvents.filter(function (c) {
      if (v === "all") return true;
      if (v === "now") return !c.past || ++pastSeen <= NOW_PAST;
      return eventYear(c) === v;
    });
    var upcoming = events.filter(function (c) { return !c.past; });
    var past = events.filter(function (c) { return c.past; });
    var counted = {};
    allEvents.forEach(function (c) { if (c.past && eventYear(c)) counted[eventYear(c)] = true; });
    var done = {};
    function total(y) {
      done[y] = true;
      return { kind: "total", id: "total-" + y, name: y, members: allEvents.filter(function (c) { return eventYear(c) === y; }).map(function (c) { return c.id; }) };
    }
    var cols = [];
    if (v === "now") {
      var latest = Object.keys(counted).sort().reverse()[0];
      if (latest) cols.push(total(latest));
    }
    upcoming.concat(past).forEach(function (c, i) {
      if (i === upcoming.length && i > 0) cols.push({ kind: "pastbar" });
      var y = eventYear(c);
      if (y && counted[y] && !done[y]) cols.push(total(y));
      cols.push(c);
    });
    return cols;
  }

  // Event access = posts reached the event's own number.
  // Access = the cell's ads (digit sum) reach the event's number. Same rule as the server (hasAccess in
  // lib/store.js) and the guest list; colours marked by hand do not change it.
  function hasAccess(c, cell) {
    var need = Number(c.minimum);
    return need > 0 && /\d/.test(String(cell.text || "")) && postsOf(cell.text) >= need;
  }

  // Joining = the person ticked "Joining!" on their own page (with or without access yet), or has access and
  // has not answered (access counts as coming until they say no).
  // Past events: only the people who said they were joining count (nobody is assumed).
  function isComing(p, c, cell) {
    if (c.kind !== "event") return false;
    var answer = p.coming && p.coming[c.id];
    if (c.past) return answer === true;
    return answer === true || (answer === undefined && hasAccess(c, cell));
  }

  var NUM_W = 34;
  var filter = null; // null or {kind: "joining", id, name, past}
  var showRemoved = false; // true = the table lists the people removed from the team (their numbers are kept)
  var nameTimer = null;
  var jumpTarget = null; // {person, event}: after drawing, scroll to that cell

  // Removed people: find the last event they had ads in, open the year it is in (if needed) and scroll to it.
  function jumpToLastPost(p) {
    var best = null;
    me.columns.forEach(function (c) {
      if (c.kind !== "event") return;
      var cell = p.cells[c.id];
      if (!cell || !/[1-9]/.test(cell.text || "")) return;
      if (!best || (c.date_iso || "") > (best.date_iso || "")) best = c;
    });
    if (!best) return toast(p.name + " has no ads in the table");
    jumpTarget = { person: p.id, event: best.id };
    var shown = document.querySelector('td.n[data-cell="' + p.id + "|" + best.id + '"]');
    if (shown) return scrollToJump();
    setView(eventYear(best) || "all");
  }
  function scrollToJump() {
    if (!jumpTarget) return;
    var td = document.querySelector('td.n[data-cell="' + jumpTarget.person + "|" + jumpTarget.event + '"]');
    jumpTarget = null;
    if (!td) return;
    var scroller = td.closest(".grid-scroll");
    var sticky = 0;
    td.parentNode.querySelectorAll("th.nm").forEach(function (th) { sticky = th.getBoundingClientRect().right - scroller.getBoundingClientRect().left; });
    scroller.scrollLeft += td.getBoundingClientRect().left - scroller.getBoundingClientRect().left - sticky - 40;
    td.scrollIntoView({ block: "nearest" });
    td.classList.add("jump-flash");
    setTimeout(function () { td.classList.remove("jump-flash"); }, 1600);
  }

  function stickAt(node, left) {
    node.style.left = left + "px";
    return node;
  }

  function joiners(c) {
    return me.people.filter(function (p) {
      return p.active !== false && isComing(p, c, p.cells[c.id] || { text: "", color: "none" });
    });
  }

  // Small change box for Instagram / Facebook / TikTok, opened at the mouse.
  function socialPopover(p, key, label, x, y) {
    closeBoxes();
    var input = el("input", { type: "text", value: p[key] || "", placeholder: "username", autocomplete: "off", autocapitalize: "off", spellcheck: false, "aria-label": label + " username" });
    var error = el("p", { class: "form-error", hidden: true });
    var save = el("button", { type: "submit", class: "btn small", text: "Save" });
    var box = el("form", {
      class: "pop floating",
      onclick: function (e) { e.stopPropagation(); },
      onkeydown: function (e) { if (e.key === "Escape") closeBoxes(); },
      onsubmit: async function (e) {
        e.preventDefault();
        save.disabled = true;
        var body = { action: "person-update", id: p.id };
        body[key] = input.value.trim().replace(/^@+/, "");
        try {
          await edit(body);
          closeBoxes();
          reload();
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          save.disabled = false;
        }
      },
    }, [
      el("p", { class: "pop-title" }, [el("strong", { text: label }), " · " + p.name]),
      el("div", { class: "pop-row" }, [el("span", { class: "pop-at", text: "@" }), input, save]),
      error,
    ]);
    document.body.append(box);
    box.style.left = Math.max(8, Math.min(x - 20, window.innerWidth - 340)) + "px";
    box.style.top = Math.max(8, Math.min(y + 12, window.innerHeight - 130)) + "px";
    input.focus();
    input.select();
  }

  // Instagram / Facebook / TikTok as tiny brand icons. Click opens the profile; right-click changes it.
  function socialCell(p, key, label, icon, cls, urlFor) {
    var handle = p[key];
    var td = el("td", { class: "si " + cls + (handle ? "" : " none") });
    if (handle) {
      td.append(el("a", { href: urlFor(handle), target: "_blank", rel: "noopener", title: label + " @" + handle + (me.canEdit ? " · right-click to change" : ""), "aria-label": label + " @" + handle }, [P.icon(icon)]));
    } else {
      td.append(el("span", { title: "No " + label + (me.canEdit ? " · click to add" : "") }, [P.icon(icon)]));
      if (me.canEdit) td.addEventListener("click", function (e) { e.stopPropagation(); socialPopover(p, key, label, e.clientX, e.clientY); });
    }
    if (me.canEdit) td.addEventListener("contextmenu", function (e) { e.preventDefault(); e.stopPropagation(); socialPopover(p, key, label, e.clientX, e.clientY); });
    return td;
  }

  function legend() {
    return el("div", { class: "legend" }, [
      el("span", {}, [el("i", { class: "c-red" }), "Under the minimum"]),
      el("span", {}, [el("i", { class: "c-none" }), "Minimum reached"]),
      el("span", {}, [el("i", { class: "c-green" }), "Event access reached"]),
      el("span", {}, [el("b", { class: "join-dot" }), "Joining"]),
      el("span", {}, [el("b", { class: "join-dot short" }), "Joining, no access yet"]),
      el("span", { class: "legend-gap" }),
      el("span", {}, [el("i", { class: "name-flag" }), "Yellow name = keep an eye on them"]),
    ]);
  }

  // View picker: Now · one year (left half = next year, right half = previous year) · All
  function viewPicker() {
    var years = yearsOf(); // newest first
    function tab(value, label, title) {
      return el("button", { type: "button", text: label, title: title || null, "aria-pressed": view === value ? "true" : "false", onclick: function () { setView(value); } });
    }
    var thisYear = todayIso().slice(0, 4);
    var shown = years.indexOf(view) !== -1 ? view : years.indexOf(thisYear) !== -1 ? thisYear : years[0];
    var at = years.indexOf(shown);
    var newer = years[at - 1];
    var older = years[at + 1];
    var items = [tab("now", "Now", "Upcoming events and the " + NOW_PAST + " latest past events")];
    if (shown) {
      var yearBtn = el("button", {
        type: "button", class: "year-btn", "aria-pressed": view === shown ? "true" : "false",
        title: "Click the left side for " + (newer || "–") + ", the right side for " + (older || "–"),
        "aria-label": "Year " + shown,
      }, [
        el("span", { class: "yb-side left" + (newer ? "" : " off"), text: newer || "" }),
        el("span", { class: "yb-year", text: shown }),
        el("span", { class: "yb-side right" + (older ? "" : " off"), text: older || "" }),
      ]);
      yearBtn.addEventListener("click", function (e) {
        if (view !== shown) return setView(shown);
        var box = yearBtn.getBoundingClientRect();
        var target = e.clientX < box.left + box.width / 2 ? newer : older;
        if (target) setView(target);
      });
      items.push(yearBtn);
    }
    items.push(tab("all", "All", "Every event, all years"));
    return el("div", { class: "tabs", role: "group", "aria-label": "Which events" }, items);
  }

  function setFilter(next) {
    var same = filter && next && filter.kind === next.kind && (filter.key || filter.id) === (next.key || next.id);
    filter = same ? null : next;
    render();
  }

  // Search (Ctrl+F on the team page): show only the people whose name, number or handles match.
  var search = "";

  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  }

  function matchesSearch(p) {
    var words = norm(search).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    var hay = norm([p.name, p.number, p.ig, p.fb, p.other].join(" "));
    return words.every(function (w) { return hay.indexOf(w) !== -1; });
  }

  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "f" || e.key === "F")) {
      var box = document.querySelector(".team-search input");
      if (!box || document.querySelector("dialog[open]")) return; // elsewhere: the browser's own search
      e.preventDefault();
      box.focus();
      box.select();
    }
  });

  var NOW_PAST = 12; // "Now" shows the upcoming events and this many latest past events
  var EVENT_NAME_MAX = 8; // short event names: every column is the same width

  function searchIcon() {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "search-icon");
    var c = document.createElementNS(ns, "circle");
    c.setAttribute("cx", "11"); c.setAttribute("cy", "11"); c.setAttribute("r", "6.5");
    var l = document.createElementNS(ns, "path");
    l.setAttribute("d", "M16 16l4.5 4.5");
    svg.append(c, l);
    return svg;
  }

  // Hover text for an event: full name, event day, published, ads required.
  function eventTip(c) {
    return [
      c.title || c.name,
      c.date_iso || c.date ? "Event: " + fullDate(c.date_iso, c.date) : "",
      c.announced_iso || c.announced ? "Published: " + fullDate(c.announced_iso, c.announced) : "",
      c.minimum ? "Ads required: " + c.minimum : "",
    ].filter(Boolean).join("\n");
  }

  // Phones (<= 700 px wide) get a simple Ad history: each name and the current events' numbers, nothing else.
  var phoneQuery = window.matchMedia("(max-width: 700px)");
  phoneQuery.addEventListener("change", function () { if (me && document.querySelector(".portal.admin")) render(); });

  function renderTeam() {
    P.layout("wide");
    var phone = phoneQuery.matches;
    editing = !!me.canEdit; // editing is always on for the owner and admins
    var section = el("section", { class: "portal admin" + (editing ? " editing" : "") + (phone ? " phone" : "") });
    var removedCount = me.people.filter(function (p) { return p.active === false; }).length;
    if (phone) showRemoved = false;
    var team = me.people.filter(function (p) { return showRemoved ? p.active === false : p.active !== false; });
    if (showRemoved) team.sort(function (a, b) { return (b.removed_at || "").localeCompare(a.removed_at || ""); });
    var cols = phone ? viewColumns().filter(function (c) { return c.kind === "event" && !c.past; }) : viewColumns();
    var numLeft = 0;
    var nameLeft = phone ? 0 : numLeft + NUM_W;

    // Filter: the people joining one event.
    var people = team;
    var filterText = "";
    if (filter && filter.kind === "joining") {
      var ids = joiners({ id: filter.id, kind: "event", past: !!filter.past }).map(function (p) { return p.id; });
      people = team.filter(function (p) { return ids.indexOf(p.id) !== -1; });
      filterText = (filter.past ? "Joined " : "Joining ") + filter.name;
    }

    // Top bar.
    var stamp = me.updated_at ? timeThenDate(me.updated_at) : null;
    var left = el("div", { class: "admin-left" }, [
      el("div", { class: "admin-title" }, [
        el("h1", { text: showRemoved ? "Removed people" : "Ad history", title: showRemoved ? "Their numbers stay here. Open a name to restore them or to see their full history." : null }),
      ]),
      filter ? el("button", { type: "button", class: "filter-chip", title: "Show everyone", onclick: function () { setFilter(null); } }, [
        el("span", { text: filterText }), el("span", { class: "n", text: String(people.length) }), el("span", { class: "x", text: "✕", "aria-hidden": "true" }),
      ]) : null,
    ]);
    var searchInput = el("input", {
      type: "search", value: search, placeholder: "Search people", autocomplete: "off", spellcheck: false, "aria-label": "Search people",
      oninput: function () { search = searchInput.value; applySearch(); },
      onkeydown: function (e) {
        if (e.key === "Escape") { search = ""; searchInput.value = ""; applySearch(); searchInput.blur(); }
        if (e.key === "Enter") { var first = rows.find(function (r) { return !r.tr.classList.contains("gone"); }); if (first) first.tr.scrollIntoView({ block: "nearest" }); }
      },
    });
    var removedBtn = removedCount ? el("button", {
      type: "button", class: "removed-toggle" + (showRemoved ? " on" : ""), "aria-pressed": showRemoved ? "true" : "false",
      title: showRemoved ? "Back to the team" : "Show the people removed from the team, with all their numbers",
      onclick: function () { showRemoved = !showRemoved; filter = null; render(); },
    }, [showRemoved ? "← Team" : "Removed"]) : null;
    var right = el("div", { class: "admin-right" }, [viewPicker()]);
    left.insertBefore(el("label", { class: "team-search" }, [searchIcon(), searchInput]), left.children[1] || null);
    var top = el("div", { class: "admin-top" }, [left, right]);
    if (me.canEdit) {
      right.append(
        el("button", { class: "btn small secondary", type: "button", text: "Add person", onclick: function () { personDialog(null); } }),
        el("button", { class: "btn small secondary", type: "button", text: "Add event", onclick: function () { eventDialog(null); } })
      );
    }
    if (removedBtn) right.append(removedBtn); // rarest, so last
    section.append(top);

    // Header: event, date, published, ads required, joining (no row labels on the left).
    var headRows = [0, 1, 2, 3, 4].map(function () { return el("tr"); });
    var r1 = headRows[0], r2 = headRows[1], r3 = headRows[2], r4 = headRows[3], r5 = headRows[4];
    r1.className = "r-event"; r2.className = "r-date"; r3.className = "r-pub"; r4.className = "r-min"; r5.className = "r-join";
    r1.append(stickAt(el("th", { class: "corner", colspan: phone ? 1 : 2, rowspan: 3 }, [
      el("p", { class: "admin-updated" }, stamp ? [el("em", { text: "Last updated:" }), el("strong", { text: stamp[0] + "\u2002" + stamp[1] })] : ["No numbers yet"]),
    ]), 0));
    if (!phone) {
      r4.append(stickAt(el("th", { class: "num" }), numLeft));
      r5.append(stickAt(el("th", { class: "num", text: "#" }), numLeft));
    }
    r4.append(stickAt(el("th", { class: "nm lbl" }), nameLeft));
    r5.append(stickAt(el("th", { class: "nm lbl" }, [el("span", { class: "lbl-left", text: "Name" })]), nameLeft));
    if (!phone) r1.append(el("th", { class: "si-head", colspan: 3, rowspan: 5 }));

    cols.forEach(function (c) {
      if (c.kind === "pastbar") {
        r1.append(el("th", { class: "pastbar", rowspan: 5, title: "Past events from here on" }, [el("span", { text: "Past" })]));
        return;
      }
      if (c.kind === "total") {
        r1.append(el("th", { class: "yr", rowspan: 5, title: "Total: all posts for events in " + c.name }, [
          el("span", { class: "yr-year", text: c.name }), el("span", { class: "yr-lbl", text: "total" }),
        ]));
        return;
      }
      var pastCls = c.past ? "is-past" : "up";
      var tip = eventTip(c) + (me.canEdit ? "\n\nClick to change · double-click the name for the guest list, the date for Facebook · right-click for the full editor" : "");
      var th = el("th", { class: "ev-h " + pastCls, title: tip }, [el("span", { text: c.name })]);
      function eventField(cell, key, opts) {
        if (!me.canEdit) return cell;
        cell.classList.add("editable");
        var timer = null;
        if (opts.dbl) {
          cell.addEventListener("dblclick", function (e) {
            e.preventDefault();
            clearTimeout(timer);
            timer = null;
            opts.dbl();
          });
        }
        cell.addEventListener("click", function (e) {
          if (e.ctrlKey || e.metaKey || e.target.closest(".inline-input")) return;
          clearTimeout(timer);
          if (opts.dbl && e.detail > 1) return;
          timer = setTimeout(function () { timer = null; open(); }, opts.dbl ? 260 : 0);
        });
        function open() {
          var isDate = opts.type === "date";
          inlineEdit(cell, {
            value: isDate ? (c[key] ? fullDate(c[key]) : "") : c[key] || "", maxlength: isDate ? 10 : opts.maxlength,
            inputmode: isDate ? "decimal" : opts.inputmode, label: c.name + " " + opts.label, cls: "head-input",
            save: function (v, old) {
              if (isDate) {
                v = typedDate(v, c[key]);
                if (v === null) return Promise.reject(new Error("Write the date like 06.02.2027"));
                old = c[key] || "";
              }
              var body = { action: "event-update", id: c.id }; body[key] = v;
              var back = { action: "event-update", id: c.id }; back[key] = old;
              remember(c.name + " " + opts.label + " " + (old || "–") + " → " + (v || "–"), [back]);
              return edit(body);
            },
          });
        }
        cell.addEventListener("contextmenu", function (e) { e.preventDefault(); eventDialog(c); });
        return cell;
      }
      th.addEventListener("click", function (e) {
        if (c.facebook_url && (!me.canEdit || e.ctrlKey || e.metaKey)) return window.open(c.facebook_url, "_blank", "noopener");
      });
      eventField(th, "name", { label: "name", maxlength: EVENT_NAME_MAX, dbl: function () { window.open("/guestlist/" + encodeURIComponent(c.id), "_blank"); } });
      r1.append(th);
      r2.append(eventField(el("th", { class: pastCls, title: tip, text: dayMonth(c.date_iso, c.date) }), "date_iso", { label: "event day", type: "date", dbl: function () { if (c.facebook_url) window.open(c.facebook_url, "_blank", "noopener"); else alert("No Facebook link for " + c.name + " yet. Right-click the event to add it."); } }));
      r3.append(eventField(el("th", { class: pastCls, title: tip, text: dayMonth(c.announced_iso, c.announced) }), "announced_iso", { label: "published", type: "date" }));
      r4.append(eventField(el("th", { class: pastCls, title: tip }, [el("span", { class: "acc" + (c.minimum ? "" : " empty"), text: c.minimum || "–" })]), "minimum", { label: "ads required", maxlength: 3, inputmode: "numeric" }));
      if (c.past) {
        var went = joiners(c).length;
        var onPast = filter && filter.kind === "joining" && filter.id === c.id;
        r5.append(el("th", { class: pastCls }, [el("button", {
          type: "button", class: "join-btn past" + (went ? "" : " zero") + (onPast ? " on" : ""),
          title: went + " joined " + (c.title || c.name) + (onPast ? " · click to show everyone" : " · click to see who"),
          onclick: function () { setFilter({ kind: "joining", id: c.id, name: c.name, past: true }); },
        }, [el("span", { class: "dot", "aria-hidden": "true" }), String(went)])]));
      } else {
        var going = joiners(c);
        var n = going.length;
        var short = going.filter(function (p) { return !hasAccess(c, p.cells[c.id] || { text: "", color: "none" }); }).length;
        var on = filter && filter.kind === "joining" && filter.id === c.id;
        r5.append(el("th", { class: pastCls }, [el("button", {
          type: "button", class: "join-btn" + (n ? "" : " zero") + (short ? " short" : "") + (on ? " on" : ""),
          title: n + " joining " + (c.title || c.name) + (short ? " · " + short + " of them without " + (c.minimum || "the") + " ads yet" : "") + (on ? " · click to show everyone" : " · click to see who"),
          onclick: function () { setFilter({ kind: "joining", id: c.id, name: c.name }); },
        }, [el("span", { class: "dot", "aria-hidden": "true" }), String(n)])]));
      }
    });

    // One row per person. Every team member always gets a row; filters and search only collapse rows
    // (visibility: collapse), so the columns and the table never change size.
    var rows = team.map(function (p, rowIndex) {
      var tr = el("tr");
      var num = stickAt(el("td", { class: "num", text: p.number || "" }), numLeft);
      if (me.canEdit) num.addEventListener("click", function () {
        inlineEdit(num, {
          value: p.number, maxlength: 4, inputmode: "numeric", label: p.name + " number", cls: "num-input",
          save: function (v, old) { remember(p.name + " # " + (old || "–") + " → " + (v || "–"), [{ action: "person-update", id: p.id, number: old }]); return edit({ action: "person-update", id: p.id, number: v }); },
        });
      });
      var noteLines = String(p.notes || "").split("\n").filter(Boolean);
      var noteText = noteLines.map(function (n) { return "• " + n; }).join("\n");
      var nameCell = stickAt(el("th", { class: "nm" + (p.mark === "yellow" ? " flag" : ""), scope: "row" }, [
        el("a", {
          href: "/person/" + encodeURIComponent(p.id),
          text: p.name,
          title: (noteText ? noteText + "\n\n" : "") + (me.canEdit ? "Click to change · Ctrl+click opens " + p.name + "'s own view · Shift+click copies their upcoming ads (Shift+click more names to add them)" : "Open " + p.name + "'s own view"),
          ondblclick: function (e) {
            if (!showRemoved) return;
            e.preventDefault();
            clearTimeout(nameTimer);
            jumpToLastPost(p);
          },
          onmousedown: function (e) { if (e.shiftKey) e.preventDefault(); }, // no text selection on Shift+click
          onclick: function (e) {
            if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
              // Shift+click: add (or take off) this person in the copy list; the list is copied right away.
              e.preventDefault();
              toggleCopy(p, e.currentTarget.closest("tr"));
              return;
            }
            if (!me.canEdit || e.ctrlKey || e.metaKey || e.button === 1) return;
            e.preventDefault();
            var host = e.currentTarget.parentNode;
            clearTimeout(nameTimer);
            if (showRemoved) {
              if (e.detail > 1) return;
              nameTimer = setTimeout(function () { renameInline(host); }, 260);
              return;
            }
            renameInline(host);
          },
          oncontextmenu: function (e) { if (me.canEdit) { e.preventDefault(); personDialog(p); } },
        }),
        noteLines.length ? el("span", { class: "note-ind", title: noteText, text: String(noteLines.length) }) : null,
      ]), nameLeft);
      function renameInline(host) {
            inlineEdit(host, {
              value: p.name, maxlength: 80, label: "Name", cls: "name-input",
              save: function (v, old) { remember("renamed " + old + " → " + v, [{ action: "person-update", id: p.id, name: old }]); return edit({ action: "person-update", id: p.id, name: v }); },
            });
      }
      if (phone) tr.append(nameCell);
      else tr.append(num, nameCell,
        socialCell(p, "ig", "Instagram", "instagram", "ig", instagramUrl),
        socialCell(p, "fb", "Facebook", "facebook", "fb", facebookUrl),
        socialCell(p, "other", "TikTok", "tiktok", "tt", tiktokUrl));
      cols.forEach(function (c) {
        if (c.kind === "pastbar") return tr.append(el("td", { class: "pastbar", "aria-hidden": "true" }));
        if (c.kind === "total") {
          var sum = 0;
          var any = false;
          c.members.forEach(function (id) {
            var x = p.cells[id];
            if (x && /\d/.test(x.text)) { any = true; sum += postsOf(x.text); }
          });
          return tr.append(el("td", { class: "yr", text: any ? String(sum) : "" }));
        }
        var cell = p.cells[c.id] || { text: "", color: "none" };
        var coming = isComing(p, c, cell);
        var td = el("td", {
          class: "n " + P.colorClass(cell.color) + (coming ? " coming" : "") + (c.past ? " is-past" : " up"),
          "data-cell": p.id + "|" + c.id,
          title: p.name + " · " + (cell.text || "no posts") + (coming ? " · joining" : "") + "\n" + eventTip(c),
        }, [cell.text, coming ? el("b", { class: "join-dot" + (c.past ? " went" : hasAccess(c, cell) ? "" : " short"), "aria-label": c.past ? "joined" : hasAccess(c, cell) ? "joining" : "joining without access yet" }) : null]);
        if (me.canEdit) td.addEventListener("click", function () { editCell(td, p, c, cell); });
        tr.append(td);
      });
      return { p: p, tr: tr, inFilter: people.indexOf(p) !== -1 };
    });

    var noMatch = el("tr", { class: "no-match gone" }, [el("td", { colspan: 999, text: "Nobody here." })]);
    var table = el("table", { class: "grid" }, [el("thead", {}, headRows), el("tbody", {}, rows.map(function (r) { return r.tr; }).concat([noMatch]))]);
    var countEl = el("span", { class: "count" });
    section.append(el("div", { class: "table-scroll grid-scroll" }, [table]));
    // Phones: the colour key is folded away; tap to open it.
    section.append(el("div", { class: "grid-foot" }, [phone
      ? el("details", { class: "legend-fold", ontoggle: function () { window.dispatchEvent(new Event("resize")); } }, [el("summary", { text: "What the colours mean" }), legend()])
      : legend()]));
    function applySearch() {
      var shown = 0;
      rows.forEach(function (r) {
        var show = r.inFilter && matchesSearch(r.p);
        r.tr.classList.toggle("gone", !show);
        if (show) shown++;
      });
      noMatch.classList.toggle("gone", shown > 0);
      var narrowed = filter || search.trim();
      countEl.textContent = shown + (narrowed ? " of " + team.length : "") + " people";
    }
    applySearch();
    if (me.canEdit && !showRemoved) enableDrag(table, rows);
    var scroller = table.closest(".grid-scroll") || section.querySelector(".grid-scroll");
    enablePan(scroller);
    restoreScroll(scroller);
    fitToScreen(scroller);
    pastLabels(scroller);
    copyCols = cols;
    copyList = copyList.filter(function (id) { return team.some(function (x) { return x.id === id; }); });
    rows.forEach(function (r) { if (copyList.indexOf(r.p.id) !== -1) r.tr.classList.add("copy-pick"); });
    if (jumpTarget) requestAnimationFrame(function () { requestAnimationFrame(scrollToJump); });

    app.append(section);
  }

  // ---------- moving around the table ----------

  // The page itself never scrolls: the table box takes exactly the height that is left on the screen
  // (only the table scrolls). Re-measured when the window size changes.
  var fitHandler = null;
  function fitToScreen(scroller) {
    if (!scroller) return;
    function fit() {
      if (!document.body.contains(scroller)) return;
      // Phones: the events share the width next to the names, at most 5 on screen (swipe for more);
      // with fewer than 5 upcoming events they stretch so the screen is always full.
      var table = scroller.querySelector("table.grid");
      if (table && scroller.closest(".phone")) {
        var events = table.querySelectorAll("thead tr.r-event th.ev-h").length;
        var nameW = 104;
        var w = Math.floor((scroller.clientWidth - nameW) / Math.max(1, Math.min(events, 5)));
        table.style.setProperty("--evw", Math.max(44, w) + "px");
      }
      var doc = document.documentElement;
      scroller.style.height = "";
      var extra = doc.scrollHeight - doc.clientHeight; // how much the page is too tall
      var h = scroller.getBoundingClientRect().height - Math.max(extra, 0) - 2;
      if (extra < 0) h = scroller.getBoundingClientRect().height - extra - 2; // also grow into empty space
      scroller.style.height = Math.max(240, Math.floor(h)) + "px";
      // Editors on a computer: the rows get just low enough that the whole team fits without scrolling
      // down (26px tall at most, 16px at least).
      if (table && !scroller.closest(".phone") && me.canEdit) {
        table.style.removeProperty("--rowh");
        var shown = Array.prototype.filter.call(table.tBodies[0].rows, function (r) { return r.offsetHeight > 0; }).length;
        var headH = table.tHead ? table.tHead.getBoundingClientRect().height : 0;
        var room = scroller.clientHeight - headH - 1;
        if (shown && table.offsetHeight > scroller.clientHeight) {
          table.style.setProperty("--rowh", Math.max(16, Math.min(26, Math.floor(room / shown))) + "px");
        }
      }
      pinHeader(table);
      scroller.dispatchEvent(new Event("scroll"));
    }
    requestAnimationFrame(fit);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { requestAnimationFrame(fit); });
    if (fitHandler) window.removeEventListener("resize", fitHandler);
    fitHandler = function () { requestAnimationFrame(fit); };
    window.addEventListener("resize", fitHandler);
  }

  // The header rows stick at exactly the height of the rows above them (measured, not guessed), so
  // nothing in the header shifts by a pixel when the table scrolls.
  function pinHeader(table) {
    if (!table || !table.tHead) return;
    var rows = table.tHead.rows;
    if (!rows.length) return;
    var scroller = table.closest(".grid-scroll");
    var keep = scroller ? scroller.scrollTop : 0;
    if (scroller) scroller.scrollTop = 0; // measure the rows where they naturally sit
    var base = rows[0].getBoundingClientRect().top;
    var tops = [];
    for (var i = 0; i < rows.length; i++) tops.push(rows[i].getBoundingClientRect().top - base);
    for (i = 0; i < rows.length; i++) {
      for (var j = 0; j < rows[i].cells.length; j++) rows[i].cells[j].style.top = tops[i] + "px";
    }
    if (scroller) scroller.scrollTop = keep;
  }

  // Shift+click names: each picked person's upcoming events and ad counts go to the clipboard,
  // people in table order with an empty line between them. Esc (or a click elsewhere) clears the picks.
  var copyList = [];
  var copyCols = [];
  function toggleCopy(p, tr) {
    var i = copyList.indexOf(p.id);
    if (i === -1) copyList.push(p.id); else copyList.splice(i, 1);
    if (tr) tr.classList.toggle("copy-pick", i === -1);
    if (!copyList.length) return toast("Copy list cleared");
    var upcoming = copyCols.filter(function (c) { return c.kind === "event" && !c.past; });
    var picked = me.people.filter(function (x) { return copyList.indexOf(x.id) !== -1; });
    var text = picked.map(function (x) {
      return [x.name].concat(upcoming.map(function (c) {
        var cell = x.cells[c.id];
        return "\u2022 " + c.name + ": " + (cell ? postsOf(cell.text) : 0);
      })).join("\n");
    }).join("\n\n");
    P.copy(text);
    toast(picked.length === 1 ? "Copied " + picked[0].name + "'s upcoming ads" : "Copied " + picked.length + " people's upcoming ads");
  }
  function clearCopy() {
    if (!copyList.length) return;
    copyList = [];
    document.querySelectorAll("tr.copy-pick").forEach(function (r) { r.classList.remove("copy-pick"); });
  }
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") clearCopy(); });
  document.addEventListener("click", function (e) { if (!e.shiftKey) clearCopy(); });

  // The "PAST" words on the past bar stay where they are while the table scrolls up and down
  // (one layer over the bar that only moves along with sideways scrolling).
  var pastResize = null;
  function pastLabels(scroller) {
    if (!scroller) return;
    var th = scroller.querySelector("thead th.pastbar");
    if (!th) return;
    var layer = el("div", { class: "past-layer", "aria-hidden": "true" });
    scroller.append(layer);
    function place() {
      if (!document.body.contains(layer)) return;
      var head = scroller.querySelector("thead");
      var headH = head ? head.getBoundingClientRect().height : 0;
      // Only as tall as the rows there are (when zoomed out, the table can be shorter than its box).
      var table = scroller.querySelector("table.grid");
      var h = Math.min(scroller.clientHeight, table ? table.offsetHeight - scroller.scrollTop : 0) - headH;
      if (h < 30) { layer.textContent = ""; return; }
      var n = Math.max(1, Math.round(h / 220));
      if (layer.childNodes.length !== n) {
        layer.textContent = "";
        for (var i = 0; i < n; i++) layer.append(el("span", { text: "Past" }));
      }
      layer.style.left = th.offsetLeft + "px";
      layer.style.width = th.offsetWidth + "px";
      layer.style.top = scroller.scrollTop + headH + "px";
      layer.style.height = h + "px";
    }
    requestAnimationFrame(place);
    scroller.addEventListener("scroll", place, { passive: true });
    // One resize listener for the page: a redrawn table replaces the previous one's.
    if (pastResize) window.removeEventListener("resize", pastResize);
    pastResize = function () { requestAnimationFrame(place); };
    window.addEventListener("resize", pastResize);
  }

  // Put the table back where it was scrolled before a reload; remember it while scrolling.
  function restoreScroll(scroller) {
    if (!scroller) return;
    try {
      var saved = JSON.parse(sessionStorage.getItem("adScroll") || "null");
      // The table is put on the page right after this, so scroll once it is there.
      if (saved) requestAnimationFrame(function () { scroller.scrollLeft = saved[0]; scroller.scrollTop = saved[1]; });
    } catch (e) { /* ignore */ }
    var timer = null;
    scroller.addEventListener("scroll", function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        try { sessionStorage.setItem("adScroll", JSON.stringify([scroller.scrollLeft, scroller.scrollTop])); } catch (e) { /* private mode */ }
      }, 150);
    });
  }

  // Grab and pull: press the left mouse button anywhere in the table (not on a name) and drag to scroll
  // in any direction. A press that does not move still works as a normal click.
  function enablePan(scroller) {
    if (!scroller) return;
    scroller.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || e.pointerType === "touch") return;
      if (e.target.closest("th.nm, input, button, select, textarea, a, .cell-input")) return;
      var x0 = e.clientX, y0 = e.clientY, left0 = scroller.scrollLeft, top0 = scroller.scrollTop;
      var panning = false;
      function move(ev) {
        var dx = ev.clientX - x0, dy = ev.clientY - y0;
        if (!panning && Math.abs(dx) + Math.abs(dy) < 6) return;
        if (!panning) { panning = true; scroller.classList.add("panning"); }
        ev.preventDefault();
        scroller.scrollLeft = left0 - dx;
        scroller.scrollTop = top0 - dy;
      }
      function up() {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
        if (!panning) return;
        scroller.classList.remove("panning");
        // The click at the end of a pull must not open a number for editing.
        var stop = function (ev) { ev.preventDefault(); ev.stopPropagation(); scroller.removeEventListener("click", stop, true); };
        scroller.addEventListener("click", stop, true);
        setTimeout(function () { scroller.removeEventListener("click", stop, true); }, 0);
      }
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
    });
  }

  // ---------- editing in the table ----------

  // Click a number: it turns into a small input in the same cell. Enter or clicking away saves, Esc cancels,
  // Tab saves and moves to the next number on the right.
  function editCell(td, p, c, cell) {
    if (td.querySelector("input")) return;
    var before = cell.text || "";
    var input = el("input", { type: "text", class: "cell-input", value: before, inputmode: "numeric", "aria-label": p.name + " · " + c.name, spellcheck: false });
    td.classList.add("editing-cell");
    td.append(input);
    input.focus();
    input.select();
    var done = false;
    function restore() {
      td.classList.remove("editing-cell");
      input.remove();
    }
    async function finish(save, next) {
      if (done) return;
      done = true;
      var value = input.value.trim();
      if (!save || value === before) {
        restore();
        if (next) next.click();
        return;
      }
      input.disabled = true;
      try {
        await edit({ action: "cell", person: p.id, event: c.id, value: value });
        remember(p.name + " · " + c.name + " " + (before || "empty") + " → " + (value || "empty"), [{ action: "cell", person: p.id, event: c.id, value: before }]);
        await reload();
        if (next) {
          var again = document.querySelector('td.n[data-cell="' + next.getAttribute("data-cell") + '"]');
          if (again) again.click();
        }
      } catch (err) {
        alert(err.message);
        restore();
      }
    }
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
      if (e.key === "Tab") {
        e.preventDefault();
        var cells = Array.prototype.slice.call(td.parentNode.querySelectorAll("td.n"));
        var next = cells[cells.indexOf(td) + (e.shiftKey ? -1 : 1)];
        finish(true, next || null);
      }
    });
    input.addEventListener("blur", function () { finish(true); });
    input.addEventListener("click", function (e) { e.stopPropagation(); });
  }

  // Hold the left mouse button on a name for ~0.35 s, then drag the person up or down; let go to drop.
  function enableDrag(table, rows) {
    var body = table.tBodies[0];
    rows.forEach(function (r) {
      var handle = r.tr.querySelector("th.nm");
      if (!handle) return;
      handle.addEventListener("pointerdown", function (e) {
        if (e.button !== 0) return;
        var startY = e.clientY;
        var timer = setTimeout(begin, 350);
        function cancel(ev) {
          if (ev && ev.type === "pointermove" && Math.abs(ev.clientY - startY) < 6) return;
          clearTimeout(timer);
          document.removeEventListener("pointermove", cancel);
          document.removeEventListener("pointerup", cancel);
        }
        document.addEventListener("pointermove", cancel);
        document.addEventListener("pointerup", cancel);
        function begin() {
          cancel();
          var target = null;
          var after = false;
          r.tr.classList.add("dragging");
          document.body.classList.add("drag-on");
          function move(ev) {
            ev.preventDefault();
            var under = document.elementFromPoint(ev.clientX, ev.clientY);
            var tr = under && under.closest ? under.closest("tr") : null;
            body.querySelectorAll(".drop-before, .drop-after").forEach(function (x) { x.classList.remove("drop-before", "drop-after"); });
            if (!tr || tr.parentNode !== body || tr === r.tr || tr.classList.contains("gone") || tr.classList.contains("no-match")) { target = null; return; }
            var box = tr.getBoundingClientRect();
            after = ev.clientY > box.top + box.height / 2;
            target = tr;
            tr.classList.add(after ? "drop-after" : "drop-before");
            var scroller = table.closest(".grid-scroll");
            var sb = scroller.getBoundingClientRect();
            if (ev.clientY < sb.top + 150) scroller.scrollTop -= 12;
            if (ev.clientY > sb.bottom - 30) scroller.scrollTop += 12;
          }
          async function drop() {
            document.removeEventListener("pointermove", move);
            document.removeEventListener("pointerup", drop);
            r.tr.classList.remove("dragging");
            document.body.classList.remove("drag-on");
            body.querySelectorAll(".drop-before, .drop-after").forEach(function (x) { x.classList.remove("drop-before", "drop-after"); });
            // The click that ends a drag must not open the person's editor.
            var stop = function (ev) { ev.preventDefault(); ev.stopPropagation(); handle.removeEventListener("click", stop, true); };
            handle.addEventListener("click", stop, true);
            setTimeout(function () { handle.removeEventListener("click", stop, true); }, 0);
            if (!target) return;
            var order = rows.map(function (x) { return x.tr; });
            var i = order.indexOf(target) + (after ? 1 : 0);
            var beforeRow = null;
            for (var j = i; j < order.length; j++) {
              if (order[j] !== r.tr) { beforeRow = order[j]; break; }
            }
            var beforeId = beforeRow ? rows[order.indexOf(beforeRow)].p.id : "";
            var origIndex = order.indexOf(r.tr);
            var origNext = rows[origIndex + 1] ? rows[origIndex + 1].p.id : "";
            if (beforeRow) body.insertBefore(r.tr, beforeRow); else body.insertBefore(r.tr, body.querySelector(".no-match"));
            remember(r.p.name + " moved", [{ action: "person-place", id: r.p.id, before: origNext }]);
            try { await edit({ action: "person-place", id: r.p.id, before: beforeId }); reload(); } catch (err) { alert(err.message); reload(); }
          }
          document.addEventListener("pointermove", move);
          document.addEventListener("pointerup", drop);
        }
      });
    });
  }

  // ---------- editing dialogs ----------

  function edit(body) {
    recent = null;
    return P.api("/api/edit", { body: body });
  }

  // Ctrl+Z takes back the last change made on this page (each change remembers how to put things back).
  var undoStack = [];
  function remember(label, revert) {
    undoStack.push({ label: label, revert: revert });
    if (undoStack.length > 50) undoStack.shift();
  }
  function toast(text) {
    var old = document.querySelector(".toast");
    if (old) old.remove();
    var t = el("div", { class: "toast", text: text });
    document.body.append(t);
    setTimeout(function () { t.classList.add("out"); }, 2200);
    setTimeout(function () { t.remove(); }, 2700);
  }
  document.addEventListener("keydown", async function (e) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || (e.key !== "z" && e.key !== "Z")) return;
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return; // the field's own undo
    if (document.querySelector("dialog[open]") || !document.querySelector(".portal.admin")) return;
    e.preventDefault();
    var last = undoStack.pop();
    if (!last) return toast("Nothing to undo");
    try {
      for (var i = 0; i < last.revert.length; i++) await edit(last.revert[i]);
      toast("Undone: " + last.label);
      reload();
    } catch (err) {
      alert(err.message);
    }
  });

  // "6.2.2027", "06.02." or "6.2" -> "2027-02-06" (a missing year: the old date's year, else this year). "" clears it.
  function typedDate(text, oldIso) {
    var t = String(text || "").trim();
    if (!t) return "";
    var m = t.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-]?(\d{2,4})?$/);
    if (!m) return null;
    var y = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : (oldIso ? oldIso.slice(0, 4) : todayIso().slice(0, 4));
    var d = Number(m[1]), mo = Number(m[2]);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    return y + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0");
  }

  // Click a value in the table header or a name: it turns into an input right there.
  // Enter or clicking away saves, Esc cancels. `save(value)` returns a promise.
  function inlineEdit(host, opts) {
    if (host.querySelector("input.inline-input")) return;
    var before = opts.value == null ? "" : String(opts.value);
    var input = el("input", {
      type: opts.type || "text", class: "inline-input" + (opts.cls ? " " + opts.cls : ""), value: before,
      maxlength: opts.maxlength, inputmode: opts.inputmode, spellcheck: false, "aria-label": opts.label || "Edit",
    });
    host.classList.add("inline-editing");
    host.append(input);
    input.focus();
    if (input.select) try { input.select(); } catch (e) { /* date inputs */ }
    var done = false;
    function restore() {
      host.classList.remove("inline-editing");
      input.remove();
    }
    async function finish(save) {
      if (done) return;
      done = true;
      var value = input.value.trim();
      if (!save || value === before) return restore();
      input.disabled = true;
      try {
        await opts.save(value, before);
        reload();
      } catch (err) {
        alert(err.message);
        restore();
      }
    }
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });
    ["click", "pointerdown", "mousedown"].forEach(function (k) { input.addEventListener(k, function (e) { e.stopPropagation(); }); });
  }

  function eventDialog(c) {
    var isNew = !c;
    var fields = [];
    // The full name comes from the Facebook event, so it is not asked here (an existing one is kept).
    fields.push(
      { name: "name", label: "Short name", value: c ? c.name : "", maxlength: EVENT_NAME_MAX, placeholder: "8 letters", row: "top", width: "ev-name" },
      { name: "minimum", label: "Ads required", value: c ? c.minimum : "", inputmode: "numeric", maxlength: 3, row: "top", width: "ev-min" },
      { name: "facebook_url", label: "Facebook event link", type: "url", value: c ? c.facebook_url : "", placeholder: "https://www.facebook.com/events/…", row: "top", width: "ev-link" },
      { name: "title", label: "Full name (what team members see)", value: c ? c.title || "" : "", maxlength: 120, placeholder: "e.g. Summer Night Festival 2027", row: "title" },
      { name: "date_iso", label: "Event day", type: "date", value: c ? c.date_iso : "", row: "dates" },
      { name: "announced_iso", label: "Published", type: "date", value: c ? c.announced_iso : "", row: "dates" }
    );
    function fieldsOf(v) {
      return { name: v.name.trim().slice(0, EVENT_NAME_MAX), date_iso: v.date_iso, announced_iso: v.announced_iso, minimum: v.minimum, facebook_url: v.facebook_url, title: v.title.trim() };
    }
    var actions = [{
      label: isNew ? "Add" : "Save", kind: "primary",
      run: function (v) {
        var body = fieldsOf(v);
        if (isNew) {
          body.action = "event-add";
          body.kind = "event";
        } else {
          body.action = "event-update";
          body.id = c.id;
        }
        return edit(body);
      },
    }];
    if (!isNew) {
      actions.push(
        "spacer",
        { label: "Delete", kind: "danger", confirm: "Delete " + c.name + " and all its numbers? The history keeps a copy.", run: function () { return edit({ action: "event-delete", id: c.id }); } }
      );
    }
    P.dialog(isNew ? "Add event" : "Event: " + c.name, fields, actions, reload);
    var openedEv = document.querySelector("dialog.editor[open]");
    if (openedEv) openedEv.classList.add("event-editor");
  }

  function personDialog(p) {
    var isNew = !p;
    var fields = [];
    fields.push({ name: "name", label: "Name", value: p ? p.name : "", row: "id" });
    if (!isNew) fields.push({ name: "number", label: "#", value: p.number, row: "id", width: "narrow", maxlength: 4, inputmode: "numeric" });
    fields.push({ name: "mark", label: "Keep an eye on them", type: "checkbox", value: !!(p && p.mark === "yellow"), row: "id", width: "mark" });
    fields.push(
      { name: "ig", label: "Instagram", value: p ? p.ig : "", placeholder: "username", row: "social" },
      { name: "fb", label: "Facebook", value: p ? p.fb : "", placeholder: "username", row: "social" },
      { name: "other", label: "TikTok", value: p ? p.other : "", placeholder: "username", row: "social" },
    );
    fields.push(
      { name: "notes", label: "Notes", type: "textarea", rows: 4, value: p ? p.notes || "" : "", placeholder: "One note per line, e.g.\nMissed the last two events\nPosts only stories", maxlength: 2000,
        hint: "Each line is a bullet point. Only the owner and admins see these." }
    );
    function bodyOf(v) {
      return {
        number: v.number || (p ? p.number : ""), name: v.name, ig: v.ig.trim().replace(/^@+/, ""), fb: v.fb.trim().replace(/^@+/, ""), other: v.other.trim().replace(/^@+/, ""),
        notes: v.notes, mark: v.mark ? "yellow" : "",
      };
    }
    var actions = [{
      label: isNew ? "Add" : "Save", kind: "primary",
      run: function (v) {
        var body = bodyOf(v);
        if (isNew) body.action = "person-add";
        else {
          body.action = "person-update";
          body.id = p.id;
          remember("changes to " + p.name, [{ action: "person-update", id: p.id, name: p.name, number: p.number, ig: p.ig, fb: p.fb, other: p.other, notes: p.notes || "", mark: p.mark || "" }]);
        }
        return edit(body);
      },
    }];
    if (!isNew) {
      actions.push(
        { label: "History", title: "Every change to " + p.name + ", even after removal", kind: "secondary", run: function () { location.href = "/history?person=" + encodeURIComponent(p.id); return new Promise(function () {}); } },
        "spacer",
        p.active === false
          ? { label: "Restore to the team", kind: "secondary", run: function () { recent = null; return edit({ action: "person-update", id: p.id, active: true }); } }
          : { label: "Remove from the team", kind: "danger", confirm: "Remove " + p.name + " from the team? They can no longer sign in. Their numbers stay, and you can restore them.", run: function () { recent = null; return edit({ action: "person-update", id: p.id, active: false }); } }
      );
    }
    P.dialog(isNew ? "Add person" : p.name, fields, actions, reload);
    var opened = document.querySelector("dialog.editor[open]");
    if (opened) opened.classList.add("person-editor");
  }

  load();
})();
