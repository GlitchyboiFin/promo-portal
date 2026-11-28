// Shared helpers for the portal pages (window.Promo).
// External file (no inline scripts) so the Content-Security-Policy can stay script-src 'self'.
(function () {
  "use strict";
  var P = (window.Promo = {});

  // The portal's name (used in texts that are copied and sent to people) and time zone.
  // Keep TIME_ZONE the same as TIME_ZONE in lib/store.js.
  P.SITE_NAME = "Promo portal";
  P.TIME_ZONE = "Europe/Helsinki";

  // el("div", {class: "x", text: "hi", onclick: fn, href: "/"}, [children])
  P.el = function (tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === undefined || value === null || value === false) return;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.slice(0, 2) === "on") node.addEventListener(key.slice(2), value);
      else if (key in node && key !== "list" && key !== "form") node[key] = value;
      else node.setAttribute(key, value === true ? "" : value);
    });
    (children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.append(child);
    });
    return node;
  };

  // Small inline icons (built as DOM, so no inline markup or styles are needed).
  var ICONS = {
    instagram: { stroke: true, parts: [["rect", { x: 3, y: 3, width: 18, height: 18, rx: 5 }], ["circle", { cx: 12, cy: 12, r: 4 }], ["circle", { cx: 17.4, cy: 6.6, r: 0.6, fill: "currentColor" }]] },
    facebook: { parts: [["path", { d: "M14.5 3H12a4 4 0 0 0-4 4v3H5.5v3.6H8V21h3.7v-7.4h2.9l.5-3.6h-3.4V7.4c0-.6.4-1 1-1h1.8z" }]] },
    tiktok: { parts: [["path", { d: "M16.2 3c.3 2.3 1.7 3.8 3.8 4v3.3c-1.4 0-2.7-.4-3.8-1.1v6a5.8 5.8 0 1 1-5.8-5.8v3.4a2.5 2.5 0 1 0 2.4 2.5V3z" }]] },
    pen: { stroke: true, parts: [["path", { d: "M4 20h4L19 9l-4-4L4 16z" }], ["path", { d: "M13.5 6.5l4 4" }]] },
  };
  P.icon = function (name, cls) {
    var spec = ICONS[name];
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", "icon " + (cls || "i-" + name));
    if (spec.stroke) {
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
    } else {
      svg.setAttribute("fill", "currentColor");
    }
    spec.parts.forEach(function (part) {
      var node = document.createElementNS(NS, part[0]);
      Object.keys(part[1]).forEach(function (k) { node.setAttribute(k, part[1][k]); });
      svg.append(node);
    });
    return svg;
  };

  // JSON API call. Signed out -> /login; temporary password -> /choose-password; errors throw with .message.
  P.api = async function (path, options) {
    var opts = { credentials: "same-origin", headers: { Accept: "application/json" } };
    if (options && options.body !== undefined) {
      opts.method = options.method || "POST";
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(options.body);
    }
    // The page's first data may already be here (/api/boot, loaded in <head>); used once.
    var boot = window.promoBoot;
    var res = null;
    var data = null;
    if (boot && !opts.method && boot.url === path && boot.status) {
      window.promoBoot = null;
      res = { status: boot.status, ok: boot.status >= 200 && boot.status < 300 };
      data = boot.data;
    } else {
      res = await fetch(path, opts);
      try {
        data = await res.json();
      } catch (e) {
        data = null;
      }
    }
    if (res.status === 401) {
      location.href = "/login";
      throw new Error("Please sign in again.");
    }
    if (res.status === 403 && data && data.mustChangePassword) {
      location.href = "/choose-password";
      throw new Error("Choose your own password first.");
    }
    if (!res.ok) {
      var error = new Error((data && data.error) || "Something went wrong. Please try again.");
      error.data = data;
      throw error;
    }
    return data || {};
  };

  // Phone menu: the ☰ button opens and closes the link list.
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest(".menu-btn");
    var nav = document.querySelector(".site-header nav");
    if (!nav) return;
    if (btn) {
      var open = !nav.classList.contains("open");
      nav.classList.toggle("open", open);
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    } else if (!e.target.closest(".site-header nav")) {
      nav.classList.remove("open");
      var b = nav.querySelector(".menu-btn");
      if (b) b.setAttribute("aria-expanded", "false");
    }
  });

  // Page width: "narrow" (a member's own pages), "wide" (the team table) or normal. Set on <html> so the
  // early script and the page scripts agree.
  P.layout = function (kind) {
    var c = document.documentElement.classList;
    c.toggle("narrow", kind === "narrow");
    c.toggle("wide", kind === "wide");
  };

  // Shows the page once its content is drawn (promo-early.js keeps it hidden until then).
  P.ready = function () {
    document.documentElement.classList.remove("booting");
  };

  P.setNav = function (role) {
    var c = document.documentElement.classList;
    ["user", "admin", "owner"].forEach(function (r) { c.toggle("role-" + r, r === role); });
    try { localStorage.setItem("promoRole", role); } catch (e) { /* private mode */ }
    document.querySelectorAll("[data-roles]").forEach(function (item) {
      item.hidden = item.getAttribute("data-roles").split(" ").indexOf(role) === -1;
    });
    markCurrent();
  };

  // Mark the page you are on (the menu underlines it). Also run right away, before the page's data has
  // loaded, so the underline does not pop in late.
  function markCurrent() {
    var here = location.pathname.replace(/\/+$/, "") || "/";
    if (here.indexOf("/person/") === 0) here = "/";
    document.querySelectorAll(".site-header nav a").forEach(function (a) {
      var target = (a.getAttribute("href") || "").replace(/\/+$/, "") || "/";
      if (target === here) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }
  markCurrent();

  // Portal time, e.g. "27.11.2026 klo 21.40".
  P.time = function (iso) {
    if (!iso) return "";
    var date = new Date(iso);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleString("fi-FI", {
      timeZone: P.TIME_ZONE, day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
  };

  var COLORS = ["green", "red", "yellow", "magenta", "blue", "grey"];
  P.colorClass = function (color) {
    return "c-" + (COLORS.indexOf(color) === -1 ? "none" : color);
  };
  P.colorName = function (color) {
    return { green: "green", red: "red", yellow: "yellow", magenta: "pink", blue: "blue", grey: "grey" }[color] || "none";
  };

  P.notice = function (text, warn) {
    setTimeout(P.ready, 0);
    return P.el("div", { class: "notice" + (warn ? " warn" : "") }, [P.el("p", { text: text })]);
  };

  P.copy = function (text, button) {
    function done() {
      if (!button) return;
      var label = button.textContent;
      button.textContent = "Copied";
      setTimeout(function () {
        button.textContent = label;
      }, 1500);
    }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () {});
  };

  // A small Yes/No question. Resolves true (yes) or false (no). With required, Esc does not close it;
  // otherwise Esc counts as no.
  P.ask = function (question, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var answer = false;
      var dialog = P.el("dialog", { class: "editor ask" });
      function pick(v) { answer = v; dialog.close(); }
      var yes = P.el("button", { type: "button", class: "ask-btn yes " + (opts.tone || "go"), text: opts.yes || "Yes", onclick: function () { pick(true); } });
      var no = P.el("button", { type: "button", class: "ask-btn no", text: opts.no || "No", onclick: function () { pick(false); } });
      dialog.append(P.el("div", { class: "ask-body" }, [
        opts.icon ? P.el("div", { class: "ask-icon", text: opts.icon, "aria-hidden": "true" }) : null,
        P.el("p", { class: "ask-q", text: question }),
        opts.sub ? P.el("p", { class: "ask-sub", text: opts.sub }) : null,
        P.el("div", { class: "ask-actions" }, [yes, no]),
      ]));
      dialog.addEventListener("cancel", function (e) { if (opts.required) e.preventDefault(); });
      dialog.addEventListener("close", function () { dialog.remove(); resolve(answer); });
      document.body.append(dialog);
      dialog.showModal();
      yes.focus();
    });
  };

  // A small modal form. fields: [{name, label, value, type: "text"|"password"|"select"|"checkbox", options: [[value, label]]}]
  // actions: [{label, kind: "primary"|"secondary"|"danger", confirm: "question?", run: async (values) => {}}]
  // A run that resolves closes the dialog and calls onDone(); a run that throws shows its message.
  P.dialog = function (title, fields, actions, onDone) {
    var dialog = P.el("dialog", { class: "editor" });
    var error = P.el("p", { class: "form-error", hidden: true });
    var inputs = {};
    var body = [P.el("h2", { text: title })];
    var row = null;
    fields.forEach(function (f) {
      if (f.type === "heading") {
        row = null;
        body.push(P.el("p", { class: "field-heading", text: f.label }));
        return;
      }
      var input;
      if (f.type === "select") {
        input = P.el("select", { name: f.name }, (f.options || []).map(function (o) {
          return P.el("option", { value: o[0], text: o[1], selected: String(o[0]) === String(f.value) });
        }));
      } else if (f.type === "checkbox") {
        input = P.el("input", { type: "checkbox", name: f.name, checked: !!f.value });
      } else if (f.type === "textarea") {
        input = P.el("textarea", { name: f.name, rows: f.rows || 4, placeholder: f.placeholder, maxlength: f.maxlength });
        input.value = f.value || "";
      } else {
        input = P.el("input", {
          type: f.type || "text", name: f.name, value: f.value === undefined || f.value === null ? "" : String(f.value),
          autocomplete: "off", autocapitalize: "off", placeholder: f.placeholder, inputmode: f.inputmode, maxlength: f.maxlength,
        });
        input.spellcheck = false;
      }
      inputs[f.name] = input;
      var id = "f-" + f.name + "-" + Math.random().toString(36).slice(2, 7);
      input.id = id;
      var wrap = f.type === "checkbox"
        ? P.el("div", { class: "field checkbox" + (f.width ? " " + f.width : "") }, [P.el("label", { for: id }, [input, " " + f.label])])
        : P.el("div", { class: "field" + (f.width ? " " + f.width : "") }, [P.el("label", { for: id, text: f.label }), input, f.hint ? P.el("small", { class: "field-hint", text: f.hint }) : null]);
      if (f.row) {
        // Consecutive fields with the same row value share one line.
        if (!row || row.dataset.row !== String(f.row)) {
          row = P.el("div", { class: "field-row" + (f.row === "extra" ? " checks" : "") });
          row.dataset.row = String(f.row);
          body.push(row);
        }
        row.append(wrap);
      } else {
        row = null;
        body.push(wrap);
      }
    });
    body.push(error);
    var buttons = actions.map(function (a) {
      if (a === "spacer") return P.el("span", { class: "spacer" });
      return P.el("button", {
        type: "button",
        class: "btn small" + (a.kind === "secondary" ? " secondary" : a.kind === "danger" ? " danger" : ""),
        text: a.label, title: a.title || null,
        onclick: async function () {
          if (a.confirm && !window.confirm(a.confirm)) return;
          var values = {};
          Object.keys(inputs).forEach(function (k) {
            values[k] = inputs[k].type === "checkbox" ? inputs[k].checked : inputs[k].value;
          });
          setBusy(true);
          try {
            await a.run(values);
            dialog.close();
            if (onDone) onDone();
          } catch (e) {
            error.textContent = e.message;
            error.hidden = false;
          } finally {
            setBusy(false);
          }
        },
      });
    });
    buttons.push(P.el("button", { type: "button", class: "btn small secondary", text: "Cancel", onclick: function () { dialog.close(); } }));
    function setBusy(busy) {
      buttons.forEach(function (b) {
        if (b.tagName === "BUTTON") b.disabled = busy;
      });
    }
    var form = P.el("form", { onsubmit: function (e) { e.preventDefault(); var first = buttons.find(function (b) { return b.tagName === "BUTTON"; }); if (first) first.click(); } }, body.concat([P.el("div", { class: "dialog-actions" }, buttons)]));
    dialog.append(form);
    dialog.addEventListener("close", function () {
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    var firstInput = form.querySelector("input, select");
    if (firstInput) firstInput.focus();
    return dialog;
  };
})();
