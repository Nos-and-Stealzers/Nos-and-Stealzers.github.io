/* App chrome: the fixed rail, the mobile topbar/tabbar, the settings sheet,
   the finder palette and the global shortcuts. Every page mounts this by
   dropping <div data-shell="chrome"></div> as its first body element. */
(function () {
  "use strict";

  var SITE = window.SITE;
  var el = window.UI.el;

  var NAV = [
    { label: "Play", items: [
      { href: "index.html", icon: "◧", label: "Home" },
      { href: "browse.html", icon: "▤", label: "All games", count: function () { return window.Catalog.all.length; } },
      { href: "minecraft.html", icon: "⛏", label: "Minecraft!" },
      { href: "sponsored.html", icon: "▶", label: "Sponsored", tag: "New" },
      { href: "library.html", icon: "★", label: "My games", count: function () { return window.Store.favorites().length; } }
    ] },
    { label: "Extras", items: [
      { href: "plus.html", icon: "✦", label: "Campus+" },
      { href: "lounge.html", icon: "◆", label: "Arcade Lounge" }
    ] }
  ];

  var HELP_NAV = [
    { href: "support.html", icon: "?", label: "Help and support" },
    { href: "feedback.html", icon: "✎", label: "Send feedback" },
    { href: "about.html", icon: "ⓘ", label: "About the arcade" }
  ];

  /* Related pages share one menu entry and a row of tabs at the top of each.
     The first link in a group is the one the menu points to. */
  var GROUPS = [
    { name: "Games", links: [["browse.html", "All games"], ["categories.html", "Categories"]] },
    { name: "My games", links: [["library.html", "Pinned and history"], ["stats.html", "Activity"]] },
    { name: "Minecraft", links: [["minecraft.html", "Versions"], ["skin-converter.html", "Skin converter"], ["patentsmp.html", "Server"]] },
    { name: "Campus+", links: [["plus.html", "Perks and mods"], ["campus-plus.html", "Videos"], ["ai.html", "Campus AI"]] },
    { name: "Help", links: [["support.html", "Help"], ["feedback.html", "Feedback"], ["about.html", "About"]] },
    /* No tabs on messages.html itself: the chat fills the screen. */
    { name: "Social", skip: "messages.html", links: [["friends.html", "Friends"], ["messages.html", "Messages"], ["notifications.html", "Notifications"]] }
  ];

  function groupOf(file) {
    return GROUPS.filter(function (g) {
      return g.links.some(function (l) { return l[0] === file; });
    })[0];
  }

  /* Is `href` the menu entry that stands for the page we're on? */
  function covers(href, here) {
    if (href === here) return true;
    var g = groupOf(here);
    return !!g && g.name !== "Social" && g.name !== "Help" && g.links[0][0] === href;
  }

  /* Social always shows once a backend answers, signed in or not — hiding it
     when signed out just makes the features undiscoverable. Clicking through
     signed out lands on the sign-in page, which is the point. */
  var SOCIAL_NAV = [
    { href: "friends.html", icon: "◆", label: "Friends", badge: "requests" },
    { href: "messages.html", icon: "✉", label: "Messages", badge: "messages" },
    { href: "notifications.html", icon: "◈", label: "Notifications", badge: "notifications" }
  ];

  var ACCOUNT_NAV = [
    { href: "profile.html", icon: "◉", label: "My profile" },
    { href: "settings.html", icon: "⚙", label: "Settings" },
    { href: "admin.html", icon: "▲", label: "Admin", staffOnly: true }
  ];

  var TABS = [
    { href: "index.html", icon: "◧", label: "Home" },
    { href: "browse.html", icon: "▤", label: "Games" },
    { href: "minecraft.html", icon: "⛏", label: "Minecraft" },
    { href: "library.html", icon: "★", label: "My games" }
  ];

  function page() {
    var file = window.location.pathname.split("/").pop();
    return file === "" ? "index.html" : file;
  }

  var rail, scrim;

  /* ------------------------------------------------------------------ rail */

  function buildRail(here) {
    var aside = el("aside", "rail");
    aside.id = "rail";

    var brand = el("a", "rail-brand");
    brand.href = "index.html";
    brand.appendChild(el("span", "mark", SITE.mark));
    var names = el("span");
    names.appendChild(el("span", "name", SITE.name));
    names.appendChild(el("span", "sub", "Pick a game. Make it yours."));
    brand.appendChild(names);
    aside.appendChild(brand);

    var search = el("div", "rail-search");
    var box = el("div", "box");
    var input = el("input");
    input.type = "search";
    input.placeholder = "Search titles";
    input.setAttribute("aria-label", "Search games");
    input.id = "rail-q";
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && input.value.trim()) {
        window.location.href = "browse.html?q=" + encodeURIComponent(input.value.trim());
      }
    });
    box.appendChild(input);
    box.appendChild(el("span", "hint", "/"));
    search.appendChild(box);
    aside.appendChild(search);

    var nav = el("nav", "rail-nav");
    nav.setAttribute("aria-label", "Sections");

    NAV.forEach(function (group) {
      nav.appendChild(el("span", "label", group.label));
      group.items.forEach(function (item) { nav.appendChild(navLink(item, here)); });
    });

    /* Social + account sections fill in once Session settles. */
    var social = el("div");
    social.id = "rail-social";
    social.hidden = true;
    nav.appendChild(social);

    var account = el("div");
    account.id = "rail-account-nav";
    nav.appendChild(account);

    var extras = el("details", "rail-extras");
    extras.appendChild(el("summary", null, "Help"));
    HELP_NAV.forEach(function (item) {
      if (item.href === here) extras.open = true;
      extras.appendChild(navLink(item, here));
    });
    nav.appendChild(extras);

    aside.appendChild(nav);

    var foot = el("div", "rail-foot");

    var row = el("div", "row");
    var dice = el("button", "btn", "⇢ Random");
    dice.type = "button";
    dice.title = "Play something at random";
    dice.addEventListener("click", playRandom);

    var gear = el("button", "btn btn-sq", "⚙");
    gear.type = "button";
    gear.title = "Quick settings";
    gear.setAttribute("aria-label", "Quick settings");
    gear.setAttribute("aria-expanded", "false");
    gear.addEventListener("click", function () { toggleQuick(gear); });

    row.appendChild(dice);
    row.appendChild(gear);
    foot.appendChild(row);

    var quick = el("div", "quick");
    quick.id = "rail-quick";
    quick.hidden = true;
    foot.appendChild(quick);

    var accountFoot = el("div");
    accountFoot.id = "rail-account";
    foot.appendChild(accountFoot);

    var meta = el("div", "meta");
    meta.appendChild(el("div", null, window.Catalog.all.length + " titles indexed"));
    meta.appendChild(el("div", null, "press K to jump"));
    foot.appendChild(meta);
    aside.appendChild(foot);

    return aside;
  }

  function navLink(item, here) {
    var a = el("a");
    a.href = item.href;
    a.appendChild(el("span", "ico", item.icon));
    a.appendChild(el("span", null, item.label));
    if (item.count) {
      a.appendChild(el("span", "n", item.count()));
    }
    if (item.tag) {
      a.appendChild(el("span", "nav-tag", item.tag));
    }
    if (item.badge) {
      var b = el("span", "badge");
      b.dataset.badge = item.badge;
      b.hidden = true;
      a.appendChild(b);
    }
    if (covers(item.href, here)) a.setAttribute("aria-current", "page");
    return a;
  }

  /* ------------------------------------------------------- account block */

  function actionLink(href, icon, label, className) {
    var a = el("a", className || null);
    a.href = href;
    a.appendChild(el("span", "ico", icon));
    a.appendChild(el("span", null, label));
    return a;
  }

  function buildAccountBlock(here) {
    var social = document.getElementById("rail-social");
    var account = document.getElementById("rail-account-nav");
    var foot = document.getElementById("rail-account");
    if (!account) return;

    var hasBackend = window.Session && window.Session.backend;
    var user = hasBackend ? window.Session.user : null;

    /* ---- social ---- */
    if (social) {
      social.innerHTML = "";
      social.hidden = !hasBackend;
      if (hasBackend) {
        social.appendChild(el("span", "label", "Social"));
        SOCIAL_NAV.forEach(function (item) { social.appendChild(navLink(item, here)); });
      }
    }

    /* ---- account ---- */
    account.innerHTML = "";
    account.appendChild(el("span", "label", "Account"));

    if (hasBackend && !user) {
      account.appendChild(actionLink("login.html", "→", "Sign in", "signin"));
      account.appendChild(actionLink("signup.html", "＋", "Create account"));
    } else if (user) {
      ACCOUNT_NAV.forEach(function (item) {
        if (item.staffOnly && !window.Session.isStaff()) return;
        account.appendChild(navLink(item, here));
      });
    }

    /* Display preferences work with no backend and no account, so this entry
       is here unconditionally — it's the one people hunt for. */
    var prefs = el("a");
    prefs.href = "#";
    prefs.appendChild(el("span", "ico", "◐"));
    prefs.appendChild(el("span", null, "Display & skins"));
    prefs.addEventListener("click", function (event) {
      event.preventDefault();
      openSettings();
    });
    account.appendChild(prefs);

    /* ---- identity strip in the rail foot ---- */
    if (foot) {
      foot.innerHTML = "";
      if (user) {
        var who = el("a", "whoami");
        who.href = "profile.html";
        var pic = window.SocialUI && window.SocialUI.avatar
          ? window.SocialUI.avatar(user)
          : (function () { var s = el("span", "avatar"); s.appendChild(window.Art.avatar(user.username)); return s; })();
        who.appendChild(pic);
        var names = el("span", "names");
        names.appendChild(el("span", "n1", user.displayName || user.username));
        names.appendChild(el("span", "n2", "@" + user.username +
          (user.role !== "user" ? " · " + user.role : "")));
        who.appendChild(names);
        foot.appendChild(who);

        var out = el("button", "btn btn-sm btn-flat", "Sign out");
        out.type = "button";
        out.style.width = "100%";
        out.style.marginTop = "0.5rem";
        out.addEventListener("click", function () {
          out.disabled = true;
          window.Session.logout().then(function () { window.location.reload(); });
        });
        foot.appendChild(out);
      } else if (hasBackend) {
        var cta = el("a", "btn btn-cta", "Sign in");
        cta.href = "login.html";
        cta.style.width = "100%";
        foot.appendChild(cta);
      }
    }

    paintBadges(window.Session ? window.Session.badges : null);
  }

  function paintBadges(counts) {
    document.querySelectorAll("[data-badge]").forEach(function (node) {
      var n = (counts && counts[node.dataset.badge]) || 0;
      node.textContent = n > 99 ? "99+" : String(n);
      node.hidden = n === 0;
    });
  }

  /* Toast when something new lands mid-session. `seen` starts null so the
     first poll after a page load never fires — otherwise every navigation
     would re-announce everything already waiting. */
  var seen = null;

  function announce(counts) {
    if (!counts) return;
    var total = (counts.notifications || 0) + (counts.messages || 0);
    if (seen !== null && total > seen) {
      var fresh = total - seen;
      window.UI.toast(fresh === 1 ? "1 new notification" : fresh + " new notifications");
      pulse();
    }
    seen = total;
  }

  function pulse() {
    document.querySelectorAll('[data-badge="notifications"], [data-badge="messages"]')
      .forEach(function (node) {
        if (node.hidden) return;
        node.classList.remove("pop");
        void node.offsetWidth;      // restart the animation
        node.classList.add("pop");
      });
  }

  /* -------------------------------------------------------- mobile chrome */

  function buildTopbar() {
    var bar = el("header", "topbar");
    var burger = el("button", "btn btn-sq", "≡");
    burger.type = "button";
    burger.setAttribute("aria-label", "Open menu");
    burger.setAttribute("aria-controls", "rail");
    burger.setAttribute("aria-expanded", "false");
    burger.addEventListener("click", function () { toggleRail(true); });
    bar.appendChild(burger);

    bar.appendChild(el("span", "mark", SITE.mark));
    bar.appendChild(el("span", "name", SITE.name));

    var spacer = el("span");
    spacer.style.flex = "1";
    bar.appendChild(spacer);

    var find = el("button", "btn btn-sq", "⌕");
    find.type = "button";
    find.setAttribute("aria-label", "Find a game");
    find.addEventListener("click", openFinder);
    bar.appendChild(find);

    /* Bell with its own badge — the mobile equivalent of the rail entry. */
    var bell = el("a", "btn btn-sq bell");
    bell.href = "notifications.html";
    bell.setAttribute("aria-label", "Notifications");
    bell.appendChild(el("span", null, "◈"));
    var mark = el("span", "badge dot-badge");
    mark.dataset.badge = "notifications";
    mark.hidden = true;
    bell.appendChild(mark);
    bar.appendChild(bell);

    return bar;
  }

  function buildTabbar(here) {
    var nav = el("nav", "tabbar");
    nav.setAttribute("aria-label", "Primary");
    TABS.forEach(function (tab) {
      var a = el("a");
      a.href = tab.href;
      a.appendChild(el("span", "ico", tab.icon));
      a.appendChild(el("span", null, tab.label));
      if (covers(tab.href, here)) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    /* Everything else is one tap away in the side menu. */
    var menu = el("button");
    menu.type = "button";
    menu.id = "tab-menu";
    menu.setAttribute("aria-controls", "rail");
    menu.setAttribute("aria-expanded", "false");
    menu.appendChild(el("span", "ico", "≡"));
    menu.appendChild(el("span", null, "Menu"));
    menu.addEventListener("click", function () { toggleRail(true, menu); });
    nav.appendChild(menu);
    return nav;
  }

  function buildPageTabs(here) {
    var group = groupOf(here);
    var main = document.getElementById("main");
    if (!group || !main || group.skip === here) return;
    var nav = el("nav", "page-tabs");
    nav.setAttribute("aria-label", group.name + " pages");
    group.links.forEach(function (link) {
      var a = el("a", null, link[1]);
      a.href = link[0];
      if (link[0] === here) a.setAttribute("aria-current", "page");
      nav.appendChild(a);
    });
    main.insertBefore(nav, main.firstChild);
  }

  var opener = null;

  function toggleRail(open, from) {
    if (!rail) return;
    var was = rail.classList.contains("open");
    rail.classList.toggle("open", open);
    scrim.hidden = !open;
    document.querySelectorAll('[aria-controls="rail"]').forEach(function (button) {
      button.setAttribute("aria-expanded", open ? "true" : "false");
    });
    if (open) {
      opener = from || document.querySelector(".topbar .btn");
      var first = rail.querySelector(".rail-nav a");
      if (first) first.focus({ preventScroll: true });
    } else if (was && opener) {
      opener.focus({ preventScroll: true });
    }
  }

  /* ------------------------------------------------------- quick settings */

  /* The gear used to open the same modal as the full Settings page, which was both redundant and slower than just… */
  function toggleQuick(gear) {
    var panel = document.getElementById("rail-quick");
    if (!panel) return;

    var open = panel.hidden;
    panel.hidden = !open;
    gear.setAttribute("aria-expanded", open ? "true" : "false");
    if (!open) return;

    panel.innerHTML = "";
    var s = window.Store.settings();

    /* --- skins --- */
    panel.appendChild(el("span", "label", "Skin"));
    var swatches = el("div", "quick-skins");
    SITE.skins.forEach(function (skin) {
      var b = el("button", "quick-skin");
      b.type = "button";
      b.title = skin.label;
      b.setAttribute("aria-label", skin.label);
      b.setAttribute("aria-pressed", s.skin === skin.id ? "true" : "false");
      b.style.background = "linear-gradient(135deg," + skin.chips[0] + " 55%," +
                           skin.chips[1] + " 55%)";
      b.addEventListener("click", function () {
        window.Store.setSetting("skin", skin.id);
        document.documentElement.setAttribute("data-skin", skin.id);
        swatches.querySelectorAll(".quick-skin").forEach(function (n) {
          n.setAttribute("aria-pressed", n === b ? "true" : "false");
        });
      });
      swatches.appendChild(b);
    });
    panel.appendChild(swatches);

    /* --- text size --- */
    panel.appendChild(el("span", "label", "Text"));
    var sizes = el("div", "quick-seg");
    [["normal", "A"], ["large", "A"], ["huge", "A"]].forEach(function (pair, i) {
      var b = el("button", "quick-size", pair[1]);
      b.type = "button";
      b.style.fontSize = [0.75, 0.9, 1.1][i] + "rem";
      b.title = pair[0];
      b.setAttribute("aria-label", "Text size " + pair[0]);
      b.setAttribute("aria-pressed", s.textSize === pair[0] ? "true" : "false");
      b.addEventListener("click", function () {
        window.Store.setSetting("textSize", pair[0]);
        document.documentElement.setAttribute("data-text", pair[0]);
        sizes.querySelectorAll(".quick-size").forEach(function (n) {
          n.setAttribute("aria-pressed", n === b ? "true" : "false");
        });
      });
      sizes.appendChild(b);
    });
    panel.appendChild(sizes);

    /* --- switches --- */
    [
      ["motion", "Animations", "data-motion"],
      ["lite", "Lite mode", "data-lite"]
    ].forEach(function (spec) {
      var row = el("label", "quick-row");
      row.appendChild(el("span", null, spec[1]));
      var wrap = el("span", "toggle");
      var input = el("input");
      input.type = "checkbox";
      input.checked = !!s[spec[0]];
      input.addEventListener("change", function () {
        window.Store.setSetting(spec[0], input.checked);
        document.documentElement.setAttribute(spec[2], input.checked ? "on" : "off");
      });
      wrap.appendChild(input);
      wrap.appendChild(el("i"));
      row.appendChild(wrap);
      panel.appendChild(row);
    });

    var more = el("a", "quick-more", "All settings →");
    more.href = "settings.html";
    panel.appendChild(more);
  }

  /* -------------------------------------------------------------- settings */

  var sheet = null;

  function opt(k, d, control) {
    var row = el("div", "opt");
    var text = el("div");
    text.appendChild(el("div", "k", k));
    if (d) text.appendChild(el("div", "d", d));
    row.appendChild(text);
    row.appendChild(control);
    return row;
  }

  function toggle(checked, onChange) {
    var wrap = el("label", "toggle");
    var input = el("input");
    input.type = "checkbox";
    input.checked = !!checked;
    input.addEventListener("change", function () { onChange(input.checked); });
    wrap.appendChild(input);
    wrap.appendChild(el("i"));
    return wrap;
  }

  function buildSettings() {
    var root = el("div", "sheet");
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Settings");

    var card = el("div", "sheet-card");
    var head = el("div", "sheet-head");
    head.appendChild(el("span", "label", "Settings"));
    var x = el("button", "btn btn-sq", "✕");
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.addEventListener("click", closeSettings);
    head.appendChild(x);
    card.appendChild(head);

    var body = el("div", "sheet-body");
    var s = window.Store.settings();

    var skins = el("div", "skins");
    SITE.skins.forEach(function (skin) {
      var b = el("button", "skin");
      b.type = "button";
      b.title = skin.label;
      b.setAttribute("aria-label", skin.label + " skin");
      b.setAttribute("aria-pressed", s.skin === skin.id ? "true" : "false");
      skin.chips.forEach(function (c) {
        var i = el("i");
        i.style.background = c;
        b.appendChild(i);
      });
      b.addEventListener("click", function () {
        window.Store.setSetting("skin", skin.id);
        document.documentElement.setAttribute("data-skin", skin.id);
        skins.querySelectorAll(".skin").forEach(function (node) {
          node.setAttribute("aria-pressed", node === b ? "true" : "false");
        });
        window.UI.toast("Skin · " + skin.label);
      });
      skins.appendChild(b);
    });
    body.appendChild(opt("Skin", "Five palettes. Saved on this device.", skins));

    body.appendChild(opt("Lite mode", "Kills motion and the grid overlay on slow machines.",
      toggle(s.lite, function (on) {
        window.Store.setSetting("lite", on);
        document.documentElement.setAttribute("data-lite", on ? "on" : "off");
      })));

    body.appendChild(opt("Auto fullscreen", "Expand the stage as soon as a game loads.",
      toggle(s.autoFullscreen, function (on) { window.Store.setSetting("autoFullscreen", on); })));

    body.appendChild(opt("Confirm new-tab launches", "Ask before opening a game outside the page.",
      toggle(s.confirmExternal, function (on) { window.Store.setSetting("confirmExternal", on); })));

    var acts = el("div", "row");
    acts.style.display = "flex";
    acts.style.gap = "0.35rem";
    [["Export", exportSave], ["Import", importSave], ["Wipe", wipe]].forEach(function (pair) {
      var b = el("button", "btn btn-sm", pair[0]);
      b.type = "button";
      b.addEventListener("click", pair[1]);
      acts.appendChild(b);
    });
    body.appendChild(opt("Your data", "Pins, history and playtime never leave this browser.", acts));

    var keys = el("p", "tiny dimmer");
    keys.style.margin = "1rem 0 0";
    keys.innerHTML =
      "<kbd>/</kbd> search &nbsp; <kbd>K</kbd> finder &nbsp; <kbd>R</kbd> random &nbsp; " +
      "<kbd>P</kbd> play &nbsp; <kbd>F</kbd> pin &nbsp; <kbd>Esc</kbd> close";
    body.appendChild(keys);

    card.appendChild(body);
    root.appendChild(card);
    root.addEventListener("click", function (e) { if (e.target === root) closeSettings(); });
    document.body.appendChild(root);
    return root;
  }

  function openSettings() {
    if (!sheet) sheet = buildSettings();
    sheet.hidden = false;
    var first = sheet.querySelector(".skin");
    if (first) first.focus();
  }
  function closeSettings() { if (sheet) sheet.hidden = true; }

  function exportSave() {
    var blob = new Blob([JSON.stringify(window.Store.exportAll(), null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "arcade-hub-" + new Date().toISOString().slice(0, 10) + ".json";
    a.click();
    URL.revokeObjectURL(a.href);
    window.UI.toast("Save exported");
  }

  function importSave() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          window.Store.importAll(JSON.parse(String(reader.result)));
          window.UI.toast("Save imported");
          window.setTimeout(function () { window.location.reload(); }, 450);
        } catch (err) {
          window.UI.toast("Could not read that file");
        }
      };
      reader.readAsText(file);
    });
    input.click();
  }

  function wipe() {
    if (window.confirm("Erase pins, history and playtime on this device?")) {
      window.Store.resetAll();
      window.location.reload();
    }
  }

  /* ---------------------------------------------------------------- finder */

  var finder = null, finderInput = null, hits = [], hitList = null, cursor = 0;

  function buildFinder() {
    var root = el("div", "finder");
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Find a game");

    var card = el("div", "finder-card");
    finderInput = el("input");
    finderInput.type = "search";
    finderInput.placeholder = "Type a title…";
    finderInput.setAttribute("aria-label", "Type a title");
    card.appendChild(finderInput);

    hitList = el("ul", "hits");
    card.appendChild(hitList);

    var foot = el("div", "finder-foot");
    foot.innerHTML = "<span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>⏎</kbd> open</span>" +
      "<span><kbd>Esc</kbd> close</span>";
    card.appendChild(foot);

    root.appendChild(card);
    root.addEventListener("click", function (e) { if (e.target === root) closeFinder(); });

    finderInput.addEventListener("input", function () { fillFinder(finderInput.value); });
    finderInput.addEventListener("keydown", function (event) {
      if (event.key === "ArrowDown") { event.preventDefault(); moveCursor(1); }
      else if (event.key === "ArrowUp") { event.preventDefault(); moveCursor(-1); }
      else if (event.key === "Enter" && hits[cursor]) {
        window.location.href = window.UI.playHref(hits[cursor]);
      }
    });

    document.body.appendChild(root);
    return root;
  }

  function fillFinder(query) {
    var Catalog = window.Catalog;
    hits = query.trim()
      ? Catalog.search(query).slice(0, 14)
      : Catalog.recentGames(5).concat(Catalog.daily(9));
    hits = hits.filter(function (g, i, arr) { return arr.indexOf(g) === i; }).slice(0, 14);
    cursor = 0;
    hitList.innerHTML = "";

    if (!hits.length) {
      var li = el("li");
      var p = el("span", "tiny dimmer", "No titles match that.");
      p.style.display = "block";
      p.style.padding = "0.8rem 1rem";
      li.appendChild(p);
      hitList.appendChild(li);
      return;
    }

    hits.forEach(function (g, i) {
      var li = el("li");
      if (i === 0) li.className = "on";
      var a = el("a");
      a.href = window.UI.playHref(g);
      var sw = el("span", "sw");
      sw.appendChild(window.Art.cover(g, { plain: true }));
      a.appendChild(sw);
      a.appendChild(el("span", null, g.title));
      a.appendChild(el("span", "c", g.categoryLabel));
      li.appendChild(a);
      hitList.appendChild(li);
    });
  }

  function moveCursor(delta) {
    var items = hitList.querySelectorAll("li");
    if (!items.length || !hits.length) return;
    if (items[cursor]) items[cursor].classList.remove("on");
    cursor = (cursor + delta + hits.length) % hits.length;
    items[cursor].classList.add("on");
    items[cursor].scrollIntoView({ block: "nearest" });
  }

  function openFinder() {
    if (!finder) finder = buildFinder();
    finder.hidden = false;
    finderInput.value = "";
    fillFinder("");
    finderInput.focus();
  }
  function closeFinder() { if (finder) finder.hidden = true; }

  /* ------------------------------------------------------------- shortcuts */

  function playRandom() {
    var g = window.Catalog.randomGame();
    if (g) window.location.href = window.UI.playHref(g);
  }

  function typing(target) {
    if (!target) return false;
    var tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function bindKeys() {
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        var kh = document.getElementById("kbd-help");
        if (kh) kh.remove();
        closeFinder(); closeSettings(); toggleRail(false);
        return;
      }

      /* Staff jump to the console with Ctrl/Cmd + a key, so it works even while a game is running — the single-key… */
      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        var combo = (window.Store.settings().adminKey || "l").toLowerCase();
        if (combo && event.key.toLowerCase() === combo &&
            window.Session && window.Session.isStaff()) {
          event.preventDefault();
          window.location.href = "admin.html";
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (typing(event.target)) return;
      if (!window.Store.settings().shortcuts) return;

      /* A running game owns the keyboard. R would navigate away from it and
         K would drop a dialog over it — both from a stray keypress after the
         iframe lost focus. Escape above still works, deliberately. */
      if (document.body.dataset.gameActive) return;

      if (event.key === "/") {
        event.preventDefault();
        var box = document.getElementById("page-q") || document.getElementById("rail-q");
        if (box && box.offsetParent !== null) box.focus();
        else openFinder();
      } else if (event.key === "k" || event.key === "K") {
        event.preventDefault(); openFinder();
      } else if (event.key === "r" || event.key === "R") {
        playRandom();
      } else if (event.key === "?") {
        event.preventDefault(); toggleShortcutHelp();
      }
    });
  }

  /* A small, discoverable cheat-sheet of the single-key shortcuts. Press ?
     to toggle. Injects its own styles so it works on every page. */
  function toggleShortcutHelp() {
    var existing = document.getElementById("kbd-help");
    if (existing) { existing.remove(); return; }

    if (!document.getElementById("kbd-help-style")) {
      var css =
        "#kbd-help{position:fixed;inset:0;z-index:2147481000;display:flex;" +
        "align-items:center;justify-content:center;background:rgba(4,5,8,.6);" +
        "backdrop-filter:blur(4px);}" +
        "#kbd-help .kh-card{background:var(--card,#14161c);color:var(--foreground,#e9edf3);" +
        "border:1px solid var(--border,#2a2f3a);border-radius:14px;padding:1.4rem 1.6rem;" +
        "min-width:18rem;max-width:24rem;box-shadow:0 20px 60px rgba(0,0,0,.5);" +
        "font:0.95rem/1.4 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;}" +
        "#kbd-help h3{margin:0 0 .8rem;font-size:1.1rem;}" +
        "#kbd-help .kh-row{display:flex;justify-content:space-between;gap:1rem;" +
        "padding:.35rem 0;border-bottom:1px solid var(--border,#2a2f3a);}" +
        "#kbd-help .kh-row:last-child{border-bottom:0;}" +
        "#kbd-help kbd{font-family:var(--mono,monospace);background:var(--accent,#ff5c33);" +
        "color:#111;border-radius:5px;padding:.05rem .45rem;font-weight:700;font-size:.85rem;}" +
        "#kbd-help .kh-hint{margin:.9rem 0 0;font-size:.8rem;opacity:.6;}";
      var st = document.createElement("style");
      st.id = "kbd-help-style";
      st.textContent = css;
      document.head.appendChild(st);
    }

    var wrap = el("div");
    wrap.id = "kbd-help";
    var rows = [
      ["/", "Search"],
      ["K", "Command palette"],
      ["R", "Play something random"],
      ["F", "Pin / unpin (while playing)"],
      ["?", "This help"],
      ["Esc", "Close menus"],
      ["Right-click", "Quick actions menu"]
    ].map(function (r) {
      return '<div class="kh-row"><span>' + r[1] + '</span><kbd>' + r[0] + '</kbd></div>';
    }).join("");
    wrap.innerHTML = '<div class="kh-card"><h3>Keyboard shortcuts</h3>' + rows +
      '<p class="kh-hint">Press ? or Esc to close.</p></div>';
    wrap.addEventListener("click", function (e) { if (e.target === wrap) wrap.remove(); });
    document.body.appendChild(wrap);
  }

  /* ----------------------------------------------------------- site banner */

  /* One global banner an admin/owner can post from the admin panel. Checked
     once per page load; not polled, so it can lag behind a same-session
     post until the next navigation — acceptable for something meant to be
     read, not real-time. Rendered as a card: optional title, a style chip
     (info / event / maintenance / win — old banners keep their severity
     colors) and an optional link button. Colours come from the skin tokens,
     so the card matches whatever theme is active. */
  var ANN_VARIANTS = {
    info:        { label: "Info",        chip: "var(--accent)",   ink: "var(--accent-ink)" },
    event:       { label: "Event",       chip: "var(--good)",     ink: "var(--paper)" },
    maintenance: { label: "Maintenance", chip: "var(--warn)",     ink: "var(--paper)" },
    win:         { label: "Win",         chip: "var(--accent-2)", ink: "var(--accent-ink)" },
    /* Pre-redesign severities, kept so banners posted before the update
       still read correctly until they expire or are replaced. */
    warning:     { label: "Warning",     chip: "var(--warn)",     ink: "var(--paper)" },
    critical:    { label: "Critical",    chip: "var(--bad)",      ink: "#fff" }
  };

  function buildAnnouncementBanner() {
    if (!window.API || !window.API.currentAnnouncement) return;
    window.API.currentAnnouncement().then(function (a) {
      if (!a || !a.body || !String(a.body).trim()) return;
      /* Dismissing hides that exact announcement for good, instead of it
         reappearing on every page you open afterwards. */
      var key = "ach:announce-dismissed";
      var sig = String(a.id || "") + ":" + String(a.body).length + ":" + String(a.body).slice(0, 40);
      try { if (window.localStorage.getItem(key) === sig) return; } catch (e) { /* private mode */ }

      var v = ANN_VARIANTS[String(a.variant || "").toLowerCase()] ||
              ANN_VARIANTS[String(a.severity || "").toLowerCase()] || ANN_VARIANTS.info;

      /* .site-announce still owns placement (sticky/fixed, rail offset);
         everything visual is a token-variable override so it looks like a
         card in every skin instead of a full-width colour bar. */
      var bar = el("div", "site-announce");
      bar.setAttribute("role", "status");
      bar.style.cssText =
        "background:var(--surface);color:var(--ink);border:1px solid var(--line);" +
        "border-radius:var(--r);padding:0.75rem 1rem;" +
        "max-width:680px;font-size:0.85rem;line-height:1.45";

      var chip = el("span", "ann-chip", v.label);
      chip.style.cssText = "flex:none;background:" + v.chip + ";color:" + v.ink +
        ";font-size:0.66rem;font-weight:700;letter-spacing:0.09em;text-transform:uppercase;" +
        "padding:0.24rem 0.6rem;border-radius:999px;white-space:nowrap;align-self:center";
      bar.appendChild(chip);

      var text = el("span", "ann-text");
      text.style.cssText = "flex:1;min-width:0";
      if (a.title) {
        var t = el("strong", null, String(a.title));
        t.style.display = "block";
        t.style.marginBottom = "0.12rem";
        text.appendChild(t);
      }
      text.appendChild(document.createTextNode(a.body));
      bar.appendChild(text);

      if (a.linkUrl && /^https?:\/\//i.test(String(a.linkUrl))) {
        var link = el("a", "btn btn-sm btn-cta", String(a.linkLabel || "Open"));
        link.href = String(a.linkUrl);
        link.rel = "noopener";
        link.style.flex = "none";
        link.style.alignSelf = "center";
        bar.appendChild(link);
      }

      var close = el("button", "site-announce-close", "×");
      close.type = "button";
      close.setAttribute("aria-label", "Dismiss");
      close.addEventListener("click", function () {
        bar.remove();
        document.documentElement.style.removeProperty("--ann-h");
        try { window.localStorage.setItem(key, sig); } catch (e) { /* private mode */ }
      });
      bar.appendChild(close);
      var host = document.getElementById("main") || document.body;
      host.insertBefore(bar, host.firstChild);
      /* Full-height layouts (Messages) subtract the banner so their last row
         stays on screen. */
      var measure = function () {
        if (!bar.isConnected) return;
        var cs = window.getComputedStyle(bar);
        document.documentElement.style.setProperty("--ann-h",
          (bar.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom)) + "px");
      };
      measure();
      window.addEventListener("resize", measure);
    }).catch(function () { /* not signed in, or nothing live — fine either way */ });
  }

  /* --------------------------------------------------------- site switches */

  /* Set by devs from the admin console. Maintenance covers the page for
     everyone but staff; force_reload_at makes open tabs reload once. */
  var FLAG_KEY = "ach:flags-loaded-at";
  function applySiteFlags() {
    if (!window.API || !window.API.siteFlags) return;
    var loadedAt = Date.now();
    var fails = 0;
    function check() {
      window.API.siteFlags().then(function (f) {
        var staff = window.Session && window.Session.isStaff && window.Session.isStaff();
        var m = f.maintenance;
        var cover = document.getElementById("site-maint");
        if (m && m.on && !staff && !/admin\.html|login\.html/.test(location.pathname)) {
          if (!cover) {
            cover = el("div", "site-maint");
            cover.id = "site-maint";
            cover.setAttribute("role", "alert");
            var box = el("div", "site-maint-box");
            box.appendChild(el("strong", null, "Down for maintenance"));
            box.appendChild(el("p", null, m.message || "Back soon."));
            cover.appendChild(box);
            document.body.appendChild(cover);
          }
        } else if (cover) {
          cover.remove();
        }
        var at = Number(f.force_reload_at) || 0;
        var seen = 0;
        try { seen = Number(window.sessionStorage.getItem(FLAG_KEY)) || 0; } catch (e) {}
        if (at > loadedAt && at > seen) {
          try { window.sessionStorage.setItem(FLAG_KEY, String(at)); } catch (e) {}
          window.location.reload();
        }
      }).catch(function () {
        /* Older database without the switches: stop asking. */
        if (++fails >= 2) window.clearInterval(timer);
      });
    }
    /* Wait for the session so staff never see the cover flash up. */
    var ready = window.Session && window.Session.ready;
    Promise.resolve(ready && ready.then ? ready : null).then(check, check);
    var timer = window.setInterval(function () { if (!document.hidden) check(); }, 60000);
  }

  /* Campus+ accent colour and the daily streak (keys shared with js/core/perks.js).
     The member flag is re-read from the account on every page, so turning
     Campus+ off removes the colour here too. */
  function trackPerks() {
    function read(key) {
      try { return JSON.parse(window.localStorage.getItem(key) || "null") || {}; } catch (e) { return {}; }
    }
    function write(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
    }
    function dayKey(offset) {
      var d = new Date();
      d.setDate(d.getDate() + offset);
      return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
    }

    var s = read("ach:streak");
    var today = dayKey(0);
    if (s.last !== today) {
      s.count = s.last === dayKey(-1) ? (s.count || 0) + 1 : 1;
      s.best = Math.max(s.best || 0, s.count);
      s.last = today;
      s.days = (Array.isArray(s.days) ? s.days : []).filter(function (d) { return d !== today; }).concat(today).slice(-60);
      write("ach:streak", s);
    }

    function syncMember() {
      var user = window.Session.user;
      var perks = read("ach:perks");
      var member = !!(user && window.Session.isPlus && window.Session.isPlus());
      if ((perks.member === true) === member) return;
      perks.member = member;
      write("ach:perks", perks);
      if (!member) ["--accent", "--accent-2", "--accent-ink"].forEach(function (n) { document.documentElement.style.removeProperty(n); });
    }
    if (window.Session && window.Session.ready) {
      window.Session.ready.then(syncMember);
      document.addEventListener("session:change", syncMember);
    }
  }

  /* ------------------------------------------------------------------ boot */

  function boot() {
    var mount = document.querySelector('[data-shell="chrome"]');
    var here = page();

    buildAnnouncementBanner();
    applySiteFlags();

    if (mount) {
      var frag = document.createDocumentFragment();
      rail = buildRail(here);
      scrim = el("div", "scrim");
      scrim.hidden = true;
      scrim.addEventListener("click", function () { toggleRail(false); });
      frag.appendChild(buildTopbar());
      frag.appendChild(rail);
      frag.appendChild(scrim);
      mount.replaceWith(frag);
      document.body.appendChild(buildTabbar(here));
      buildPageTabs(here);
    }

    var foot = document.querySelector('[data-shell="foot"]');
    if (foot) {
      var f = el("div", "foot");
      f.appendChild(el("span", null, SITE.name + " · " + SITE.build + " · " +
        window.Catalog.all.length + " titles"));
      var links = el("span");
      [["All games", "browse.html"], ["Categories", "categories.html"], ["Help", "support.html"],
       ["Feedback", "feedback.html"], ["About", "about.html"], ["Terms", "terms.html"], ["Privacy", "privacy.html"]]
        .forEach(function (pair, i) {
          if (i) links.appendChild(document.createTextNode(" · "));
          var a = el("a", null, pair[0]);
          a.href = pair[1];
          links.appendChild(a);
        });
      f.appendChild(links);
      f.appendChild(el("span", null, "no ads · no tracking · saves sync when you sign in"));
      foot.replaceWith(f);
    }

    bindKeys();

    trackPerks();

    /* Render once immediately so "Display & skins" is there even with no
       backend, then again when the session resolves. */
    buildAccountBlock(here);
    if (window.Session) {
      window.Session.ready.then(function () { buildAccountBlock(here); });
      document.addEventListener("session:change", function () { buildAccountBlock(here); });
      document.addEventListener("session:badges", function (e) {
        paintBadges(e.detail);
        announce(e.detail);
      });
    }

    if ("serviceWorker" in navigator && window.location.protocol.indexOf("http") === 0) {
      navigator.serviceWorker.register("sw.js").catch(function () { /* optional */ });
    }
  }

  window.Shell = {
    openSettings: openSettings,
    openFinder: openFinder,
    playRandom: playRandom
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
