/* Staff console: shared helpers, section routing and load state.
   Each other file in this folder registers a section with AdminConsole.add();
   boot.js starts it. Permissions here are convenience: the server re-checks. */
(function () {
  "use strict";

  var RANKS = ["user", "mod", "admin", "dev", "owner"];
  function rankOf(role) { return Math.max(0, RANKS.indexOf(role)); }
  function byId(id) { return document.getElementById(id); }
  function el(tag, cls, text) { return window.UI.el(tag, cls, text); }
  function setText(id, value) { var n = byId(id); if (n) n.textContent = value; }

  function button(label, cls, onClick) {
    var b = el("button", "btn btn-sm" + (cls ? " " + cls : ""), label);
    b.type = "button";
    if (onClick) b.addEventListener("click", function () { onClick(b); });
    return b;
  }

  /* Loading, empty and error placeholders, one look for every list. */
  function state(host, title, note, kind) {
    host.textContent = "";
    var box = el("div", "ac-empty" + (kind ? " is-" + kind : ""));
    box.appendChild(el("strong", null, title));
    if (note) box.appendChild(el("p", null, note));
    host.appendChild(box);
    return box;
  }

  /* A real table that stacks into labelled rows on narrow screens. */
  function table(host, label, headings, rows) {
    var t = el("table", "ac-table");
    t.setAttribute("aria-label", label);
    var tr = el("tr");
    headings.forEach(function (h) {
      var th = el("th", null, h);
      th.scope = "col";
      tr.appendChild(th);
    });
    var head = el("thead");
    head.appendChild(tr);
    t.appendChild(head);
    var body = el("tbody");
    rows.forEach(function (cells) {
      var row = el("tr");
      cells.forEach(function (cell, i) {
        var td = el("td");
        td.dataset.label = headings[i];
        if (cell && cell.nodeType) td.appendChild(cell);
        else td.textContent = cell == null ? "—" : cell;
        row.appendChild(td);
      });
      body.appendChild(row);
    });
    t.appendChild(body);
    host.textContent = "";
    host.appendChild(t);
  }

  /* Disable the button while it works and keep any failure visible beside it. */
  function busy(btn, promise) {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    var scope = btn.closest(".admin-detail-section-body, .ac-item, .ac-block, .ac-card, td") || btn.parentNode;
    var error = scope.querySelector(".admin-action-error");
    if (error) error.remove();
    return promise.catch(function (err) {
      var message = (err && err.message) || "That didn't work. Please try again.";
      window.UI.toast(message);
      if (scope.isConnected) {
        error = el("p", "form-error admin-action-error", message);
        error.setAttribute("role", "alert");
        scope.appendChild(error);
      }
    }).then(function () { btn.disabled = false; btn.removeAttribute("aria-busy"); });
  }

  /* Only the newest request for the current filter may paint. */
  function latest() {
    var generation = 0;
    return function (readKey) {
      var mine = ++generation;
      var key = readKey();
      return function () { return generation === mine && readKey() === key; };
    };
  }

  /* Mixed case, digit and symbol, so it clears the signup strength rules. */
  function randomPassword() {
    var sets = ["ABCDEFGHJKMNPQRSTUVWXYZ", "abcdefghjkmnpqrstuvwxyz", "23456789", "!@#$%*?"];
    var all = sets.join("");
    function index(length) {
      var bytes = new Uint32Array(1);
      var limit = Math.floor(4294967296 / length) * length;
      do { window.crypto.getRandomValues(bytes); } while (bytes[0] >= limit);
      return bytes[0] % length;
    }
    function pick(set) { return set[index(set.length)]; }
    var chars = sets.map(pick);
    while (chars.length < 12) chars.push(pick(all));
    for (var j = chars.length - 1; j > 0; j--) {
      var k = index(j + 1), tmp = chars[j];
      chars[j] = chars[k]; chars[k] = tmp;
    }
    return chars.join("");
  }

  var factories = [];

  function start() {
    window.SocialUI.gate(function (me) {
      if (!window.Session.isStaff()) { byId("denied").hidden = false; return; }

      var UI = window.UI;
      var nav = byId("tabs");
      var menu = byId("ac-menu");
      var app = {
        me: me,
        isAdmin: window.Session.isAdmin(),
        isDev: window.Session.isDev(),
        isOwner: window.Session.isOwner()
      };
      var sections = {};
      var loads = {};
      var active = "overview";
      var pollTimer = null;

      byId("console").hidden = false;
      setText("r-role", me.role);
      document.querySelectorAll("[data-icon]").forEach(function (n) {
        n.insertBefore(UI.icon(n.dataset.icon, "ico"), n.firstChild);
      });
      var you = byId("admin-you");
      you.appendChild(window.SocialUI.avatar(me));
      you.appendChild(el("span", "ac-you-name", me.displayName || me.username));
      you.appendChild(UI.userTags(me, { noPlus: true }));
      document.querySelectorAll("[data-owner-or-admin]").forEach(function (n) { n.hidden = !app.isAdmin; });
      document.querySelectorAll("[data-dev]").forEach(function (n) { n.hidden = !app.isDev; });

      function allowed(name) {
        if (!sections[name]) return false;
        if (name === "games" || name === "workbench") return app.isDev;
        if (name === "logins") return app.isAdmin;
        return true;
      }
      function sectionName(name) {
        var label = nav.querySelector('[data-tab="' + name + '"] .lbl');
        return label ? label.textContent : name;
      }
      function panelOf(name) { return document.querySelector('[data-panel="' + name + '"]'); }

      function paintStatus() {
        var s = loads[active] || {};
        var status = byId("admin-load-status");
        var error = byId("admin-load-error");
        panelOf(active).setAttribute("aria-busy", s.pending ? "true" : "false");
        status.hidden = !s.pending;
        status.textContent = s.pending ? "Loading " + sectionName(active).toLowerCase() + "…" : "";
        error.hidden = !s.error;
        error.textContent = "";
        if (s.error) {
          var name = active;
          error.appendChild(document.createTextNode(
            "Could not load " + sectionName(name).toLowerCase() + ": " + s.error + " "));
          error.appendChild(button("Retry", "", function () { app.load(name); }));
        }
      }

      /* Every load (navigation, filter, poll, after an action) goes through
         here, so a late response never owns a newer request's status. */
      app.load = function (name) {
        var spec = sections[name];
        var s = loads[name] || (loads[name] = { generation: 0 });
        if (spec.poll && s.pending) return s.promise;
        var generation = ++s.generation;
        s.pending = true;
        s.error = "";
        var hosts = (spec.lists || []).map(byId);
        hosts.forEach(function (h) {
          if (!h.firstElementChild || h.querySelector(".is-error")) state(h, "Loading…", "", "loading");
        });
        paintStatus();
        s.promise = Promise.resolve().then(spec.load).then(function (result) {
          if (s.generation !== generation) return false;
          s.pending = false;
          s.loaded = result !== false;
          paintStatus();
          return s.loaded;
        }, function (err) {
          if (s.generation !== generation) return false;
          s.pending = false;
          s.loaded = false;
          s.error = (err && err.message) || "Please try again.";
          hosts.forEach(function (h) {
            if (h.querySelector(".is-loading")) state(h, "Could not load this list", "Use Retry above.", "error");
          });
          paintStatus();
          return false;
        });
        return s.promise;
      };

      /* For a filter change: drop rows that belong to the old filter. */
      app.refilter = function (name) {
        sections[name].lists.forEach(function (id) { byId(id).textContent = ""; });
        return app.load(name);
      };

      function setMenu(open) {
        menu.setAttribute("aria-expanded", open ? "true" : "false");
        nav.classList.toggle("is-open", open);
      }

      app.show = function (name, force) {
        if (!allowed(name)) name = "overview";
        active = name;
        var panel = panelOf(name);
        setText("admin-section-title", sectionName(name));
        setText("admin-section-description", panel.dataset.desc);
        document.title = sectionName(name) + " — Admin — Arcade Campus Hub";
        nav.querySelectorAll("[data-tab]").forEach(function (t) {
          if (t.dataset.tab === name) t.setAttribute("aria-current", "page");
          else t.removeAttribute("aria-current");
        });
        document.querySelectorAll("[data-panel]").forEach(function (p) { p.hidden = p !== panel; });
        if (window.location.hash.slice(1) !== name) {
          window.history.replaceState({}, "", window.location.pathname + window.location.search + "#" + name);
        }
        window.clearInterval(pollTimer);
        var s = loads[name];
        var result = force || !s || !s.loaded ? (s && s.pending ? s.promise : app.load(name)) : Promise.resolve(true);
        paintStatus();
        if (sections[name].poll) {
          pollTimer = window.setInterval(function () {
            if (!document.hidden) app.load(name);
          }, sections[name].poll);
        }
        return result;
      };

      /* Queue depth belongs on the menu, not buried inside a section. */
      app.badges = function (counts) {
        var total = 0;
        Object.keys(counts).forEach(function (name) {
          var link = nav.querySelector('[data-tab="' + name + '"]');
          var badge = link.querySelector(".ac-badge") || link.appendChild(el("span", "ac-badge"));
          var n = counts[name] || 0;
          total += n;
          badge.textContent = n > 99 ? "99+" : String(n);
          badge.hidden = !n;
        });
        var all = byId("ac-menu-badge");
        all.textContent = total > 99 ? "99+" : String(total);
        all.hidden = !total;
      };

      factories.forEach(function (factory) {
        var made = factory(app);
        Object.keys(made).forEach(function (name) { sections[name] = made[name]; });
      });

      menu.addEventListener("click", function () {
        setMenu(menu.getAttribute("aria-expanded") !== "true");
      });
      nav.addEventListener("click", function (event) {
        var tab = event.target.closest("[data-tab]");
        if (!tab) return;
        var fromMenu = nav.classList.contains("is-open");
        setMenu(false);
        app.show(tab.dataset.tab);
        if (fromMenu) menu.focus();
      });
      document.addEventListener("keydown", function (event) {
        if (event.key === "Escape" && nav.classList.contains("is-open")) { setMenu(false); menu.focus(); }
      });
      document.querySelectorAll("[data-goto]").forEach(function (n) {
        n.addEventListener("click", function () {
          app.show(n.dataset.goto);
          window.scrollTo && window.scrollTo(0, 0);
        });
      });

      var refresh = byId("refresh");
      refresh.addEventListener("click", function () {
        if (refresh.disabled) return;
        refresh.disabled = true;
        var name = active;
        Promise.all([app.show(name, true), name === "overview" ? true : app.load("overview")])
          .then(function (results) {
            UI.toast(results.every(Boolean) ? "Refreshed" : "Refresh incomplete. Retry the failed section.");
            refresh.disabled = false;
          });
      });
      window.addEventListener("hashchange", function () {
        app.show(window.location.hash.slice(1) || "overview");
      });

      window.AdminConsole.app = app;
      app.show(window.location.hash.slice(1) || "overview");
      if (active !== "overview") app.load("overview");
    });
  }

  window.AdminConsole = {
    add: function (factory) { factories.push(factory); },
    start: start,
    RANKS: RANKS,
    rankOf: rankOf,
    byId: byId,
    el: el,
    setText: setText,
    button: button,
    state: state,
    table: table,
    busy: busy,
    latest: latest,
    randomPassword: randomPassword,
    TONE: {
      "user-delete": "bad", "message-remove": "bad", "game-delete": "bad",
      "user-update": "warn", "report-open": "warn", "game-hide": "warn", "game-save": "warn",
      "report-closed": "good", "game-restore": "good"
    }
  };
})();
