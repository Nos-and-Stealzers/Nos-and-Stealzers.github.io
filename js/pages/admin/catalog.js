/* Game catalogue (devs and owner): list, add, edit, hide and restore. */
(function () {
  "use strict";
  var A = window.AdminConsole;

  A.add(function (app) {
    var UI = window.UI;
    var API = window.API;
    var busy = A.busy, setText = A.setText;

    /* Was a hand-maintained list that drifted from SITE.categories every time a new category was added elsewhere … */
    var CATEGORIES = Object.keys((window.SITE && window.SITE.categories) || {});
    if (!CATEGORIES.length) {
      CATEGORIES = [
        "arcade", "action", "shooter", "puzzle", "strategy", "horror", "platformer",
        "sports", "racing", "adventure", "simulation", "rpg", "sandbox", "idle",
        "clicker", "cards", "board", "trivia", "music", "multiplayer", "retro", "other"
      ];
    }

    function catField(id) { return document.getElementById(id); }
    var idTouched = false;

    function fillCatalogForm() {
      var hostBox = catField("cg-host");
      if (hostBox.options.length) return;         // already built

      var none = UI.el("option", null, "Full URL below");
      none.value = "";
      hostBox.appendChild(none);
      Object.keys(window.SITE.gameHosts || {}).forEach(function (h) {
        var o = UI.el("option", null, h);
        o.value = h;
        hostBox.appendChild(o);
      });

      var catBox = catField("cg-category");
      CATEGORIES.forEach(function (c) {
        var o = UI.el("option", null, c);
        o.value = c;
        if (c === "arcade") o.selected = true;
        catBox.appendChild(o);
      });

      /* Typing a title suggests a slug, but stops the moment the id is
         edited by hand — silently overwriting a deliberate choice is worse
         than making them type it. */
      catField("cg-id").addEventListener("input", function () { idTouched = true; preview(); });
      catField("cg-title").addEventListener("input", function () {
        if (!idTouched) {
          catField("cg-id").value = catField("cg-title").value
            .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
        }
        preview();
      });
      ["cg-source", "cg-host"].forEach(function (f) {
        catField(f).addEventListener("input", preview);
        catField(f).addEventListener("change", preview);
      });

      catField("cat-form").addEventListener("submit", saveEntry);
      catField("cat-form").addEventListener("reset", function () {
        idTouched = false;
        catField("cg-id").readOnly = false;
        catField("cg-error").hidden = true;
      });
      catField("cg-reset").addEventListener("click", function () {
        catField("cat-form").reset();
        idTouched = false;
        preview();
      });
    }

    function resolvedUrl() {
      var host = catField("cg-host").value;
      var source = catField("cg-source").value.trim();
      if (!source) return "";
      if (/^https?:\/\//i.test(source)) return source;
      if (!host) return "";
      var base = (window.SITE.gameHosts || {})[host] || "";
      return base.replace(/\/+$/, "") + "/" + source.replace(/^\/+/, "");
    }

    function preview() {
      var title = catField("cg-title").value.trim();
      var url = resolvedUrl();
      catField("cg-pv-title").textContent = title || "Preview";
      catField("cg-pv-url").textContent = url ||
        "Pick a host and give a path, or paste a full https:// URL.";

      var shot = catField("cg-shot");
      shot.textContent = "";
      if (title) shot.appendChild(window.Art.cover({ id: catField("cg-id").value || title, title: title }));
    }

    function saveEntry(event) {
      event.preventDefault();
      var err = catField("cg-error");
      err.hidden = true;

      var embed = catField("cg-embed").value;
      var entry = {
        id: catField("cg-id").value.trim(),
        title: catField("cg-title").value.trim(),
        category: catField("cg-category").value,
        host: catField("cg-host").value,
        source: catField("cg-source").value.trim(),
        description: catField("cg-desc").value.trim(),
        notice: catField("cg-notice").value.trim(),
        schoolRisk: catField("cg-risk").value,
        embed: embed === "allowed" ? "allowed" : false,
        preferDirect: embed !== "allowed"
      };

      catField("cg-save").disabled = true;
      API.saveCatalogEntry(entry).then(function () {
        UI.toast("“" + entry.title + "” is live.");
        catField("cat-form").reset();
        hideForm();
        preview();
        return app.load("games");
      }).catch(function (e2) {
        err.textContent = e2.message || "Could not save that.";
        err.hidden = false;
      }).then(function () { catField("cg-save").disabled = false; });
    }

    /* The catalogue manager lists the whole catalogue and marks where each
       title comes from, so the tab is useful on an install where nothing
       has been added here yet. */

    var overlay = { added: [], removed: [] };
    var addedIds = new Set();
    var removedIds = new Set();
    var catalogBase = null;
    var catalogBasePromise = null;
    var catalogGeneration = 0;
    var LIST_CAP = 60;
    var filtersReady = false;

    function managerGame(entry) {
      var g = Object.assign({}, entry);
      g.title = g.title || g.id;
      g.titleLower = g.title.toLowerCase();
      g.category = g.category || "other";
      g.categoryLabel = ((window.SITE.categories || {})[g.category] || {}).label || g.category;
      g.embeddable = g.embed === true || g.embed === "allowed";
      g.risk = g.schoolRisk || "unknown";
      return g;
    }

    function loadCatalogBase() {
      if (catalogBasePromise) return catalogBasePromise;
      /* The public index already discarded cached hidden/replaced games.
         Read the shipped JSON once to recover their real metadata without
         mutating the shared Catalog or re-executing a script. Offline and
         file:// installs can still use the current page's snapshot. */
      if (typeof window.fetch !== "function") return Promise.resolve(null);
      catalogBasePromise = window.fetch("data/games.json").then(function (res) {
        if (!res.ok) throw new Error("Shipped catalogue unavailable");
        return res.json();
      }).then(function (entries) {
        if (!Array.isArray(entries)) throw new Error("Invalid shipped catalogue");
        return entries.map(managerGame);
      }).catch(function () { return null; });
      return catalogBasePromise;
    }

    function loadCatalog() {
      fillCatalogForm();
      fillFilters();
      preview();

      return reloadCatalog();
    }

    function fillFilters() {
      if (filtersReady) return;
      filtersReady = true;

      var box = document.getElementById("cg-filter-cat");
      var any = UI.el("option", null, "All categories");
      any.value = "";
      box.appendChild(any);
      window.Catalog.categories.forEach(function (c) {
        var o = UI.el("option", null, c.label + " (" + c.count + ")");
        o.value = c.id;
        box.appendChild(o);
      });

      var redraw = UI.debounce(drawCatalog, 160);
      document.getElementById("cg-q").addEventListener("input", redraw);
      box.addEventListener("change", drawCatalog);
      document.getElementById("cg-filter-state").addEventListener("change", drawCatalog);
      document.getElementById("cg-new").addEventListener("click", function () { showForm(null); });
      document.getElementById("cg-close").addEventListener("click", function () {
        hideForm();
        document.getElementById("cg-new").focus();
      });
    }

    /* Where a title comes from, and whether it is currently showing. */
    function statusOf(game) {
      if (removedIds.has(game.id)) return "hidden";
      if (addedIds.has(game.id)) return "added";
      if (game.unavailable) return "gone";
      return "shipped";
    }

    var STATUS_LABEL = {
      hidden: "Hidden", added: "Added here", gone: "No host", shipped: "Shipped"
    };

    function drawCatalog() {
      var host = document.getElementById("cg-list");
      var q = document.getElementById("cg-q").value.trim().toLowerCase();
      var cat = document.getElementById("cg-filter-cat").value;
      var want = document.getElementById("cg-filter-state").value;

      /* Catalog.all is a page-load snapshot. Fold the latest overlay into
         a separate manager view so additions/edits/removals show now. */
      var byId = new Map();
      (catalogBase || window.Catalog.all).forEach(function (g) { byId.set(g.id, g); });
      overlay.added.forEach(function (entry) {
        var g = managerGame(entry);
        byId.set(g.id, g);
      });
      var all = Array.from(byId.values());
      var presentIds = new Set(all.map(function (g) { return g.id; }));
      var added = 0, gone = 0;
      all.forEach(function (g) {
        var st = statusOf(g);
        if (st === "added") added++;
        if (st === "gone") gone++;
      });

      setText("cg-k-total", all.length);
      setText("cg-k-added", added);
      setText("cg-k-hidden", overlay.removed.length);
      setText("cg-k-gone", gone);

      var matches = all.filter(function (g) {
        if (cat && g.category !== cat) return false;
        if (want !== "all" && statusOf(g) !== want) return false;
        if (q && g.titleLower.indexOf(q) === -1 && g.id.indexOf(q) === -1) return false;
        return true;
      });

      /* A hidden title is not in Catalog.all — the overlay drops it before
         the page ever indexes it — so list those separately or they would
         be unrecoverable from this screen. */
      var ghosts = [];
      if (want === "all" || want === "hidden") {
        overlay.removed.forEach(function (id) {
          if (presentIds.has(id)) return;
          if (cat) return; // unknown category; do not match every category
          if (q && id.indexOf(q) === -1) return;
          ghosts.push({ id: id, title: id, category: "—", ghost: true });
        });
      }

      var total = matches.length + ghosts.length;
      var shown = Math.min(matches.length, LIST_CAP) + ghosts.length;

      setText("cg-count", total === 0
        ? ""
        : "Showing " + shown + " of " + total +
          (total > shown ? ". Narrow the search to see the rest." : ""));

      host.textContent = "";
      ghosts.forEach(function (g) { host.appendChild(gameRow(g, "hidden")); });
      matches.slice(0, LIST_CAP).forEach(function (g) {
        host.appendChild(gameRow(g, statusOf(g)));
      });

      if (!total) A.state(host, "Nothing matches", "Try a different search, or clear the filters.");
    }

    function gameRow(game, status) {
      var row = UI.el("div", "game-row");
      row.dataset.status = status;

      var shot = UI.el("div", "game-row-shot");
      if (!game.ghost) shot.appendChild(window.Art.cover(game));
      row.appendChild(shot);

      var mid = UI.el("div", "game-row-mid");
      var name = UI.el("span", "game-row-title");
      name.textContent = game.title;
      mid.appendChild(name);

      var where = UI.el("span", "game-row-where");
      where.textContent = game.ghost
        ? "Hidden, id " + game.id
        : (game.host ? game.host + " / " : "") + (game.source || "—");
      where.title = where.textContent;
      mid.appendChild(where);
      row.appendChild(mid);

      row.appendChild(UI.el("span", "game-row-cat", game.categoryLabel || game.category));

      var tag = UI.el("span", "game-row-tag", STATUS_LABEL[status] || status);
      tag.dataset.s = status;
      row.appendChild(tag);

      var acts = UI.el("span", "game-row-acts");

      if (status === "hidden") {
        var back = UI.el("button", "btn btn-sm btn-cta", "Show");
        back.type = "button";
        back.addEventListener("click", function () {
          busy(back, API.restoreCatalogEntry(game.id)
            .then(function () { UI.toast("Back in the catalogue"); return app.load("games"); }));
        });
        acts.appendChild(back);
      } else {
        var play = UI.el("a", "btn btn-sm btn-flat", "Open");
        play.href = UI.playHref(game);
        acts.appendChild(play);

        var edit = UI.el("button", "btn btn-sm", "Edit");
        edit.type = "button";
        edit.addEventListener("click", function () { showForm(game); });
        acts.appendChild(edit);

        var hide = UI.el("button", "btn btn-sm is-danger", "Hide");
        hide.type = "button";
        hide.title = status === "added"
          ? "Removes it — it was added here, so there is nothing underneath"
          : "Hides it from everyone; you can put it back";
        hide.addEventListener("click", function () {
          var hard = status === "added";
          if (!window.confirm(hard
            ? "Remove " + game.title + "? It was added here, so this deletes it."
            : "Hide " + game.title + " from the catalogue? You can put it back.")) return;
          busy(hide, API.removeCatalogEntry(game.id, hard)
            .then(function () { UI.toast(hard ? "Removed" : "Hidden"); return app.load("games"); }));
        });
        acts.appendChild(hide);
      }

      row.appendChild(acts);
      return row;
    }

    /* A change to the overlay changes what Catalog.all should hold, and that is built once at page load. */
    function reloadCatalog() {
      var generation = ++catalogGeneration;
      return Promise.all([API.customCatalog(), loadCatalogBase()]).then(function (results) {
        if (generation !== catalogGeneration) return false;
        var res = results[0];
        overlay = { added: res.added || [], removed: res.removed || [] };
        addedIds = new Set(overlay.added.map(function (g) { return g.id; }));
        removedIds = new Set(overlay.removed);
        if (!catalogBase) {
          catalogBase = results[1] || window.Catalog.all.filter(function (g) { return !addedIds.has(g.id); });
        }
        if (window.CatalogOverlay) window.CatalogOverlay.invalidate();
        drawCatalog();
      });
    }

    function showForm(game) {
      document.getElementById("cg-form-head").hidden = false;
      document.getElementById("cg-form-note").hidden = false;
      document.getElementById("cat-form").hidden = false;
      setText("cg-form-title", game ? "Edit " + game.title : "Add a game");
      setText("cg-save", game ? "Save changes" : "Add to the catalogue");

      if (game) intoForm(game);
      else { document.getElementById("cat-form").reset(); preview(); }

      /* Nice-to-have, and not worth throwing over — older browsers and
         non-browser DOMs do not all implement it. */
      var head = document.getElementById("cg-form-head");
      if (head.scrollIntoView) head.scrollIntoView({ block: "start" });
    }

    function hideForm() {
      document.getElementById("cg-form-head").hidden = true;
      document.getElementById("cg-form-note").hidden = true;
      document.getElementById("cat-form").hidden = true;
    }

    function intoForm(g) {
      idTouched = true;
      catField("cg-id").readOnly = true;
      catField("cg-error").hidden = true;
      catField("cg-title").value = g.title || "";
      catField("cg-id").value = g.id || "";
      catField("cg-host").value = g.host || "";
      catField("cg-category").value = g.category || "arcade";
      catField("cg-source").value = g.source || "";
      catField("cg-desc").value = g.description || "";
      catField("cg-notice").value = g.notice || "";
      catField("cg-risk").value = g.risk || g.schoolRisk || "unknown";
      catField("cg-embed").value = (g.embeddable === false || g.embed === false)
        ? "direct" : "allowed";
      preview();
    }

    return { games: { load: loadCatalog, lists: ["cg-list"] } };
  });
})();
