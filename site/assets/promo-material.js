// Promo material page: one card per upcoming event with links to that event's material (pictures, videos,
// texts in Drive/Dropbox ...). Owner/admins add, name and remove links right on the card.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var cards = document.getElementById("cards");
  var me = null;
  var adding = null; // event id whose "Add material" form is open

  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  function dayBox(c) {
    if (!c.date_iso) return el("div", { class: "mat-date" }, [el("span", { class: "dm", text: c.date || "–" })]);
    var d = new Date(c.date_iso + "T12:00:00");
    return el("div", { class: "mat-date" }, [
      el("span", { class: "wd", text: WEEKDAYS[d.getDay()] }),
      el("span", { class: "dm", text: c.date_iso.slice(8, 10) + "." + c.date_iso.slice(5, 7) + "." }),
    ]);
  }

  function splitTitle(c) {
    var full = c.title || c.name;
    var at = full.indexOf(": ");
    return at > 0 ? [full.slice(0, at), full.slice(at + 2)] : [full, ""];
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ""); } catch (e) { return url; }
  }

  async function saveList(c, list) {
    await P.api("/api/edit", { body: { action: "event-update", id: c.id, materials: list } });
    await load();
  }

  function materialRow(c, m, i) {
    var list = c.materials || [];
    var row = el("li", { class: "mat-item" }, [
      el("a", { class: "mat-link", href: m.url, target: "_blank", rel: "noopener" }, [
        el("span", { class: "mat-label", text: m.label || hostOf(m.url) }),
        el("span", { class: "mat-host", text: hostOf(m.url) }),
        el("span", { class: "mat-arrow", text: "↗", "aria-hidden": "true" }),
      ]),
    ]);
    if (me.canEdit) {
      row.append(el("button", {
        type: "button", class: "mat-remove", text: "✕", title: "Remove " + (m.label || "this link"), "aria-label": "Remove " + (m.label || "this link"),
        onclick: async function (e) {
          if (!window.confirm("Remove " + (m.label || hostOf(m.url)) + " from " + c.name + "?")) return;
          e.target.disabled = true;
          try { await saveList(c, list.filter(function (_, j) { return j !== i; })); } catch (err) { window.alert(err.message); e.target.disabled = false; }
        },
      }));
    }
    return row;
  }

  function addForm(c) {
    var label = el("input", { type: "text", placeholder: "Name, e.g. Story pictures", "aria-label": "Material name", maxlength: 80 });
    var url = el("input", { type: "url", placeholder: "Link (https://…)", "aria-label": "Material link", spellcheck: false });
    var error = el("p", { class: "form-error", hidden: true });
    var add = el("button", { type: "submit", class: "btn small", text: "Add" });
    var form = el("form", {
      class: "mat-add",
      onsubmit: async function (e) {
        e.preventDefault();
        add.disabled = true;
        error.hidden = true;
        try {
          adding = null;
          await saveList(c, (c.materials || []).concat([{ label: label.value.trim(), url: url.value.trim() }]));
        } catch (err) {
          adding = c.id;
          error.textContent = err.message;
          error.hidden = false;
          add.disabled = false;
        }
      },
    }, [
      el("div", { class: "mat-add-row" }, [label, url]),
      error,
      el("div", { class: "mat-add-actions" }, [add, el("button", { type: "button", class: "btn small secondary", text: "Cancel", onclick: function () { adding = null; render(); } })]),
    ]);
    setTimeout(function () { label.focus(); }, 0);
    return form;
  }

  function card(c) {
    var t = splitTitle(c);
    var list = c.materials || [];
    var body = [
      el("header", { class: "mat-head" }, [
        dayBox(c),
        el("div", { class: "mat-name" }, [el("strong", { text: t[0] }), t[1] ? el("span", { class: "mat-sub", text: t[1] }) : null]),
      ]),
      list.length
        ? el("ul", { class: "mat-items" }, list.map(function (m, i) { return materialRow(c, m, i); }))
        : el("p", { class: "mat-none", text: "Materials coming soon." }),
    ];
    if (me.canEdit) {
      body.push(adding === c.id
        ? addForm(c)
        : el("button", { type: "button", class: "mat-add-btn", text: "+ Add material", onclick: function () { adding = c.id; render(); } }));
    }
    return el("li", { class: "mat-card" }, body);
  }

  // "Last updated: 23:46 27.11." in the portal's time zone, like every other page.
  function lastUpdated(iso) {
    if (!iso) return el("p", { class: "updated", text: "No numbers yet" });
    var p = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return el("p", { class: "updated" }, [el("em", { text: "Last updated:" }), " ", el("strong", { text: p.hour + ":" + p.minute + " " + p.day + "." + p.month + "." })]);
  }

  function render() {
    cards.textContent = "";
    var events = me.events.slice()
      .sort(function (a, b) { return (a.date_iso || "9999").localeCompare(b.date_iso || "9999"); });
    cards.append(el("section", { class: "portal material" }, [
      el("div", { class: "rules-head" }, [el("h1", { text: "Promo material" }), lastUpdated(me.updated_at)]),
      events.length
        ? el("ul", { class: "mat-list" }, events.map(card))
        : P.notice("No upcoming events right now."),
    ]));
  }

  async function load() {
    try {
      me = await P.api("/api/material");
    } catch (e) {
      cards.textContent = "";
      cards.append(P.notice(e.message, true));
      return;
    }
    P.setNav(me.role);
    P.layout("narrow");
    render();
    P.ready();
  }

  load();
})();
