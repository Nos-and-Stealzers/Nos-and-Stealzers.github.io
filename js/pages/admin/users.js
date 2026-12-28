/* Users: the account list, filters and the create-account form. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var API = window.API;
    var el = A.el, byId = A.byId, me = app.me;

    var query = byId("user-q");
    var filter = byId("user-filter");
    var sort = byId("user-sort");
    var list = byId("user-rows");
    var detail = byId("user-detail");
    var split = byId("user-split");
    var cache = [];
    var selectedId = null;
    var snapshot = "";
    var begin = A.latest();

    function canManage(u) {
      return u.id !== me.id && u.role !== "owner" && !u.noProfile && A.rankOf(me.role) > A.rankOf(u.role);
    }

    function clearSelection(message) {
      selectedId = null;
      snapshot = "";
      split.classList.remove("has-selection");
      detail.textContent = "";
      detail.appendChild(el("p", "ac-empty", message || "Select an account to manage it."));
      list.querySelectorAll("[data-user-id]").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
    }

    function render(u) {
      window.AdminUserDetail(app, {
        user: u,
        host: detail,
        manageable: canManage(u),
        reload: function () { return app.load("users"); },
        /* A late action must not clear a different selection. */
        gone: function () { if (selectedId === u.id) clearSelection(); }
      });
    }

    function select(u) {
      selectedId = u.id;
      snapshot = JSON.stringify(u);
      split.classList.add("has-selection");
      list.querySelectorAll("[data-user-id]").forEach(function (b) {
        b.setAttribute("aria-pressed", b.dataset.userId === String(u.id) ? "true" : "false");
      });
      render(u);
      detail.focus({ preventScroll: true });
      if (window.matchMedia && window.matchMedia("(max-width: 1100px)").matches && detail.scrollIntoView) {
        detail.scrollIntoView({ block: "start" });
      }
    }

    /* Redraw the open account after a refresh, keeping half-typed drafts. */
    function refreshDetail(u) {
      if (JSON.stringify(u) === snapshot) return;
      var drafts = {};
      detail.querySelectorAll("input[aria-label]").forEach(function (i) { drafts[i.getAttribute("aria-label")] = i.value; });
      var open = Array.from(detail.querySelectorAll("details[open]")).map(function (d) { return d.dataset.section; });
      render(u);
      snapshot = JSON.stringify(u);
      detail.querySelectorAll("input[aria-label]").forEach(function (i) { i.value = drafts[i.getAttribute("aria-label")] || ""; });
      detail.querySelectorAll("details").forEach(function (d) { d.open = open.indexOf(d.dataset.section) !== -1; });
    }

    function row(u) {
      var item = el("div", "ac-user");
      var pick = el("button", "ac-user-pick");
      pick.type = "button";
      pick.dataset.userId = u.id;
      pick.setAttribute("aria-pressed", selectedId === u.id ? "true" : "false");
      pick.setAttribute("aria-controls", "user-detail");
      pick.appendChild(window.SocialUI.avatar(u));

      var names = el("span", "ac-user-names");
      var first = el("span", "ac-user-first");
      first.appendChild(el("span", "ac-user-name", u.displayName || u.username));
      first.appendChild(UI.userTags(u, { compact: true }));
      names.appendChild(first);
      names.appendChild(el("span", "ac-hint", "@" + u.username + (u.email ? " · " + u.email : "")));
      names.appendChild(el("span", "ac-hint" + (u.reports ? " is-bad" : ""),
        (u.createdAt ? "Joined " + new Date(u.createdAt).toLocaleDateString() + " · " : "") +
        (u.friends || 0) + " friends · " + (u.messages || 0) + " messages" +
        (u.reports ? " · " + u.reports + " reports" : "")));
      pick.appendChild(names);

      var meta = el("span", "ac-user-meta");
      var active = u.state === "active";
      meta.appendChild(el("span", "ac-tag is-" + (!active ? "bad" : u.online ? "good" : "plain"),
        active ? (u.online ? "Online" : "Active") : u.state === "suspended" ? "Suspended" : u.state));
      if (u.noProfile) meta.appendChild(el("span", "ac-tag is-bad", "No profile"));
      var why = u.id === me.id ? "That's you" : u.role === "owner" ? "Owner" :
        A.rankOf(me.role) <= A.rankOf(u.role) ? "Outranks you" : "";
      if (why) meta.appendChild(el("span", "ac-hint", why));
      pick.appendChild(meta);
      pick.addEventListener("click", function () { select(u); });
      item.appendChild(pick);

      var profile = el("a", "ac-user-link");
      profile.href = "profile.html?u=" + encodeURIComponent(u.username);
      profile.setAttribute("aria-label", "Open @" + u.username + "'s profile");
      profile.title = "Open profile";
      profile.appendChild(UI.icon("popout"));
      item.appendChild(profile);
      return item;
    }

    function draw() {
      var want = filter.value;
      var rows = cache.filter(function (u) {
        if (want === "staff") return u.role !== "user";
        if (want === "suspended") return u.state === "suspended";
        if (want === "online") return u.online;
        if (want === "reported") return (u.reports || 0) > 0;
        if (want === "never") return !u.lastLogin;
        return true;
      });
      var order = sort.value;
      rows.sort(function (a, b) {
        if (order === "old") return (a.createdAt || 0) - (b.createdAt || 0);
        if (order === "seen") return (b.lastSeen || 0) - (a.lastSeen || 0);
        if (order === "name") return String(a.username).localeCompare(String(b.username));
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      A.setText("user-count", rows.length + " of " + cache.length);

      if (selectedId) {
        var chosen = rows.find(function (u) { return u.id === selectedId; });
        if (!chosen) clearSelection("The selected account is not in these results. Select an account to manage it.");
        else refreshDetail(chosen);
      }
      if (!rows.length) return void A.state(list, "Nobody matches that", "Try another search or filter.");
      list.textContent = "";
      rows.forEach(function (u) { list.appendChild(row(u)); });
    }

    function load() {
      var current = begin(function () { return query.value.trim(); });
      return API.adminUsers(query.value.trim()).then(function (res) {
        if (!current()) return false;
        cache = res.users || [];
        draw();
      });
    }

    query.addEventListener("input", UI.debounce(function () { app.load("users"); }, 240));
    filter.addEventListener("change", draw);
    sort.addEventListener("change", draw);
    byId("user-back").addEventListener("click", function () {
      var id = selectedId;
      clearSelection();
      var was = Array.from(list.querySelectorAll("[data-user-id]")).find(function (b) { return b.dataset.userId === String(id); });
      if (was) was.focus();
    });

    if (app.isAdmin) createForm();

    /* Create account (admin and up). The server re-checks rank and every field. */
    function createForm() {
      var form = byId("user-create");
      var role = byId("uc-role");
      var error = byId("uc-error");
      var done = byId("uc-done");
      var save = byId("uc-save");
      var toggle = byId("user-new");
      var generation = 0;
      var NAME = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;

      function fields() {
        return {
          username: byId("uc-username").value.trim(),
          displayName: byId("uc-display").value.trim(),
          email: byId("uc-email").value.trim(),
          password: byId("uc-password").value,
          role: role.value
        };
      }
      /* Editing the form retracts whatever the last attempt said or offered. */
      function invalidate() {
        generation++;
        error.textContent = "";
        error.hidden = true;
        done.textContent = "";
        done.hidden = true;
      }
      function setOpen(open) {
        invalidate();
        form.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
      }
      function fail(message) {
        error.textContent = message;
        error.hidden = false;
      }
      function same(f) { return JSON.stringify(fields()) === JSON.stringify(f); }

      ["input", "change", "reset"].forEach(function (type) { form.addEventListener(type, invalidate); });
      A.RANKS.slice(0, A.rankOf(me.role)).forEach(function (r) {
        var o = el("option", null, r);
        o.value = r;
        role.appendChild(o);
      });
      toggle.addEventListener("click", function () {
        setOpen(form.hidden);
        if (!form.hidden) byId("uc-username").focus();
      });
      byId("uc-cancel").addEventListener("click", function () { setOpen(false); toggle.focus(); });
      byId("uc-gen").addEventListener("click", function () {
        invalidate();
        byId("uc-password").value = A.randomPassword();
      });

      form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (save.disabled) return;
        error.hidden = true;
        done.hidden = true;
        var mine = ++generation;
        var f = fields();
        if (!form.reportValidity()) return;
        if (!NAME.test(f.username)) return fail("Username must be 3-20 characters: letters, numbers or _, starting with a letter.");
        if (f.password.length < 8) return fail("Password must be at least 8 characters.");
        save.disabled = true;
        API.adminCreateUser(f).then(function (res) {
          var made = (res && res.user) || {};
          done.textContent = "";
          done.appendChild(el("strong", null, "Created @" + (made.username || f.username)));
          done.appendChild(el("p", "ac-hint", "Give them these now. The password won't be shown again."));
          done.appendChild(el("pre", null, "Sign in: " +
            (f.email ? (made.email || f.email) + "  (or " + f.username + ")" : made.username || f.username) +
            "\nPassword: " + f.password + "\nRank: " + (made.role || f.role)));
          done.hidden = false;
          if (mine === generation && same(f)) {
            ["uc-username", "uc-display", "uc-email", "uc-password"].forEach(function (id) { byId(id).value = ""; });
            role.value = "user";
          }
          UI.toast("@" + (made.username || f.username) + " created");
          app.load("users");
        }).catch(function (err) {
          if (mine !== generation || !same(f)) return;
          fail((err && err.message) || "Could not create that account.");
          if (f.email && /already uses that email/i.test(error.textContent) && API.adminReplaceEmailAccount) offerReplace(mine, f);
        }).then(function () { save.disabled = false; });
      });

      /* The email belongs to another account: offer to delete that one (only
         if it is below your rank, which the server checks) and retry. */
      function offerReplace(mine, f) {
        function current() { return mine === generation && !form.hidden && same(f); }
        function valid() { return current() && NAME.test(f.username) && f.password.length >= 8 && form.reportValidity(); }
        API.adminReplaceEmailAccount(f.email, false).then(function (who) {
          if (!current() || !who || !who.found) return;
          var name = who.leftover ? "a leftover login with no profile (from an old deleted account)"
            : "@" + who.username + " (" + who.role + ")";
          error.textContent = "An account already uses that email: " + name + ".";
          var btn = A.button("Delete " + (who.leftover ? "it" : "@" + who.username) + " and create this account", "btn-danger", function () {
            if (btn.disabled || !valid()) return;
            btn.disabled = true;
            var text = (who.leftover ? "The leftover login" : "@" + who.username + " and everything in it (friends, messages, cloud saves)") +
              " will be deleted for good, then the new account is created.";
            var ask = window.Dialogs && window.Dialogs.confirm
              ? window.Dialogs.confirm({ title: "Delete the old account?", body: text, confirmLabel: "Delete it", danger: true })
              : Promise.resolve(window.confirm(text));
            ask.then(function (ok) {
              if (!ok || !valid()) { btn.disabled = false; return; }
              return API.adminReplaceEmailAccount(f.email, true).then(function () {
                UI.toast("Old account deleted");
                if (!valid()) return;
                error.hidden = true;
                form.requestSubmit();
              }, function (e) {
                btn.disabled = false;
                if (current()) error.textContent = (e && e.message) || "Couldn't delete that account.";
              });
            }).catch(function (e) {
              btn.disabled = false;
              if (current()) fail(e.message || "Confirmation failed.");
            });
          });
          error.appendChild(btn);
        }, function (e) {
          if (current()) error.textContent += " " + ((e && e.message) || "");
        });
      }
    }

    return { users: { load: load, lists: ["user-rows"] } };
  });
})();
