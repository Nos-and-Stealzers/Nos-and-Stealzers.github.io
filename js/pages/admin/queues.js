/* The three inboxes: reports, support tickets and feedback. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var API = window.API;
    var el = A.el, byId = A.byId, button = A.button, busy = A.busy, me = app.me;

    function after(btn, request, message, sections) {
      busy(btn, request.then(function () {
        if (message) UI.toast(message);
        sections.forEach(app.load);
      }));
    }

    /* A segmented filter. Returns a reader for the chosen value. */
    function filter(attr, section) {
      var buttons = Array.from(document.querySelectorAll("[data-" + attr + "]"));
      var value = buttons[0].dataset[attr];
      buttons.forEach(function (b) {
        b.addEventListener("click", function () {
          value = b.dataset[attr];
          buttons.forEach(function (o) { o.setAttribute("aria-pressed", o === b ? "true" : "false"); });
          app.refilter(section);
        });
      });
      return function () { return value; };
    }

    /* Show queue depth on each filter so nothing waits unnoticed. */
    function counts(attr, numbers) {
      document.querySelectorAll("[data-" + attr + "]").forEach(function (b) {
        var n = (numbers && numbers[b.dataset[attr]]) || 0;
        var label = b.querySelector(".lbl");
        b.dataset.label = b.dataset.label || label.textContent;
        label.textContent = b.dataset.label + (n ? " (" + n + ")" : "");
      });
    }

    function card(tags, title, meta, text) {
      var item = el("article", "ac-item");
      var top = item.appendChild(el("div", "ac-item-head"));
      tags.forEach(function (t) { top.appendChild(el("span", "ac-tag is-" + t[1], t[0])); });
      top.appendChild(title);
      item.appendChild(el("p", "ac-hint", meta));
      item.appendChild(el("p", "ac-item-body", text));   // untrusted: textContent only
      return item;
    }

    function fill(host, items, emptyTitle, emptyNote, make) {
      if (!items.length) return void A.state(host, emptyTitle, emptyNote);
      host.textContent = "";
      items.forEach(function (i) { host.appendChild(make(i)); });
    }

    function queue(section, listId, read, fetch, paint) {
      var begin = A.latest();
      return {
        lists: [listId],
        load: function () {
          var state = read();
          var current = begin(read);
          return fetch(state).then(function (res) {
            if (!current()) return false;
            paint(byId(listId), res, state);
          });
        }
      };
    }

    /* ---------------------------------------------------------- reports */

    function reportCard(r) {
      var title = el(r.kind === "user" ? "a" : "strong", "ac-item-title", r.target);
      if (r.kind === "user") title.href = "profile.html?u=" + encodeURIComponent(String(r.target).replace(/^@/, ""));
      var item = card([[r.kind, "plain"]], title, UI.formatWhen(r.at) + " · reported by " + r.reporter, r.reason);
      var acts = item.appendChild(el("div", "btn-row"));
      var open = r.state === "open";
      acts.appendChild(button(open ? "Mark handled" : "Reopen", "btn-cta", function (btn) {
        after(btn, API.adminCloseReport(r.id, open ? "closed" : "open"), "", ["reports", "overview"]);
      }));
      /* Offered only for an account you outrank; the server refuses others. */
      var s = r.subject;
      if (s && app.isAdmin && s.id !== me.id && A.rankOf(me.role) > A.rankOf(s.role)) {
        var next = s.state === "suspended" ? "active" : "suspended";
        acts.appendChild(button((next === "suspended" ? "Suspend @" : "Restore @") + s.username,
          next === "suspended" ? "is-danger" : "", function (btn) {
            if (next === "suspended" && !window.confirm("Suspend @" + s.username + "?")) return;
            after(btn, API.adminUpdateUser(s.id, { state: next }), "@" + s.username + " " + next, ["reports"]);
          }));
      }
      return item;
    }

    var reportState = filter("state", "reports");

    /* --------------------------------------------------------- feedback */

    var KINDS = { bug: "Bug", game: "Game", idea: "Idea", other: "Other" };
    var FB_STATES = [["Looking into it", "triaged"], ["Done", "done"], ["Won't do", "declined"]];

    function feedbackCard(f) {
      var item = card([[KINDS[f.kind] || f.kind, "plain"]], el("strong", "ac-item-title", f.subject),
        UI.formatWhen(f.at) + " · from " + f.from, f.body);
      if (f.gameId) {
        var line = item.appendChild(el("p", "ac-hint", "Game: "));
        var g = window.Catalog.byId(f.gameId);
        if (g) {
          var a = line.appendChild(el("a", null, g.title));
          a.href = UI.playHref(g);
        } else line.appendChild(document.createTextNode(f.gameId));
      }
      if (f.agent) item.appendChild(el("p", "ac-hint", f.agent.slice(0, 110)));
      if (f.reply) item.appendChild(el("p", "note-reply", f.reply));
      var acts = item.appendChild(el("div", "btn-row"));
      acts.appendChild(button(f.reply ? "Edit reply" : "Reply", "btn-cta", function (btn) {
        var text = window.prompt("Reply to “" + f.subject + "”", f.reply || "");
        if (text === null) return;
        after(btn, API.adminUpdateFeedback(f.id, { reply: text.trim() }), "Reply sent", ["feedback"]);
      }));
      FB_STATES.forEach(function (pair) {
        if (pair[1] === f.state) return;
        acts.appendChild(button(pair[0], "", function (btn) {
          after(btn, API.adminUpdateFeedback(f.id, { state: pair[1] }), "Marked " + pair[0].toLowerCase(), ["feedback", "overview"]);
        }));
      });
      return item;
    }

    var fbState = filter("fb", "feedback");

    /* ---------------------------------------------------------- support */

    function ticketCard(t) {
      var item = card(
        [[t.priority + " priority", t.priority === "high" ? "bad" : "plain"], [t.category, "plain"]],
        el("strong", "ac-item-title", t.subject),
        UI.formatWhen(t.updatedAt) + " · " + t.from + " · " + t.replies + " message" + (t.replies === 1 ? "" : "s"),
        t.opening || "");
      /* The conversation loads on demand. */
      var thread = item.appendChild(el("div", "ticket-thread"));
      thread.hidden = true;
      var acts = item.appendChild(el("div", "btn-row"));
      var toggle = acts.appendChild(button("Open thread", "", function () {
        if (!thread.hidden) {
          thread.hidden = true;
          toggle.textContent = "Open thread";
          return;
        }
        thread.hidden = false;
        A.state(thread, "Loading messages…", "", "loading");
        busy(toggle, API.ticket(t.id).then(function (res) {
          if (!res.messages.length) A.state(thread, "No messages yet");
          else thread.textContent = "";
          res.messages.forEach(function (m) {
            var wrap = thread.appendChild(el("div", "tmsg" + (m.staff ? " is-staff" : "")));
            wrap.appendChild(el("span", "who", (m.staff ? "Staff · " : "") + m.author + " · " + UI.formatWhen(m.at)));
            wrap.appendChild(el("div", "body", m.body));
          });
          toggle.textContent = "Hide thread";
        }).catch(function (err) {
          thread.hidden = true;
          throw err;
        }));
      }));
      acts.appendChild(button("Reply", "btn-cta", function (btn) {
        var text = window.prompt("Reply to “" + t.subject + "”");
        if (text === null || !text.trim()) return;
        after(btn, API.replyTicket(t.id, text.trim()), "Reply sent", ["support"]);
      }));
      var closed = t.state === "closed";
      acts.appendChild(button(closed ? "Reopen" : "Close ticket", "", function (btn) {
        if (!closed && !window.confirm("Close “" + t.subject + "”?")) return;
        after(btn, API.updateTicket(t.id, { state: closed ? "open" : "closed" }), "", ["support", "overview"]);
      }));
      var high = t.priority === "high";
      acts.appendChild(button(high ? "Lower priority" : "Raise priority", "btn-flat", function (btn) {
        after(btn, API.updateTicket(t.id, { priority: high ? "normal" : "high" }), "", ["support"]);
      }));
      return item;
    }

    var supState = filter("sup", "support");

    return {
      reports: queue("reports", "report-list", reportState, function (s) { return API.adminReports(s); }, function (host, res, s) {
        fill(host, res.reports, s === "open" ? "No open reports" : "No closed reports yet", s === "open" ? "Quiet day." : "", reportCard);
      }),
      feedback: queue("feedback", "fb-list", fbState, function (s) { return API.adminFeedback(s); }, function (host, res) {
        counts("fb", res.counts);
        fill(host, res.feedback, "Nothing here", "No feedback in this state.", feedbackCard);
      }),
      support: queue("support", "sup-list", supState, function (s) { return API.adminTickets(s); }, function (host, res) {
        counts("sup", res.counts);
        fill(host, res.tickets, "Nothing here", "No tickets in this state.", ticketCard);
      })
    };
  });
})();
