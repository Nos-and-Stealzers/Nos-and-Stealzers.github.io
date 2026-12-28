/* The account panel beside the user list, and everything staff can do in it.
   You may act only on someone below your own rank. Mods get moderation and
   notes; rank, suspension, bans, Campus+, passwords and deletion are admin+. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  window.AdminUserDetail = function (app, ctx) {
    var UI = window.UI;
    var API = window.API;
    var el = A.el, button = A.button, busy = A.busy;
    var u = ctx.user, host = ctx.host, me = app.me;
    var handle = "@" + u.username;

    host.textContent = "";

    var head = el("div", "ac-person");
    head.appendChild(window.SocialUI.avatar(u, "lg"));
    var names = el("div");
    var title = el("h2");
    title.appendChild(el("strong", null, u.displayName || u.username));
    title.appendChild(UI.userTags(u, { showState: true }));
    names.appendChild(title);
    names.appendChild(el("span", "ac-hint", handle + (u.email ? " · " + u.email : "")));
    var profile = el("a", null, "View profile");
    profile.href = "profile.html?u=" + encodeURIComponent(u.username);
    names.appendChild(profile);
    head.appendChild(names);
    host.appendChild(head);

    var facts = el("dl", "ac-facts");
    [["Rank", u.role],
      ["Joined", u.createdAt ? new Date(u.createdAt).toLocaleDateString() : "—"],
      ["Last seen", u.online ? "now" : UI.formatWhen(u.lastSeen)],
      ["Last sign-in", u.lastLogin ? UI.formatWhen(u.lastLogin) : null],
      ["Friends", u.friends || 0],
      ["Messages", u.messages || 0],
      ["Reports against", u.reports || null],
      ["Playing", u.playing || null]
    ].forEach(function (pair) {
      if (pair[1] === null) return;
      var d = el("div");
      d.appendChild(el("dt", null, pair[0]));
      d.appendChild(el("dd", null, String(pair[1])));
      facts.appendChild(d);
    });
    host.appendChild(facts);

    if (!ctx.manageable) {
      host.appendChild(el("p", "ac-note",
        u.id === me.id ? "That's you." :
        u.role === "owner" ? "The owner can't be managed by anyone." :
        u.noProfile ? "This sign-in has no profile row yet. Run supabase/admin-accounts.sql to repair it." :
        "This account outranks you."));
      return;
    }

    function section(key, label, open) {
      var d = el("details", "ac-section");
      d.dataset.section = key;
      d.open = !!open;
      d.appendChild(el("summary", null, label));
      var body = el("div", "admin-detail-section-body");
      d.appendChild(body);
      host.appendChild(d);
      return body;
    }
    function hint(parent, text) { return parent.appendChild(el("p", "ac-hint", text)); }
    function row(parent) { return parent.appendChild(el("div", "btn-row")); }
    function input(parent, label, placeholder, max) {
      var i = parent.appendChild(el("input"));
      i.type = "text";
      i.setAttribute("aria-label", label);
      i.placeholder = placeholder;
      i.autocomplete = "off";
      if (max) i.maxLength = max;
      return i;
    }
    /* One shape for "call the API, say so, refresh the list". */
    function act(btn, request, done) {
      return busy(btn, request.then(function (r) {
        UI.toast(typeof done === "function" ? done(r) : done);
        ctx.reload();
      }));
    }

    var adm = app.isAdmin;
    var body;

    if (adm) {
      body = section("rank", "Rank", true);
      var label = body.appendChild(el("label", null, "Rank"));
      label.htmlFor = "detail-rank";
      var line = body.appendChild(el("div", "ac-inline"));
      var rank = line.appendChild(el("select"));
      rank.id = "detail-rank";
      A.RANKS.slice(0, A.rankOf(me.role)).forEach(function (r) {
        var o = rank.appendChild(el("option", null, r));
        o.value = r;
        o.selected = u.role === r;
      });
      line.appendChild(button("Save rank", "btn-cta", function (btn) {
        if (rank.value === u.role) return void UI.toast("That's already their rank");
        if (!window.confirm("Make " + handle + " a " + rank.value + "?")) return;
        act(btn, API.adminUpdateUser(u.id, { role: rank.value }), handle + " is now " + rank.value);
      }));
      hint(body, "You can grant any rank below your own. Owner is set by the server.");

      body = section("access", "Account access");
      var suspended = u.state === "suspended";
      hint(body, suspended
        ? "Suspended. Friend requests, messages and calls are refused by the database."
        : "Suspending stops friend requests, messages and calls at the database. Playing signed out still works.");
      row(body).appendChild(button(suspended ? "Restore account" : "Suspend account", suspended ? "" : "is-danger", function (btn) {
        var next = suspended ? "active" : "suspended";
        if (next === "suspended" && !window.confirm("Suspend " + handle + "?")) return;
        act(btn, API.adminUpdateUser(u.id, { state: next }), handle + " " + next);
      }));
      var banned = !!u.banned;
      hint(body, banned
        ? "Banned" + (u.banReason ? ": “" + u.banReason + "”" : "") + ". They cannot sign in."
        : "Banning blocks sign-in completely. Use it for serious or repeat offenders.");
      row(body).appendChild(button(banned ? "Unban account" : "Ban account", banned ? "" : "is-danger", function (btn) {
        if (banned) {
          if (!window.confirm("Unban " + handle + "? They'll be able to sign in again.")) return;
          return act(btn, API.adminSetBanned(u.id, false), handle + " unbanned");
        }
        var reason = window.prompt("Ban " + handle + "? They will not be able to sign in.\n\nReason (shown to them on the login screen):", "");
        if (reason === null) return;
        act(btn, API.adminSetBanned(u.id, true, reason), handle + " banned");
      }));
      var plus = !!u.isPlus;
      hint(body, plus ? "Campus+ member: 50 playlists of 500 videos, and a badge."
        : "Free tier: 5 playlists of 100 videos. Campus+ raises the limits and adds a badge.");
      row(body).appendChild(button(plus ? "Revoke Campus+" : "Grant Campus+", "", function (btn) {
        if (plus && !window.confirm("Revoke Campus+ from " + handle + "?")) return;
        act(btn, API.adminSetPlus(u.id, !plus), "Campus+ " + (plus ? "revoked from " : "granted to ") + handle);
      }));
    }

    body = section("moderation", "Moderation", !adm);
    var muted = !!(u.mutedUntil && new Date(u.mutedUntil).getTime() > Date.now());
    hint(body, muted
      ? "Muted until " + new Date(u.mutedUntil).toLocaleString() + ". Messages are refused by the database."
      : "Mute stops them sending messages for a set time, without suspending the account.");
    var mutes = row(body);
    if (muted) {
      mutes.appendChild(button("Clear mute", "", function (btn) {
        act(btn, API.adminSetMute(u.id, 0), "Mute cleared for " + handle);
      }));
    } else {
      [["10 min", 10], ["1 hr", 60], ["1 day", 1440], ["1 week", 10080], ["30 days", 43200]].forEach(function (pair) {
        if (!adm && pair[1] > 1440) return;
        var b = mutes.appendChild(button(pair[0], "", function (btn) {
          if (!window.confirm("Mute " + handle + " for " + pair[0] + "?")) return;
          act(btn, API.adminSetMute(u.id, pair[1]), handle + " muted for " + pair[0]);
        }));
        b.setAttribute("aria-label", "Mute for " + pair[0]);
      });
    }

    hint(body, "A warning sends them a notification and is saved to staff notes.");
    var warnLine = body.appendChild(el("div", "ac-inline"));
    var warn = input(warnLine, "Warning message", "Warning they'll see, e.g. no spam in chat", 240);
    warnLine.appendChild(button("Warn", "", function (btn) {
      var text = warn.value.trim();
      if (text.length < 3) return void UI.toast("Say what the warning is for.");
      busy(btn, API.adminWarn(u.id, text).then(function () {
        warn.value = "";
        UI.toast("Warned " + handle);
        drawNotes();
      }));
    }));

    hint(body, "Sign-out and profile clean-up");
    var tools = row(body);
    tools.appendChild(button("Sign out everywhere", "", function (btn) {
      if (!window.confirm("Sign " + handle + " out on every device?")) return;
      busy(btn, API.adminKick(u.id).then(function (r) {
        UI.toast(handle + " signed out (" + ((r && r.sessions) || 0) + " sessions)");
      }));
    }));
    [["Reset name", "name", "Reset " + handle + "'s display name?", "Name reset"],
      ["Clear bio", "bio", "Empty " + handle + "'s bio?", "Bio cleared"],
      ["Remove picture", "avatar", "Remove " + handle + "'s profile picture?", "Picture removed"]
    ].forEach(function (p) {
      tools.appendChild(button(p[0], "", function (btn) {
        if (!window.confirm(p[2])) return;
        act(btn, API.adminResetProfile(u.id, [p[1]]), p[3]);
      }));
    });

    hint(body, "Hide what they sent from every chat");
    var purge = row(body);
    [["Last hour", 1, "last hour"], ["Last 24 hours", 24, "last 24h"], ["Last 7 days", 168, "last 7 days"]].forEach(function (p) {
      if (!adm && p[1] > 24) return;
      var b = purge.appendChild(button(p[0], "is-danger", function (btn) {
        if (!window.confirm("Hide " + handle + "'s " + p[2] + " of messages?")) return;
        busy(btn, API.adminPurgeMessages(u.id, p[1]).then(function (r) {
          UI.toast(((r && r.hidden) || 0) + " messages hidden");
        }));
      }));
      b.setAttribute("aria-label", "Hide " + p[2] + " of messages");
    });

    /* Staff notes are never shown to the account holder. */
    body = section("notes", "Staff notes");
    hint(body, "Only staff can see these.");
    var notes = body.appendChild(el("div"));
    var noteLine = body.appendChild(el("div", "ac-inline"));
    var noteInput = input(noteLine, "New staff note", "Add a note about this account");
    noteLine.appendChild(button("Add", "", function (btn) {
      var text = noteInput.value.trim();
      if (!text) return;
      busy(btn, API.adminAddNote(u.id, text).then(function () {
        noteInput.value = "";
        drawNotes();
      }));
    }));

    var noteGeneration = 0;
    function drawNotes() {
      var generation = ++noteGeneration;
      function stale() { return generation !== noteGeneration || !host.contains(notes); }
      if (!notes.firstElementChild) A.state(notes, "Loading notes…", "", "loading");
      return API.adminListNotes(u.id).then(function (list) {
        if (stale()) return;
        if (!list || !list.length) return void A.state(notes, "No notes yet");
        notes.textContent = "";
        list.forEach(function (n) {
          var item = notes.appendChild(el("div", "ac-item"));
          item.appendChild(el("span", "ac-hint", "@" + (n.authorUsername || "unknown") + " · " + UI.formatWhen(new Date(n.createdAt).getTime())));
          item.appendChild(el("p", null, n.body));
          item.appendChild(button("Delete note", "btn-flat", function (btn) {
            if (!window.confirm("Delete this note?")) return;
            busy(btn, API.adminDeleteNote(n.id).then(drawNotes));
          }));
        });
      }).catch(function (err) {
        if (stale()) return;
        A.state(notes, "Could not load notes", err.message, "error")
          .appendChild(button("Retry", "", function () { notes.textContent = ""; drawNotes(); }));
      });
    }
    drawNotes();

    if (!adm) return;

    body = section("recovery", "Account recovery");
    hint(body, "Their password can never be shown, only a hash is stored. Set a new one for a lost password or a report; it signs them out everywhere. Copy it before you submit, because the box clears.");
    var pwLine = body.appendChild(el("div", "ac-inline"));
    var pw = input(pwLine, "New account password", "New password (min 8 characters)");
    pw.spellcheck = false;
    pw.minLength = 8;
    pwLine.appendChild(button("Generate", "", function () {
      pw.value = A.randomPassword();
      pw.focus();
    }));
    row(body).appendChild(button("Set new password", "btn-cta", function (btn) {
      var next = pw.value;
      if (next.length < 8) return void UI.toast("At least 8 characters.");
      if (!window.confirm("Set a new password for " + handle + "? This signs them out everywhere immediately.")) return;
      busy(btn, API.adminSetPassword(u.id, next).then(function () {
        pw.value = "";
        UI.toast("Password set for " + handle + ". Their sessions were cleared.");
      }));
    }));

    body = section("danger", "Danger zone");
    hint(body, "Deleting removes the profile, friends, messages and saved progress. It cannot be undone.");
    row(body).appendChild(button("Delete account", "is-danger", function (btn) {
      var typed = window.prompt("Type " + u.username + " to confirm deletion.");
      if (typed === null) return;
      if (typed.trim().toLowerCase() !== u.username.toLowerCase()) return void UI.toast("That didn't match. Nothing was deleted.");
      busy(btn, API.adminDeleteUser(u.id).then(function () {
        UI.toast(handle + " deleted");
        ctx.gone();
        ctx.reload();
      }));
    }));
  };
})();
