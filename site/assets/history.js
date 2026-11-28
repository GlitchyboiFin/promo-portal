// History page (owner and admins): the change log, newest first, 50 at a time, filterable by person and event.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var app = document.getElementById("app");
  var filter = { person: "", event: "" };
  var lastId = 0;
  var list, more, personSelect, eventSelect, clear;

  async function fetchPage(reset) {
    if (reset) lastId = 0;
    var query = new URLSearchParams();
    if (filter.person) query.set("person", filter.person);
    if (filter.event) query.set("event", filter.event);
    if (lastId) query.set("before", String(lastId));
    var data = await P.api("/api/history?" + query.toString());
    return data;
  }

  function setFilter(kind, id) {
    filter[kind] = id;
    personSelect.value = filter.person;
    eventSelect.value = filter.event;
    show(true);
  }

  var lastDay = "";

  // Date parts (portal time zone) of a timestamp.
  function parts(iso) {
    var out = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false })
      .formatToParts(new Date(iso)).forEach(function (x) { out[x.type] = x.value; });
    return out;
  }

  function lastUpdated(iso) {
    if (!iso) return el("p", { class: "updated", text: "No changes yet" });
    var p = parts(iso);
    return el("p", { class: "updated" }, [el("em", { text: "Last updated:" }), " ", el("strong", { text: p.hour + ":" + p.minute + "\u2002" + p.day + "." + p.month + "." })]);
  }

  function dayLabel(p) {
    var key = p.year + "-" + p.month + "-" + p.day;
    var today = parts(new Date().toISOString());
    var yest = parts(new Date(Date.now() - 864e5).toISOString());
    if (key === today.year + "-" + today.month + "-" + today.day) return "Today";
    if (key === yest.year + "-" + yest.month + "-" + yest.day) return "Yesterday";
    return p.weekday + " " + p.day + "." + p.month + "." + p.year;
  }

  // Splits a summary like "Person changed: Aino Virtanen: notes changed" into a short kind tag and the change
  // itself (the person's / event's name is dropped there because it has its own column).
  var COLOUR_WORDS = { yellow: "yellow", pink: "pink", magenta: "pink", green: "green", red: "red", blue: "blue", grey: "grey" };

  function split(r) {
    var text = String(r.summary || "").trim();
    // A number's colour mark: "Colour: Name · Event → yellow".
    var colour = text.match(/^Colour(?::.*)?\s*→\s*(.+)$/);
    if (colour) {
      var to = colour[1].trim().toLowerCase();
      return {
        tag: "Colour", cls: "k-other",
        text: to === "automatic" ? "Colour mark removed (back to automatic red / green)" : "Number marked " + (COLOUR_WORDS[to] || to) + " by hand",
      };
    }
    // A number typed in the table: "Name · Event: 3 → 5".
    var number = text.match(/^.+ · .+: (.*) → (.*)$/);
    if (number && r.person && r.event) {
      return { tag: "Posts", cls: "k-count", text: "Posts changed from " + number[1] + " to " + number[2] };
    }
    var at = text.indexOf(": ");
    var kind = at > 0 ? text.slice(0, at) : "";
    var rest = at > 0 ? text.slice(at + 2) : text;
    [r.person && r.person.name, r.event && r.event.name].forEach(function (name) {
      if (name && rest.indexOf(name + ": ") === 0) rest = rest.slice(name.length + 2);
    });
    var k = kind.toLowerCase();
    var tag = /person/.test(k) ? ["Person", "k-person"] : /event|year/.test(k) ? ["Event", "k-event"] : [kind || "Number", "k-other"];
    if (!kind && /→/.test(rest) && r.person && r.event) tag = ["Number", "k-other"];
    return { tag: tag[0], cls: tag[1], text: rest };
  }

  function nameButton(kind, item, cls) {
    if (!item) return el("span", { class: "h-none", text: "–" });
    return el("button", {
      type: "button", class: "chip " + cls, text: item.name,
      title: kind === "person" ? "Only " + item.name + "'s changes" : "Only changes to " + item.name,
      onclick: function () { setFilter(kind, item.id); },
    });
  }

  // One card per day: the date on top, the column names, then one row per change.
  var dayBody = null;
  function dayCard(p) {
    dayBody = el("tbody");
    list.append(el("section", { class: "h-card" }, [
      el("h2", { class: "h-day" }, [el("span", { text: dayLabel(p) }), el("span", { class: "h-date", text: p.day + "." + p.month + "." + p.year })]),
      el("table", { class: "history-table" }, [
        el("thead", {}, [el("tr", {}, ["Time", "Done by", "Person", "Event", "What changed"].map(function (h) { return el("th", { text: h }); }))]),
        dayBody,
      ]),
    ]));
  }

  function row(r) {
    var p = parts(r.at);
    var day = p.year + "-" + p.month + "-" + p.day;
    if (day !== lastDay) {
      lastDay = day;
      dayCard(p);
    }
    var c = split(r);
    dayBody.append(el("tr", { class: "h-row" }, [
      el("td", { class: "h-time", text: p.hour + ":" + p.minute }),
      el("td", { class: "h-who", text: r.who }),
      el("td", { class: "h-person" }, [nameButton("person", r.person, "")]),
      el("td", { class: "h-event" }, [nameButton("event", r.event, "ev")]),
      el("td", { class: "h-what" }, [el("span", { class: "h-kind " + c.cls, text: c.tag }), el("span", { class: "h-text", text: c.text })]),
    ]));
  }

  async function show(reset, first) {
    more.disabled = true;
    try {
      var data = first || (await fetchPage(reset));
      if (reset) { list.textContent = ""; lastDay = ""; }
      data.rows.forEach(row);
      clear.hidden = !filter.person && !filter.event;
      if (data.rows.length) lastId = data.rows[data.rows.length - 1].id;
      if (reset && !data.rows.length) list.append(el("p", { class: "h-empty", text: "No changes yet." }));
      more.hidden = !data.more;
    } catch (e) {
      list.append(el("p", { class: "form-error", text: e.message }));
    } finally {
      more.disabled = false;
    }
  }

  async function start() {
    var me;
    try {
      me = await P.api("/api/history");
      app.textContent = "";
    } catch (e) {
      app.textContent = "";
      app.append(P.notice(e.message, true));
      return;
    }
    P.setNav(me.role);
    if (me.storage === false) {
      P.ready();
      app.append(P.notice("Storage not connected yet.", true));
      return;
    }
    personSelect = el("select", { "aria-label": "Person", onchange: function (e) { setFilter("person", e.target.value); } },
      [el("option", { value: "", text: "All people" })].concat(me.people.map(function (p) {
        var gone = p.active === 0 || p.active === false;
        return el("option", { value: p.id, text: p.name + (gone ? " (removed)" : "") });
      })));
    eventSelect = el("select", { "aria-label": "Event", onchange: function (e) { setFilter("event", e.target.value); } },
      [el("option", { value: "", text: "All events" })].concat(me.events.map(function (ev) { return el("option", { value: ev.id, text: ev.name + (ev.kind === "year" ? " (year)" : "") }); })));
    list = el("div", { class: "h-days" });
    clear = el("button", { type: "button", class: "btn small secondary", text: "Clear filters", hidden: true, onclick: function () { filter = { person: "", event: "" }; personSelect.value = ""; eventSelect.value = ""; show(true); } });
    more = el("button", { type: "button", class: "btn small secondary", text: "Show older changes", hidden: true, onclick: function () { show(false); } });
    app.append(el("section", { class: "portal" }, [
      el("div", { class: "rules-head" }, [
        el("h1", { text: "History" }),
        lastUpdated(me.rows && me.rows[0] ? me.rows[0].at : null),
      ]),
      el("div", { class: "h-bar" }, [
        el("div", { class: "filters" }, [personSelect, eventSelect, clear]),
      ]),
      list,
      el("p", { class: "h-more" }, [more]),
    ]));
    var asked = new URLSearchParams(location.search).get("person");
    if (asked && me.people.some(function (p) { return p.id === asked; })) {
      filter.person = asked;
      personSelect.value = asked;
    }
    // The first answer already holds the newest changes: draw them at once (no empty page in between).
    await show(true, filter.person ? null : me);
    P.ready();
  }

  start();
})();
