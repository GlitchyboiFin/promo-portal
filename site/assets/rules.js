// The Rules page: rules and contacts. Everyone reads; owner/admins edit with a
// live preview. Simple formatting: "# Heading", "- bullet", blank line = new paragraph, links (https://…) become clickable.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var app = document.getElementById("app");
  var data = null;
  var page = "rules";
  var EMPTY_READ = "The rules will appear here soon.";
  var EMPTY_EDIT = "Nothing written yet. Write the rules on the left; this side shows how they will look.";

  function inline(text) {
    var out = [];
    var re = /(https?:\/\/[^\s<]+|[\w.+-]+@[\w-]+\.[\w.-]+)/g;
    var last = 0;
    var m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push(text.slice(last, m.index));
      var href = m[0].indexOf("@") > 0 && m[0].indexOf("http") !== 0 ? "mailto:" + m[0] : m[0];
      out.push(el("a", { href: href, target: href.indexOf("mailto:") === 0 ? null : "_blank", rel: "noopener", text: m[0] }));
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  // ["21:40", "27.11."] in the portal's time zone.
  function timeThenDate(iso) {
    var parts = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date(iso)).forEach(function (x) { parts[x.type] = x.value; });
    return [parts.hour + ":" + parts.minute, parts.day + "." + parts.month + "."];
  }

  function render(text) {
    var root = el("div", { class: "rules-text" });
    var list = null;
    var para = [];
    function flush() {
      if (para.length) root.append(el("p", {}, inline(para.join(" "))));
      para = [];
    }
    text.split("\n").forEach(function (raw) {
      var line = raw.trim();
      var h = line.match(/^(#{1,3})\s+(.*)$/);
      var b = line.match(/^[-*•]\s+(.*)$/);
      if (!line) { flush(); list = null; return; }
      if (h) { flush(); list = null; root.append(el(h[1].length === 1 ? "h2" : "h3", {}, inline(h[2]))); return; }
      if (b) { flush(); if (!list) { list = el("ul"); root.append(list); } list.append(el("li", {}, inline(b[1]))); return; }
      list = null;
      para.push(line);
    });
    flush();
    return root;
  }

  // Owner/admins always edit in place: the text on the left, how it looks on the right. Team members only read it.
  function show() {
    app.textContent = "";
    var stamp = data.updated_at ? timeThenDate(data.updated_at) : null;
    var stampEl = el("p", { class: "updated" }, stamp ? [el("em", { text: "Last updated:" }), " ", el("strong", { text: stamp[0] + " " + stamp[1] })] : []);
    var head = el("div", { class: "rules-head" }, [el("h1", { text: data.title }), stampEl]);
    var section = el("section", { class: "portal rules-view" }, [head]);
    if (!data.storage) {
      section.append(P.notice("This page is not available yet.", true));
      return app.append(section);
    }
    if (!data.canEdit) {
      if (data.text) section.append(render(data.text));
      else section.append(P.notice(EMPTY_READ));
      return app.append(section);
    }
    var area = el("textarea", { class: "rules-edit", rows: 22, spellcheck: true, "aria-label": data.title + " text" });
    area.value = data.text || "";
    var preview = el("div", { class: "rules-preview" });
    var error = el("p", { class: "form-error", hidden: true });
    var state = el("span", { class: "save-state", text: "" });
    var save = el("button", { type: "submit", class: "btn small", text: "Save", disabled: true });
    function refresh() {
      preview.textContent = "";
      preview.append(area.value.trim() ? render(area.value) : el("p", { class: "muted", text: EMPTY_EDIT }));
      var changed = area.value !== (data.text || "");
      save.disabled = !changed;
      state.textContent = changed ? "Unsaved changes" : "";
    }
    area.addEventListener("input", refresh);
    section.append(
      el("form", {
        class: "rules-form live",
        onsubmit: async function (e) {
          e.preventDefault();
          save.disabled = true;
          error.hidden = true;
          try {
            var r = await P.api("/api/rules?page=" + page, { body: { text: area.value } });
            data.text = r.text;
            data.updated_at = r.updated_at;
            show();
          } catch (err) {
            error.textContent = err.message;
            error.hidden = false;
            save.disabled = false;
          }
        },
      }, [
        el("div", { class: "rules-split" }, [
          el("div", { class: "rules-side" }, [el("p", { class: "side-label", text: "Text" }), area]),
          el("div", { class: "rules-side" }, [el("p", { class: "side-label", text: "How it looks" }), preview]),
        ]),
        el("div", { class: "format-help" }, [
          el("p", { text: "How to write it" }),
          el("ul", {}, [
            el("li", {}, [el("code", { text: "# Promo rules" }), " at the start of a line makes a heading"]),
            el("li", {}, [el("code", { text: "- Tag us in every post" }), " makes a bullet point"]),
            el("li", { text: "An empty line starts a new paragraph" }),
            el("li", { text: "Links and email addresses become clickable by themselves" }),
          ]),
        ]),
        error,
        el("div", { class: "dialog-actions" }, [save, state]),
      ])
    );
    app.append(section);
    refresh();
  }

  (async function load() {
    try {
      data = await P.api("/api/rules?page=" + page);
    } catch (e) {
      app.textContent = "";
      app.append(P.notice(e.message, true));
      return;
    }
    P.setNav(data.role);
    P.layout(data.role === "user" ? "narrow" : "");
    show();
    P.ready();
  })();
})();
