// Manage page (owner only): team passwords and the admin password and link.
// Generated passwords, links and keys are shown once here and are never stored in readable form.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var app = document.getElementById("app");
  var LOGIN = location.origin + "/login";

  function act(body) {
    return P.api("/api/manage", { body: body });
  }

  function secretBox(text, note, message) {
    var copyButton = el("button", { type: "button", class: "btn small", text: "Copy", onclick: function () { P.copy(text, copyButton); } });
    var parts = [el("code", { text: text }), copyButton];
    if (message) {
      var messageButton = el("button", { type: "button", class: "btn small secondary", text: "Copy message", onclick: function () { P.copy(message, messageButton); } });
      parts.push(messageButton);
    }
    return el("div", {}, [el("div", { class: "secret" }, parts), note ? el("p", { class: "updated", text: note }) : null]);
  }

  // "2026-11-27T21:46:00Z" -> ["23:46", "27.11."] in the portal's time zone.
  function timeThenDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return null;
    var parts = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(d).forEach(function (x) { parts[x.type] = x.value; });
    return [parts.hour + ":" + parts.minute, parts.day + "." + parts.month + "."];
  }

  var STATUS = { none: "No password", temporary: "Temporary", set: "Set by them" };

  async function render(flash) {
    var data;
    try {
      data = await P.api("/api/manage");
    } catch (e) {
      app.textContent = "";
      app.append(P.notice(e.message, true));
      return;
    }
    P.setNav("owner");
    requestAnimationFrame(P.ready);
    app.textContent = "";
    var section = el("section", { class: "portal manage" });
    app.append(section);
    if (!data.storage) {
      section.append(P.notice("Storage not connected yet: add the D1 database binding DB to the Pages project in Cloudflare, then redeploy (see README).", true));
      return;
    }
    var changed = data.updated_at ? timeThenDate(data.updated_at) : null;
    section.append(el("div", { class: "rules-head" }, [
      el("h1", { text: "Manage" }),
      el("p", { class: "updated" }, changed ? [el("em", { text: "Last updated:" }), " ", el("strong", { text: changed[0] + " " + changed[1] })] : ["No numbers yet"]),
    ]));

    // Team passwords
    var result = el("div", {});
    // Only the current team: people removed from the team cannot sign in anyway.
    var rows = data.people.filter(function (p) { return p.active; }).map(function (p) {
      var actions = el("td", { class: "actions" }, [
        el("button", {
          type: "button", class: "btn small" + (p.status === "none" ? "" : " secondary"),
          text: p.status === "none" ? "Create password" : "Reset password",
          onclick: async function (e) {
            if (p.status !== "none" && !window.confirm("Reset " + p.name + "'s password? They are signed out and must use the new temporary password.")) return;
            e.target.disabled = true;
            try {
              var r = await act({ action: "reset-password", id: p.id });
              await render({ person: p.id, name: r.name, password: r.password });
            } catch (err) {
              window.alert(err.message);
              e.target.disabled = false;
            }
          },
        }),
      ]);
      return el("tr", {}, [
        el("td", { text: p.number || "" }),
        el("td", { text: p.name }),
        el("td", {}, [el("span", { class: "status " + p.status, text: STATUS[p.status] || p.status })]),
        actions,
      ]);
    });
    // Everyone without a password: their last name (first + last name when a last name is shared).
    var noPassword = data.people.filter(function (p) { return p.active && p.status === "none"; }).length;
    var bulk = noPassword ? el("div", { class: "bulk-pw" }, [
      el("button", {
        type: "button", class: "btn small", text: "Give " + noPassword + " people their last name as password",
        onclick: async function (e) {
          if (!window.confirm("Give everyone without a password their last name as a temporary password?\n\nExample: Aino Virtanen signs in with  Virtanen  and then chooses her own password. Capitals and ä/ö do not matter. Two people with the same last name get first + last name (ainovirtanen).")) return;
          e.target.disabled = true;
          try {
            var r = await act({ action: "lastname-passwords" });
            await render({ bulk: r.people });
          } catch (err) {
            window.alert(err.message);
            e.target.disabled = false;
          }
        },
      }),
      el("span", { class: "muted", text: "They choose their own password when they first sign in." }),
    ]) : null;
    if (flash && flash.bulk) {
      var lines = flash.bulk.map(function (x) { return x.name + ": " + x.password; }).join("\n");
      var copyAll = el("button", { type: "button", class: "btn small", text: "Copy the list", onclick: function () { P.copy(P.SITE_NAME + " login: " + LOGIN + "\nYour first password is your last name (you choose your own right after).\n\n" + lines, copyAll); } });
      result.append(el("div", { class: "bulk-result" }, [
        el("p", { text: flash.bulk.length ? "These temporary passwords were given (shown only now):" : "Nobody needed a password." }),
        flash.bulk.length ? el("table", { class: "rows compact" }, [el("tbody", {}, flash.bulk.map(function (x) {
          return el("tr", {}, [el("td", { text: x.name }), el("td", {}, [el("code", { text: x.password })])]);
        }))]) : null,
        flash.bulk.length ? copyAll : null,
      ]));
    }
    if (flash && flash.password) {
      result.append(secretBox(
        flash.password,
        "Temporary password for " + flash.name + ". It is shown only now. They choose their own password when they first sign in.",
        "Your " + P.SITE_NAME + " login: " + LOGIN + "\nTemporary password: " + flash.password + "\nYou'll choose your own password after signing in."
      ));
    }
    section.append(el("div", { class: "panel" }, [
      el("h2", { text: "Team passwords" }),
      el("p", { text: "Create a temporary password and send it to the person. You never see the password they choose. Resetting signs them out." }),
      bulk,
      result,
      el("table", { class: "rows compact" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "#" }), el("th", { text: "Name" }), el("th", { text: "Status" }), el("th", {})])]),
        el("tbody", {}, rows),
      ]),
    ]));

    // Admins
    var adminResult = el("div", {});
    if (flash && flash.link) adminResult.append(secretBox(flash.link, "Anyone with this link gets admin access without a password. The previous link no longer works."));
    if (flash && flash.adminSaved) adminResult.append(el("p", { class: "updated", text: "Admin password saved. Admins who used the old password were signed out." }));
    var adminPassword = el("input", { type: "password", placeholder: "New admin password", autocomplete: "new-password" });
    section.append(el("div", { class: "panel" }, [
      el("h2", { text: "Admins" }),
      el("p", { text: "Admins see and edit the whole team and the history. Password: " + (data.admin.password ? "set" : "not set") + ". Admin link: " + (data.admin.link ? "active" : "none") + "." }),
      el("form", {
        class: "inline-form",
        onsubmit: async function (e) {
          e.preventDefault();
          try {
            await act({ action: "admin-password", password: adminPassword.value });
            await render({ adminSaved: true });
          } catch (err) {
            window.alert(err.message);
          }
        },
      }, [adminPassword, el("button", { type: "submit", class: "btn small", text: "Set admin password" })]),
      el("p", {}, []),
      el("button", {
        type: "button", class: "btn small secondary", text: data.admin.link ? "New admin link" : "Create admin link",
        onclick: async function () {
          if (data.admin.link && !window.confirm("Create a new admin link? The old link stops working and everyone who used it is signed out.")) return;
          try {
            var r = await act({ action: "admin-link" });
            await render({ link: r.link });
          } catch (err) {
            window.alert(err.message);
          }
        },
      }),
      data.admin.link ? el("button", {
        type: "button", class: "btn small danger", text: "Turn the admin link off",
        onclick: async function () {
          if (!window.confirm("Turn the admin link off? It stops working at once and everyone who came in through it is signed out.")) return;
          try { await act({ action: "admin-link-off" }); await render({ linkOff: true }); } catch (err) { window.alert(err.message); }
        },
      }) : null,
      flash && flash.linkOff ? el("p", { class: "updated", text: "The admin link is off. Make a new one when you need it." }) : null,
      adminResult,
    ]));

    if (flash) {
      var box = section.querySelector(".secret, .bulk-result");
      if (box) box.scrollIntoView({ block: "center" });
    }
  }

  render();
})();
