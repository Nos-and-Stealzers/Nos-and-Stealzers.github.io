/* Read-mostly lists: live presence, sign-ins, playlists and the audit log. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var API = window.API;
    var el = A.el, byId = A.byId;

    function loadLive() {
      return API.adminLive().then(function (res) {
        var host = byId("live-rows");
        A.setText("live-online", res.online || 0);
        A.setText("live-playing", res.playing || 0);
        if (!res.users.length) return void A.state(host, "Nobody is online right now");
        A.table(host, "Online accounts", ["User", "Rank", "Playing", "Last seen"], res.users.map(function (u) {
          var who = el("a", "admin-who");
          who.href = "profile.html?u=" + encodeURIComponent(u.username);
          who.appendChild(window.SocialUI.avatar(u));
          who.appendChild(window.SocialUI.nameBlock(u, { presence: true }));
          var what = el("span");
          var game = u.game ? window.Catalog.byId(u.game) : null;
          if (game) {
            var a = what.appendChild(el("a", null, game.title));
            a.href = UI.playHref(game);
            if (u.since) what.appendChild(el("span", "ac-hint", " · " + UI.formatDuration(Math.round((Date.now() - u.since) / 1000))));
          } else what.textContent = u.game || "Browsing";
          return [who, u.role, what, UI.formatWhen(u.lastSeen)];
        }));
      });
    }

    function loadLogins() {
      return API.adminLogins().then(function (res) {
        var host = byId("login-rows");
        byId("login-note").hidden = res.failuresVisible !== false;
        if (!res.logins.length) return void A.state(host, "No sign-ins recorded yet");
        A.table(host, "Sign-in history", ["Account", "Result", "Where from", "When"], res.logins.map(function (l) {
          return [l.username || "(unknown)",
            el("span", "ac-tag is-" + (l.outcome === "ok" ? "good" : "bad"), l.outcome),
            (l.ip || "?") + (l.agent ? " · " + l.agent.slice(0, 40) : ""),
            UI.formatWhen(l.at)];
        }));
      });
    }

    var plQ = byId("pl-q");
    var beginPlaylists = A.latest();
    function loadPlaylists() {
      var current = beginPlaylists(function () { return plQ.value.trim(); });
      return API.adminListPlaylists(plQ.value.trim()).then(function (rows) {
        if (!current()) return false;
        var host = byId("pl-rows");
        if (!rows.length) return void A.state(host, plQ.value.trim() ? "No playlists match" : "No shared playlists yet");
        A.table(host, "Shared playlists", ["Playlist", "Owner", "Videos", "Updated", "Action"], rows.map(function (p) {
          var del = A.button("Remove", "is-danger", function (btn) {
            if (!window.confirm("Remove “" + p.title + "”? This deletes it for @" + p.ownerUsername + " too.")) return;
            A.busy(btn, API.adminDeletePlaylist(p.id).then(function () {
              UI.toast("Removed");
              app.load("playlists");
            }));
          });
          return [p.title + (p.isPublic ? "" : " (private)"), "@" + p.ownerUsername, String(p.itemCount),
            UI.formatWhen(new Date(p.updatedAt).getTime()), del];
        }));
      });
    }
    plQ.addEventListener("input", UI.debounce(function () { app.load("playlists"); }, 250));

    var auditQ = byId("audit-q");
    var beginAudit = A.latest();
    function loadAudit() {
      var current = beginAudit(function () { return auditQ.value.trim(); });
      return API.adminAudit(auditQ.value.trim()).then(function (res) {
        if (!current()) return false;
        var host = byId("audit-rows");
        if (!res.entries.length) {
          return void (auditQ.value.trim()
            ? A.state(host, "Nothing matches", "Try a username, an action like “suspend”, or clear the search.")
            : A.state(host, "Nothing recorded yet", "Rank changes, suspensions, deletions, closed reports and catalogue edits land here."));
        }
        A.table(host, "Audit log", ["Entry", "Who", "Did", "To what", "When"], res.entries.map(function (e) {
          return ["#" + e.id, e.actor,
            el("span", "ac-tag is-" + (A.TONE[e.action] || "plain"), e.action),
            e.detail || "—", UI.formatWhen(e.at)];
        }));
      });
    }
    auditQ.addEventListener("input", UI.debounce(function () { app.load("audit"); }, 260));

    return {
      live: { load: loadLive, poll: 12000, lists: ["live-rows"] },
      logins: { load: loadLogins, lists: ["login-rows"] },
      playlists: { load: loadPlaylists, lists: ["pl-rows"] },
      audit: { load: loadAudit, lists: ["audit-rows"] }
    };
  });
})();
