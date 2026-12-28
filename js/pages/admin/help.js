/* Help, plus the two sections with no console logic of their own. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var me = app.me, isAdmin = app.isAdmin, isDev = app.isDev;

    function loadHelp() {
      var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
      var mod = mac ? "⌘" : "Ctrl";
      var fallback = (window.SITE.defaults && window.SITE.defaults.adminKey) || "k";
      var adminKey = (window.Store.settings().adminKey || fallback).toUpperCase();

      var TAB_HELP = [
        ["Overview", "Counts for the whole site, the queues waiting on staff, and the " +
          "most-played titles across every account. Refreshes itself while you're on it."],
        ["Live", "Who is signed in right now and what they have open. Presence comes from " +
          "the player page, so it lags by up to a minute and stops when someone closes the tab. " +
          "It is not a location log — it only knows the game, not the person."],
        ["Users", "Every account ever made on the site, oldest included. Admins and up can create " +
          "an account here. Search accounts and open one to change its rank, suspend it or delete it. " +
          "A suspension is enforced in the database: friend requests, messages and calls are " +
          "refused, not merely hidden."],
        ["Support", "The ticket queue. “Needs a reply” is waiting on staff; " +
          "“waiting on them” means you have replied and it is with the user. " +
          "Replying moves it between those two by itself, so the queue stays honest without " +
          "anyone filing it."],
        ["Reports", "What people have reported — users, messages or games. A report about an " +
          "account can be acted on from the report itself, so you don't have to go and find them. " +
          "Marking one handled tells the reporter it was looked at."],
        ["Feedback", "One-way notes: bugs, ideas, game requests. Unlike a ticket, there is " +
          "no back-and-forth — you set a state and can leave one reply."],
        ["Sign-ins", "Admins and up. Sign-in history. A run of failures against one account is what a " +
          "break-in attempt looks like. On the Supabase backend only successes are visible; " +
          "the section says so when that applies."],
        ["Games", "Devs and the owner. Adds a title to the live catalogue without a commit and a " +
          "deploy, repoints one whose host moved, or hides one. It stores a pointer, not the " +
          "game files — those still have to be hosted somewhere."],
        ["Workbench", "Devs and the owner. A link out to a machine you've set up for this, reachable " +
          "from any device — full keyboard and mouse, direct and end-to-end encrypted. It " +
          "opens in its own tab; this page has no way to reach into it."],
        ["Game data", "A save editor for whatever a game has stored in your own browser. " +
          "It edits your copy only; nothing here touches anyone else's progress."],
        ["Audit log", "Every staff action, with who did it and when — rank changes, suspensions, " +
          "deletions, removed messages, closed reports, catalogue edits. Append-only, and it " +
          "records your actions too. Searchable."]
      ];

      var host = document.getElementById("help-tabs");
      host.textContent = "";
      TAB_HELP.forEach(function (pair) {
        /* Don't document a tab this account can't open. */
        if ((pair[0] === "Games" || pair[0] === "Workbench") && !isDev) return;
        if (pair[0] === "Sign-ins" && !isAdmin) return;
        var dt = UI.el("dt", null, pair[0]);
        var dd = UI.el("dd");
        dd.textContent = pair[1];
        host.appendChild(dt);
        host.appendChild(dd);
      });

      var KEYS = [
        [mod + " + " + adminKey, "Jump straight to this console", "anywhere, even mid-game", true],
        ["Esc", "Close the finder, the settings sheet or the sidebar", "anywhere"],
        ["/", "Jump to the search box", "anywhere"],
        ["K", "Open the finder — search every game by name", "anywhere"],
        ["R", "Play something at random", "anywhere"],
        ["?", "Open quick settings", "anywhere"],
        ["P", "Play, or reload the game", "a game page"],
        ["F", "Pin the title you're on", "a game page"]
      ];

      var body = document.getElementById("help-keys");
      body.textContent = "";
      KEYS.forEach(function (row) {
        var tr = UI.el("tr");
        var kb = UI.el("td");
        kb.appendChild(UI.el("kbd", null, row[0]));
        if (row[3]) kb.appendChild(UI.el("span", "ac-hint", " staff only"));
        tr.appendChild(kb);
        tr.appendChild(UI.el("td", null, row[1]));
        tr.appendChild(UI.el("td", "dimmer", row[2]));
        body.appendChild(tr);
      });

      var RANK_HELP = [
        ["user", "The default. No console."],
        ["mod", "Reports, feedback, support, the live view and staff notes. On accounts " +
          "below them: warn, mute for up to a day, sign out of every device, reset a rule-breaking " +
          "name, bio or picture, and hide up to 24 hours of their messages. Cannot change ranks, " +
          "suspend or ban."],
        ["admin", "Everything a mod has, plus creating accounts, ranks up to mod, suspensions, bans, Campus+, " +
          "new passwords, deletions, announcements, the sign-in log, and longer mutes and " +
          "message clean-ups. Cannot promote anyone to admin."],
        ["dev", "Everything an admin has, plus ranks up to admin (devs manage admins), the " +
          "game catalogue and workbench, and the site switches: maintenance mode, closing " +
          "sign-ups, and making every open tab reload. Only the owner makes devs."],
        ["owner", "Everything. Set by the server from the " +
          "configured owner name, never granted through this panel. The owner cannot be " +
          "demoted, suspended or deleted by anyone, including another owner — it exists so " +
          "there is always one account that a compromised admin cannot lock out."]
      ];

      var rankHost = document.getElementById("help-ranks");
      rankHost.textContent = "";
      RANK_HELP.forEach(function (pair) {
        var dt = UI.el("dt", null, pair[0]);
        if (pair[0] === me.role) dt.appendChild(UI.el("span", "ac-hint", " (you)"));
        rankHost.appendChild(dt);
        rankHost.appendChild(UI.el("dd", null, pair[1]));
      });

      var NOTES = [
        "Every permission here is checked again on the server, in the same function " +
          "that performs the action. A hidden button is a convenience, not a lock.",
        "You can only act on someone below your own rank, and you can never grant your " +
          "own rank. That is why a row for another admin offers you nothing.",
        "Suspending is enforced by the database, not the interface: a suspended account " +
          "is refused friend requests, messages and calls even if it keeps a valid session.",
        "Admins can set a new password for an account below them from the Users section; " +
          "the old one can never be shown.",
        "Admins and owners can change the console shortcut in Settings — the " +
          "letter only, " + mod + " is fixed. The picker marks which letters the " +
          "browser already wants, and which of those it will not give up at all.",
        "Support tickets and feedback are different things on purpose. Feedback is a " +
          "note you file; a ticket is a conversation that stays open until someone closes it.",
        "Adding a game through the Games section points at files hosted elsewhere. If that " +
          "host goes away, so does the game — the catalogue entry is a link, not a copy.",
        "Messages are stored in plain text and moderators can read and remove them. " +
          "Removing one is recorded in the audit trail under your name."
      ];

      var notes = document.getElementById("help-notes");
      notes.textContent = "";
      NOTES.forEach(function (text) { notes.appendChild(UI.el("li", null, text)); });
    }

    return {
      help: { load: loadHelp },
      workbench: { load: function () {} },
      /* The save editor lives in page-gamedata.js. */
      gamedata: { load: function () { if (window.initGameData) return window.initGameData(); } }
    };
  });
})();
