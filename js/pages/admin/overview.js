/* Overview: queues, site figures, announcement, switches, recent activity. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var API = window.API;
    var el = A.el, byId = A.byId, setText = A.setText;

    function recentActivity() {
      var host = byId("recent-audit");
      return API.adminAudit("").then(function (res) {
        var entries = (res.entries || []).slice(0, 6);
        if (!entries.length) return void A.state(host, "Nothing yet", "Staff actions show up here.");
        var list = el("ul", "ac-feed");
        entries.forEach(function (e) {
          var li = el("li");
          li.appendChild(el("span", "ac-tag is-" + (A.TONE[e.action] || "plain"), e.action));
          li.appendChild(el("span", "ac-feed-text", e.actor + (e.detail ? ": " + e.detail : "")));
          li.appendChild(el("time", null, UI.formatWhen(e.at)));
          list.appendChild(li);
        });
        host.textContent = "";
        host.appendChild(list);
      }).catch(function (err) {
        A.state(host, "Recent activity unavailable", err.message, "error");
        throw err;
      });
    }

    function loadFlags() {
      var host = byId("flag-rows");
      if (!API.siteFlags) return void A.state(host, "Not available on this backend");
      if (!host.firstElementChild) A.state(host, "Loading…", "", "loading");
      return API.siteFlags().then(function (f) {
        host.textContent = "";
        function row(title, on, note, control) {
          var r = el("div", "ac-switch");
          var text = el("div");
          var name = el("strong", null, title);
          if (on) name.appendChild(el("span", "ac-tag is-bad", on));
          text.appendChild(name);
          text.appendChild(el("p", "ac-hint", note));
          r.appendChild(text);
          r.appendChild(control);
          host.appendChild(r);
        }
        function set(btn, flag, value, done) {
          A.busy(btn, API.adminSetFlag(flag, value).then(function () {
            UI.toast(done);
            return loadFlags();
          }));
        }
        var maint = !!(f.maintenance && f.maintenance.on);
        row("Maintenance mode", maint && "On",
          maint ? "Players see: “" + (f.maintenance.message || "Back soon") + "”. Staff can still use the site."
            : "Covers every page with a notice for everyone except staff.",
          A.button(maint ? "Turn off" : "Turn on", maint ? "" : "is-danger", function (btn) {
            var msg = "";
            if (!maint) msg = window.prompt("Turn maintenance on? Message players see:", "Back soon, we're fixing something.");
            if (msg === null) return;
            set(btn, "maintenance", { on: !maint, message: msg || "" }, maint ? "Maintenance mode off" : "Maintenance mode on");
          }));
        var closed = f.signups_closed === true;
        row("Sign-ups", closed && "Closed",
          "Closing refuses new accounts at the database. Existing accounts are unaffected.",
          A.button(closed ? "Reopen sign-ups" : "Close sign-ups", closed ? "" : "is-danger", function (btn) {
            if (!closed && !window.confirm("Close sign-ups? Nobody new can register until you reopen them.")) return;
            set(btn, "signups_closed", !closed, closed ? "Sign-ups open" : "Sign-ups closed");
          }));
        row("Push an update", false, "Every open tab reloads within a minute and picks up the newest files" +
          (f.force_reload_at ? ". Last sent " + UI.formatWhen(Number(f.force_reload_at)) + "." : "."),
          A.button("Reload everyone", "", function (btn) {
            if (!window.confirm("Make every open tab on the site reload within a minute?")) return;
            set(btn, "force_reload_at", null, "Reload sent");
          }));
      }).catch(function (err) {
        A.state(host, "Could not load site switches", err.message, "error");
        throw err;
      });
    }

    var VARIANTS = { info: "Info", event: "Event", maintenance: "Maintenance", win: "Win", warning: "Warning", critical: "Critical" };

    function loadAnnouncement() {
      var host = byId("ann-current");
      return API.currentAnnouncement().then(function (a) {
        host.textContent = "";
        if (!a) return void host.appendChild(el("p", "ac-note", "Nothing is live right now."));
        var box = el("div", "ac-note");
        var bits = [VARIANTS[String(a.variant || a.severity || "info").toLowerCase()] || "Info"];
        if (a.startsAt && new Date(a.startsAt).getTime() > Date.now()) bits.push("starts " + new Date(a.startsAt).toLocaleString());
        if (a.expiresAt) bits.push("ends " + new Date(a.expiresAt).toLocaleString());
        bits.push("posted " + UI.formatWhen(new Date(a.createdAt).getTime()));
        box.appendChild(el("span", "ac-hint", bits.join(" · ")));
        if (a.title) box.appendChild(el("strong", null, a.title));
        box.appendChild(el("p", null, a.body));
        if (a.linkUrl) box.appendChild(el("span", "ac-hint", "Links to " + a.linkUrl));
        host.appendChild(box);
      }).catch(function (err) {
        A.state(host, "Could not check the current announcement", err.message, "error");
        throw err;
      });
    }

    var ANN_FIELDS = ["ann-title", "ann-body", "ann-link-url", "ann-link-label", "ann-start", "ann-end"];
    function value(id) { return byId(id).value.trim(); }
    /* datetime-local is wall-clock time; send ISO so one true instant is stored. */
    function toIso(v) {
      var d = v ? new Date(v) : null;
      return d && !isNaN(d.getTime()) ? d.toISOString() : null;
    }

    if (app.isAdmin) {
      var post = byId("ann-post");
      post.addEventListener("click", function () {
        var body = value("ann-body");
        if (!body) return void UI.toast("Write something first");
        var startsAt = toIso(value("ann-start"));
        var hours = Number(value("ann-end")) || null;
        var endsAt = null;
        if (hours) endsAt = new Date((startsAt ? new Date(startsAt).getTime() : Date.now()) + hours * 3600000).toISOString();
        if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) return void UI.toast("The end time has to come after the start");
        var link = value("ann-link-url");
        if (link && !/^https?:\/\//i.test(link)) return void UI.toast("The link has to start with https://");
        A.busy(post, API.adminSetAnnouncement({
          title: value("ann-title") || null,
          body: body,
          variant: value("ann-variant"),
          linkUrl: link || null,
          linkLabel: value("ann-link-label") || null,
          startsAt: startsAt,
          endsAt: endsAt
        }).then(function () {
          UI.toast("Announcement posted");
          ANN_FIELDS.forEach(function (id) { byId(id).value = ""; });
          return loadAnnouncement();
        }));
      });
      var clear = byId("ann-clear");
      clear.addEventListener("click", function () {
        if (!window.confirm("Clear the live banner for everyone?")) return;
        A.busy(clear, API.adminClearAnnouncement().then(function () {
          UI.toast("Banner cleared");
          return loadAnnouncement();
        }));
      });
    }

    function topGames(games) {
      var host = byId("top-games");
      host.textContent = "";
      if (!games.length) return void A.state(host, "No playtime yet", "Nobody has synced any playtime.");
      var max = games[0].seconds || 1;
      games.forEach(function (row) {
        var game = window.Catalog.byId(row.id);
        var meter = el("div", "meter");
        var k = el("span", "k");
        if (game) {
          var a = el("a", null, game.title);
          a.href = UI.playHref(game);
          k.appendChild(a);
        } else k.textContent = row.id;
        meter.appendChild(k);
        var track = el("div", "track");
        var fill = el("div", "fill");
        fill.style.width = Math.max(2, Math.round((row.seconds / max) * 100)) + "%";
        track.appendChild(fill);
        meter.appendChild(track);
        meter.appendChild(el("span", "v", UI.formatDuration(row.seconds) + (row.plays != null ? " · " + row.plays + "×" : "")));
        host.appendChild(meter);
      });
    }

    function load() {
      var requests = [recentActivity()];
      if (app.isAdmin) requests.push(loadAnnouncement());
      if (app.isDev) requests.push(loadFlags());
      requests.unshift(API.adminOverview().then(function (d) {
        var q = d.queues || { reports: (d.reports && d.reports.open) || 0, tickets: 0, feedback: 0 };
        setText("k-users", d.users.total);
        setText("k-online", d.users.online);
        setText("k-new", d.users.newThisWeek);
        setText("k-suspended", d.users.suspended);
        setText("k-staff", d.users.staff == null ? "—" : d.users.staff);
        setText("k-friends", d.social.friendships);
        setText("k-messages", d.social.messages);
        setText("k-today", d.social.messagesToday);
        setText("q-reports", q.reports || 0);
        setText("q-support", q.tickets || 0);
        setText("q-feedback", q.feedback || 0);
        setText("q-calls", q.calls == null ? "—" : q.calls);
        setText("r-reports", q.reports || 0);
        setText("r-online", d.users.online);
        app.badges({ reports: q.reports, support: q.tickets, feedback: q.feedback });
        topGames(d.topGames || []);
      }).catch(function (err) {
        var host = byId("top-games");
        if (!host.querySelector(".meter")) A.state(host, "Could not load playtime", "", "error");
        throw err;
      }));
      /* Stay pending until every request settles, then report any failure. */
      var failure = null;
      return Promise.all(requests.map(function (r) {
        return Promise.resolve(r).catch(function (err) { failure = err || new Error("Could not load overview."); });
      })).then(function () { if (failure) throw failure; });
    }

    return { overview: { load: load, poll: 30000, lists: ["recent-audit", "top-games"] } };
  });
})();
