// Guest list of one event, always live: the team members who said they are joining (or have access and have
// not said no) AND reached the event's number of ads. One ad short = not on it.
//   /guestlist/<event id>  owner and admins: also make / copy / turn off a share link
//   /g/<token>             anyone with the link, read-only (names only), no sign-in
// Print it, or download it as a Word file made on the spot. Refreshes itself every minute.
(function () {
  "use strict";
  var P = window.Promo;
  var el = P.el;
  var app = document.getElementById("app");
  var path = location.pathname;
  var shared = path.indexOf("/g/") === 0;
  var key = decodeURIComponent(path.split("/")[2] || "");
  var data = null;
  if (shared) { var navLi = document.querySelector(".gl-nav li"); if (navLi) navLi.remove(); }

  var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function longDate(ev) {
    if (!ev.date_iso) return ev.date || "";
    var d = new Date(ev.date_iso + "T12:00:00");
    return WEEKDAYS[d.getDay()] + " " + ev.date_iso.slice(8, 10) + "." + ev.date_iso.slice(5, 7) + "." + ev.date_iso.slice(0, 4);
  }

  function clock(iso) {
    var p = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: P.TIME_ZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return p.hour + ":" + p.minute + " " + p.day + "." + p.month + ".";
  }

  function title(ev) {
    return ev.title || ev.name;
  }

  // ---------- Word file (.docx) made in the browser: a tiny zip with three XML files ----------

  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zip(files) {
    var enc = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;
    files.forEach(function (f) {
      var name = enc.encode(f.name);
      var body = enc.encode(f.text);
      var crc = crc32(body);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true); local.setUint32(14, crc, true); local.setUint32(18, body.length, true);
      local.setUint32(22, body.length, true); local.setUint16(26, name.length, true);
      parts.push(new Uint8Array(local.buffer), name, body);
      var cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, body.length, true);
      cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
      central.push(new Uint8Array(cd.buffer), name);
      offset += 30 + name.length + body.length;
    });
    var size = central.reduce(function (s, a) { return s + a.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [new Uint8Array(end.buffer)]), { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function para(text, opts) {
    opts = opts || {};
    var run = "<w:rPr>" + (opts.bold ? "<w:b/>" : "") + (opts.size ? '<w:sz w:val="' + opts.size + '"/>' : "") + (opts.grey ? '<w:color w:val="666666"/>' : "") + "</w:rPr>";
    return "<w:p><w:pPr><w:spacing w:after=\"" + (opts.after || 60) + "\"/></w:pPr><w:r>" + run + '<w:t xml:space="preserve">' + esc(text) + "</w:t></w:r></w:p>";
  }
  function wordFile() {
    var ev = data.event;
    var body = para(title(ev), { bold: true, size: 36, after: 80 }) +
      para(longDate(ev), { size: 24, after: 80 }) +
      para("Guest list · " + data.guests.length + " people · updated " + clock(data.generated), { grey: true, size: 20, after: 240 });
    data.guests.forEach(function (g, i) { body += para((i + 1) + ".  " + g.name, { size: 26, after: 80 }); });
    var doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
    return zip([
      { name: "[Content_Types].xml", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
      { name: "_rels/.rels", text: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
      { name: "word/document.xml", text: doc },
    ]);
  }
  function download() {
    var a = el("a", { href: URL.createObjectURL(wordFile()), download: "Guest list - " + data.event.name + (data.event.date_iso ? " " + data.event.date_iso : "") + ".docx" });
    document.body.append(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- page ----------

  async function share(action) {
    if (action === "unshare" && !window.confirm("Turn the link off? Anyone who has it can no longer open the list.")) return;
    if (action === "share" && data.share && !window.confirm("Make a new link? The old link stops working.")) return;
    try {
      var r = await P.api("/api/guestlist", { body: { event: data.event.id, action: action } });
      data.share = r.share;
      render();
    } catch (err) {
      window.alert(err.message);
    }
  }

  function shareBox() {
    if (!data.canEdit) return null;
    if (!data.share) {
      return el("div", { class: "gl-share" }, [
        el("span", { class: "muted", text: "Give the list to someone else without printing:" }),
        el("button", { type: "button", class: "btn small", text: "Make a share link", onclick: function () { share("share"); } }),
      ]);
    }
    var copy = el("button", { type: "button", class: "btn small", text: "Copy link", onclick: function () { P.copy(data.share, copy); } });
    return el("div", { class: "gl-share" }, [
      el("span", { class: "muted", text: "Share link (anyone with it sees the names, always up to date):" }),
      el("code", { text: data.share }),
      copy,
      el("button", { type: "button", class: "btn small secondary", text: "New link", onclick: function () { share("share"); } }),
      el("button", { type: "button", class: "btn small danger", text: "Turn off", onclick: function () { share("unshare"); } }),
    ]);
  }

  function copyNames() {
    var b = el("button", {
      type: "button", class: "btn small secondary", text: "Copy all names", disabled: !data.guests.length,
      onclick: function () { P.copy(data.guests.map(function (g) { return g.name; }).join("\n"), b); },
    });
    return b;
  }

  function render() {
    var ev = data.event;
    app.textContent = "";
    var list = data.guests.length
      ? el("ol", { class: "gl-list" }, data.guests.map(function (g) { return el("li", { text: g.name }); }))
      : el("p", { class: "gl-empty", text: "Nobody yet. People appear here as soon as they are joining and have reached " + (ev.minimum || "the") + " ads." });
    app.append(el("section", { class: "portal guestlist" }, [
      el("div", { class: "rules-head" }, [
        el("h1", { text: "Guest list" }),
        el("p", { class: "updated" }, [el("em", { text: "Live · updated:" }), " ", el("strong", { text: clock(data.generated) })]),
      ]),
      el("div", { class: "gl-event" }, [
        el("strong", { class: "gl-title", text: title(ev) }),
        el("span", { class: "gl-date", text: longDate(ev) }),
        el("span", { class: "gl-count", text: data.guests.length + (data.guests.length === 1 ? " person" : " people") + (ev.minimum ? " · " + ev.minimum + " ads needed" : "") }),
      ]),
      el("div", { class: "gl-actions" }, [
        el("button", { type: "button", class: "btn small", text: "Print", onclick: function () { window.print(); } }),
        copyNames(),
        el("button", { type: "button", class: "btn small secondary", text: "Download Word (.docx)", onclick: download }),
        data.canEdit && ev.facebook_url ? el("a", { class: "btn small secondary", href: ev.facebook_url, target: "_blank", rel: "noopener", text: "Facebook event ↗" }) : null,
      ]),
      shareBox(),
      list,
    ]));
  }

  async function load(first) {
    try {
      data = shared ? await P.api("/api/guest?token=" + encodeURIComponent(key)) : await P.api("/api/guestlist?event=" + encodeURIComponent(key));
    } catch (e) {
      if (first) {
        app.textContent = "";
        app.append(P.notice(e.message, true));
        P.ready();
      }
      return;
    }
    if (first) {
      var back = document.querySelector(".gl-nav li");
      if (back) { if (shared) back.remove(); else back.hidden = false; }
      document.title = "Guest list – " + data.event.name;
    }
    render();
    if (first) P.ready();
  }

  load(true);
  setInterval(function () { if (!document.hidden) load(false); }, 60000);
})();
