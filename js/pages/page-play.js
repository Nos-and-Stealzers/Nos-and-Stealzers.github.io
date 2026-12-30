/* Player page: loads one title, tracks playtime, falls back to a new tab when
   a game refuses to be framed. */
(function () {
  "use strict";

  var game = null;
  var frame = null;
  var since = 0;
  var tall = false;
  var loaded = false;
  var callRootHome = null;
  var callRootNext = null;

  function $(id) { return document.getElementById(id); }
  function stage() { return $("stage"); }
  function curtain() { return $("curtain"); }

  /* ------------------------------------------------------------------ boot */

  function init() {
    var UI = window.UI;
    game = window.Catalog.byId(UI.params().get("id") || "");

    if (!game) {
      $("missing").hidden = false;
      $("miss-random").addEventListener("click", window.Shell.playRandom);
      document.title = "Not found — " + window.SITE.name;
      return;
    }

    $("player").hidden = false;
    document.title = game.title + " — " + window.SITE.name;
    var meta = document.querySelector('meta[name="description"]');
    if (meta && game.description) meta.setAttribute("content", game.description);

    details();
    dressLoading();
    warmUp();
    actions();
    setupForce();
    if (window.ModMenu && $("a-aspect")) {
      mods = window.ModMenu.attach({
        frame: function () { return frame; },
        stage: stage(),
        anchor: $("a-aspect"),
        game: game,
        origin: hostOrigin,
        reload: function () { embed(true); }
      });
    }
    stars();
    window.UI.render($("g-related"), window.Catalog.related(game, 12), { desc: false });

    if (game.unavailable) unavailable();
    else if (game.embeddable && (!game.preferDirect || UI.params().get("auto") === "1")) restoreThenEmbed();
    else prompt();

    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        flush();
        /* Tabbing away is the most common way a session ends, so treat it as
           a save point rather than waiting for the interval. */
        if (frame) backupProgress("hidden").then(function () { return saveGameNow(false); });
      } else if (frame) {
        since = Date.now();
      }
    });

    window.addEventListener("beforeunload", function () {
      flush();
      if (frame) backupProgress("unload");
    });
    window.setInterval(flush, 30000);

    window.Session.ready.then(watchProgress);
    document.addEventListener("session:change", watchProgress);

    /* Presence: tell the server what's being played, and clear it on the way
       out so the staff live view doesn't show ghosts. Best-effort — a failure
       here must never interrupt play. */
    function announcePlaying(id) {
      if (!window.Session.user) return;
      window.API.setPlaying(id).catch(function () {});
    }
    window.Session.ready.then(function (state) {
      if (state.user && frame) announcePlaying(game.id);
    });
    window.addEventListener("beforeunload", function () { announcePlaying(""); });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) announcePlaying("");
      else if (frame) announcePlaying(game.id);
    });
    window.playAnnounce = announcePlaying;
  }

  /* --------------------------------------------------------------- details */

  function details() {
    var UI = window.UI;

    $("crumb").textContent = game.categoryLabel + " · " + game.id;
    $("g-title").textContent = game.title;
    $("g-desc").textContent = game.description || "No description on file for this one.";

    var catHref = "browse.html?category=" + game.category;
    $("cat-link").href = catHref;
    $("cat-link").textContent = game.categoryLabel + " →";

    var flags = $("g-flags");
    flags.appendChild(UI.riskFlag(game));
    var launch = UI.el("span", "flag " + (game.embeddable && !game.preferDirect ? "flag-good" : "flag-warn"),
      game.embeddable && !game.preferDirect ? "Plays in page" : "Opens a new tab");
    flags.appendChild(launch);
    if (game.platform === "local") flags.appendChild(UI.el("span", "flag", "Hosted here"));

    /* Optional download link (catalog field `download`), e.g. a Windows build
       for games that also ship a desktop version. */
    var rawEntry = (window.GAME_CATALOG || []).filter(function (e) { return e.id === game.id; })[0];
    if (rawEntry && rawEntry.sponsored) {
      var sp = document.createElement("a");
      sp.className = "flag flag-good";
      sp.href = "sponsored.html";
      sp.textContent = "Sponsored";
      flags.appendChild(sp);
    }
    if (rawEntry && rawEntry.download && /^https:\/\//.test(rawEntry.download)) {
      var dl = document.createElement("a");
      dl.className = "btn";
      dl.href = rawEntry.download;
      dl.target = "_blank";
      dl.rel = "noopener";
      dl.id = "a-download";
      dl.textContent = rawEntry.downloadLabel || "Download";
      var playBtn = $("a-play");
      if (playBtn && playBtn.parentNode) playBtn.parentNode.appendChild(dl);
    }

    /* Pre-fills the game on the feedback form, so a broken title takes one
       click to report from the place you noticed it. */
    $("a-report").href = "feedback.html?game=" + encodeURIComponent(game.id);

    /* A per-title warning, shown before the stage rather than after you've
       already lost something to it. */
    if (game.notice) {
      $("notice-body").textContent = game.notice;
      $("game-notice").hidden = false;
    }

    $("m-cat").textContent = game.categoryLabel;
    $("m-risk").textContent = UI.riskLabel(game);
    $("m-launch").textContent = UI.launchLabel(game);

    counters();
    pinButton(window.Store.isFavorite(game.id));

    if (window.RomGuide && window.RomGuide.render(game, $("rom-guide"))) $("rom-guide-block").hidden = false;
  }

  function counters() {
    var UI = window.UI;
    var s = window.Store.statFor(game.id);
    $("m-plays").textContent = s.plays;
    $("m-time").textContent = UI.formatDuration(s.seconds);
    $("m-last").textContent = UI.formatWhen(s.last);
  }

  function pinButton(on) {
    var b = $("a-pin");
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.textContent = on ? "★ Pinned" : "☆ Pin";
  }

  /* ----------------------------------------------------------------- stage */

  /* Auto-restore, then play. */
  var didRestore = false;
  var mods = null;
  function restoreThenEmbed() {
    if (forced) { forceLoad(false); return; }
    if (didRestore) { embed(); return; }
    didRestore = true;

    /* Force load is switched on for this game on this device: wait for the
       account, then skip the cloud restore entirely if it is still allowed. */
    if (forceStored() && !skipSticky) {
      showLoading(true);
      capped(window.Session.ready, 6000, null).then(function () {
        if (forceAllowed() && forceSticky()) forceLoad(false);
        else { didRestore = false; skipSticky = true; restoreThenEmbed(); }
      });
      return;
    }

    /* The signed-in account is only known once Session has asked the
       server, which is after this runs on a fresh page load. Checking
       straight away meant the restore never happened at all. */
    showLoading(true);
    moveToPlayHost().then(function () {
      var waited = false;
      var wait = window.setTimeout(function () { waited = true; embed(); }, 3000);
      window.Session.ready.then(function () {
        if (waited) return;
        window.clearTimeout(wait);
        migrateOldSave().then(pullThenEmbed);
      });
    });
  }

  /* Games that used to load from github.io now load from play.<domain>.
     Before the first game there starts, copy this device's github.io
     storage across so nobody starts from scratch. Needs no account. */
  function moveToPlayHost() {
    var px = window.SITE.gameProxy;
    var h = effectiveHost();
    var from = px && px.active && h && px.direct[h];
    var to = from && hostOrigin();
    if (!to || !window.GameSaves || !window.GameSaves.copyOrigin) return Promise.resolve();
    var doneKey = "ach:moved:" + px.to;
    try { if (window.localStorage.getItem(doneKey) === "1") return Promise.resolve(); } catch (e) {}

    markSaved("moving your saves over…", "");
    var job = window.GameSaves.copyOrigin(from, to).then(function (r) {
      try { window.localStorage.setItem(doneKey, "1"); } catch (e) {}
      markSaved(r.written ? "saves moved over" : "progress saves automatically", r.written ? "ok" : "");
    }).catch(function () {
      /* The old copy couldn't be read (private window, blocked storage):
         nothing on this device to move. Try again next time. */
      markSaved("progress saves automatically", "");
    });
    return Promise.race([job, new Promise(function (r) { window.setTimeout(r, 9000); })]);
  }

  /* A game that moved onto this site brings its save from where it used to
     live: from this device's old copy first, then from the account's cloud
     copy of the old host. Only fills keys that are missing here. */
  function migrateOldSave() {
    var m = game.migrateSave;
    if (!m || !m.keys || !window.GameSaves) return Promise.resolve(false);
    var missing = m.keys.filter(function (k) {
      try { return window.localStorage.getItem(k) == null; } catch (e) { return false; }
    });
    var px = window.SITE.gameProxy;
    /* Old saves live where the game used to load from, before any proxying. */
    var base = (px && px.direct && px.direct[m.from]) || (window.SITE.gameHosts || {})[m.from];
    var doneKey = "ach:migrated:" + game.id;
    var done = false;
    try { done = window.localStorage.getItem(doneKey) === "1"; } catch (e) {}
    if (!missing.length || !base || done) return Promise.resolve(false);
    var answered = false;

    var wrote = 0;
    function take(src) {
      if (!src) return;
      missing = missing.filter(function (k) {
        if (typeof src[k] !== "string") return true;
        try { window.localStorage.setItem(k, src[k]); wrote++; return false; }
        catch (e) { return true; }
      });
    }
    function capped(p, ms) {
      return Promise.race([p, new Promise(function (r) { window.setTimeout(r, ms); })]);
    }

    markSaved("moving your save over…", "");
    var fromDevice = capped(window.GameSaves.readAll(base)
      .then(function (res) { answered = true; take(res && res.data); })
      .catch(function () {}), 7500);
    return fromDevice.then(function () {
      if (!missing.length || !window.Session.user || !window.API.getGameSave) return;
      return capped(window.API.getGameSave(window.GameSaves.hostKey(base))
        .then(function (c) { take(c && c.payload && (c.payload.local || c.payload)); })
        .catch(function () {}), 6000);
    }).then(function () {
      /* Once the old copy has been looked at (or brought over), never wait
         on it again on this device. */
      if (answered || wrote) { try { window.localStorage.setItem(doneKey, "1"); } catch (e) {} }
      if (wrote) markSaved("save moved over", "ok");
      return wrote > 0;
    });
  }

  function pullThenEmbed() {
    var origin = hostOrigin();
    if (!origin) { embed(); return; }
    if (!canBackup()) {
      /* Auto-backup off: still bring down a save made with the Save button. */
      if (!window.Session.user || !window.GameSaves || game.unavailable) { embed(); return; }
      capped(loadOwnSave(origin, false), 9000, null).then(function (own) {
        takeBaseline();
        embed();
        if (own && own.written) markSaved("cloud save loaded", "ok");
      });
      return;
    }

    markSaved("checking your save…", "");

    var settled = false;
    function go(restored) {
      if (settled) return;
      settled = true;
      /* What the restore just wrote isn't this game's doing; look again so
         only what the game itself changes gets attributed to it. */
      takeBaseline();
      embed();
      if (restored) markSaved("cloud save loaded", "ok");
      else if (/checking|moving/.test(($("save-state") || {}).textContent || "")) {
        markSaved("progress saves automatically", "");
      }
    }

    /* Never let a stuck bridge hold the game hostage. If the save lands
       after the game already started, restart the game once so it reads it. */
    var guard = window.setTimeout(function () { go(false); }, 8000);

    window.GameSaves.restoreHost(origin, false).then(function (mine) {
      /* Then this game's own save (the Save button's), which is newer and
         more complete than its share of the whole-host backup. */
      return loadOwnSave(origin, settled).then(function (own) {
        if (own && own.written && mine) { mine.written = (mine.written || 0) + own.written; mine.overwrote = true; }
        return mine || (own && own.written ? { written: own.written, overwrote: true } : mine);
      });
    }).then(function (mine) {
      window.clearTimeout(guard);
      var wrote = !!(mine && mine.written);
      /* Only when nothing here had changed meanwhile — otherwise a restart
         would throw away what the game is doing right now. */
      if (settled && wrote && mine.overwrote && frame) {
        markSaved("cloud save loaded — restarting game", "ok");
        embed(true);
        return;
      }
      go(wrote);
    }).catch(function (err) {
      window.clearTimeout(guard);
      go(false);
      markSaved("couldn't load cloud save — " + ((err && err.message) || "offline"), "warn");
    });
  }

  /* This game's own cloud save. If this device has different progress for
     it, ask which one to keep instead of silently picking. */
  function loadOwnSave(origin, late) {
    if (!window.GameSaves.loadGame || late) return Promise.resolve(null);
    return window.GameSaves.loadGame(game, origin, null, false).then(function (r) {
      if (!r || !r.conflict) return r;
      gameConflict = true;
      var when = r.savedAt ? new Date(r.savedAt).toLocaleString() : "earlier";
      var ask = window.Dialogs && window.Dialogs.confirm ? window.Dialogs.confirm({
        title: "Load your cloud save?",
        body: "You saved " + game.title + " to your account on " + when + ", and this device has different progress. " +
          "Load the cloud save, or Cancel to keep playing this device's. Whichever you don't pick is kept as a backup in your account.",
        confirmLabel: "Load cloud save"
      }) : Promise.resolve(window.confirm("Load your cloud save of " + game.title + " from " + when + "?"));
      return ask.then(function (yes) {
        gameConflict = false;
        if (!yes) {
          return window.GameSaves.keepLocal(game, origin, r.cloudAt, r.info && r.info.extraKeys).then(function () {
            markSaved("kept this device's progress", "ok");
            return null;
          }, function () { return null; });
        }
        /* Loading replaces this device's progress, so its copy must be safe in the
           account first. If that backup didn't happen, ask again rather than lose it. */
        return window.GameSaves.saveGame(game, origin, r.info, { toPrev: true }).then(function (b) {
          return !!(b && (b.uploaded || b.empty));
        }, function () { return false; }).then(function (backedUp) {
          var go = function () { return window.GameSaves.loadGame(game, origin, null, true); };
          if (backedUp) return go();
          var again = window.Dialogs && window.Dialogs.confirm ? window.Dialogs.confirm({
            title: "Couldn't back up this device's progress",
            body: "This device's progress for " + game.title + " could not be saved to your account first (offline or too large). " +
              "Loading the cloud save now would replace it for good. Keep this device's progress?",
            confirmLabel: "Keep this device's progress", danger: false
          }) : Promise.resolve(!window.confirm("This device's progress could not be backed up. Load the cloud save anyway and lose it?"));
          return again.then(function (keep) {
            if (keep) { markSaved("kept this device's progress (backup failed)", "warn"); return null; }
            return go();
          });
        });
      });
    }).catch(function () { return null; });
  }

  /* ------------------------------------------------------- force load
     Escape hatch for Eaglercraft 1.8.8 / 1.12.2 / 1.12.2 fixed, for every player.
     The account's cloud backup is written into the game's storage before the
     game starts; on a device that never had that data (a school Chromebook)
     what lands there can leave the game stuck on the Mojang / Eaglercraft
     logo forever. A forced load:
       - skips the cloud restore (and the auto backup while it runs),
       - starts with world mods off (?nomods),
       - on play.<domain>, runs _mods/mc-repair.html on the game's origin:
         removes IndexedDB databases with no tables, clears a stuck pending
         mod/world hand-off, and moves the version's options aside (a copy is
         kept) so the game starts with default settings and no resource packs.
     It stays on for that game on this device until "Normal load". */
  var FORCE_GAMES = {
    "eaglercraft-1-8-8":        { ns: "_eaglercraftX", mods: true },
    "eaglercraft-1-12-2":       { ns: "_eaglercraft_1_12_2", mods: false },
    "eaglercraft-1-12-2-fixed": { ns: "_eaglercraft_1_12_2_fixed", mods: true }
  };
  var forced = false;
  var skipSticky = false;   // signed in as someone else: this device's force load isn't theirs

  function forceUser() {
    var u = window.Session && window.Session.user;
    var name = u && String(u.username || "").toLowerCase();
    return name || "guest";
  }
  function forceAllowed() {
    return !!(game && FORCE_GAMES[game.id]);
  }
  function forceKey() { return "ach:mc-force:" + (game ? game.id : ""); }
  function forceStored() {
    if (!game || !FORCE_GAMES[game.id]) return null;
    try { return window.localStorage.getItem(forceKey()); } catch (e) { return null; }
  }
  function forceSticky() {
    var stored = forceStored();
    if (!stored) return false;
    if (stored === "1") return forceUser() === "stealzers";
    return stored === forceUser();
  }
  function setForceSticky(on) {
    try {
      if (on) window.localStorage.setItem(forceKey(), forceUser());
      else window.localStorage.removeItem(forceKey());
    } catch (e) {}
  }

  /* Ask _mods/mc-repair.html, on the game's own origin, to fix its storage. */
  function repairStorage(opts) {
    var px = window.SITE.gameProxy;
    var origin;
    try { origin = new URL(hostOrigin()).origin; } catch (e) { origin = ""; }
    var play = "";
    try { play = px && px.active ? new URL(px.to).origin : ""; } catch (e) {}
    if (!origin || !play || origin !== play) return Promise.resolve(null);

    return new Promise(function (resolve) {
      var fr = document.createElement("iframe");
      fr.hidden = true;
      fr.tabIndex = -1;
      fr.title = "Minecraft repair";
      fr.setAttribute("aria-hidden", "true");
      var id = Date.now();
      var done = false;
      function finish(out) {
        if (done) return;
        done = true;
        window.removeEventListener("message", onMsg);
        window.clearTimeout(timer);
        fr.remove();
        resolve(out);
      }
      function onMsg(e) {
        if (e.source !== fr.contentWindow || e.origin !== origin) return;
        var m = e.data;
        if (!m || m.channel !== "ach-mc-repair" || m.reply !== id) return;
        finish(m.data || null);
      }
      var timer = window.setTimeout(function () { finish(null); }, 12000);
      window.addEventListener("message", onMsg);
      fr.addEventListener("load", function () {
        try {
          fr.contentWindow.postMessage({
            channel: "ach-mc-repair", id: id,
            ns: FORCE_GAMES[game.id].ns,
            resetOptions: !!opts.resetOptions,
            restoreOptions: !!opts.restoreOptions
          }, origin);
        } catch (e) { finish(null); }
      });
      fr.src = origin + "/_mods/mc-repair.html";
      document.body.appendChild(fr);
    });
  }

  function forceLoad(fresh) {
    if (!forceAllowed()) return;
    forced = true;
    didRestore = true;
    setForceSticky(true);
    paintForce();
    if (frame) { frame.remove(); frame = null; }
    showLoading(true);
    markSaved("force load: cleaning up…", "");
    repairStorage({ resetOptions: fresh }).then(function (out) {
      var bits = [];
      if (out && out.emptyDbsRemoved && out.emptyDbsRemoved.length) bits.push("fixed " + out.emptyDbsRemoved.length + " broken save database" + (out.emptyDbsRemoved.length > 1 ? "s" : ""));
      if (out && out.optionsMoved) bits.push("settings reset");
      if (FORCE_GAMES[game.id].mods) bits.push("mods off");
      bits.push("cloud save skipped");
      markSaved("force load: " + bits.join(", "), "ok");
      embed(!!since);
    });
  }

  function normalLoad() {
    forced = false;
    didRestore = false;
    setForceSticky(false);
    paintForce();
    if (frame) { frame.remove(); frame = null; }
    markSaved("normal load", "");
    repairStorage({ restoreOptions: true }).then(function () { restoreThenEmbed(); });
  }

  function paintForce() {
    var b = $("a-force"), n = $("a-normal");
    var ok = forceAllowed();
    if (b) b.hidden = !ok;
    if (n) n.hidden = !(ok && (forced || forceSticky()));
  }

  function setupForce() {
    if (!game || !FORCE_GAMES[game.id]) return;
    var play = $("a-play");
    if (!play || $("a-force")) return;
    var b = document.createElement("button");
    b.className = "btn";
    b.type = "button";
    b.id = "a-force";
    b.hidden = true;
    b.textContent = "⚡ Force load";
    b.title = "Stuck on the Mojang or Eaglercraft logo? Start without your cloud save, without mods and with default settings";
    b.addEventListener("click", function () { forceLoad(true); });
    var n = document.createElement("button");
    n.className = "btn btn-flat";
    n.type = "button";
    n.id = "a-normal";
    n.hidden = true;
    n.textContent = "Normal load";
    n.title = "Turn force load off: load your cloud save, mods and your old settings again";
    n.addEventListener("click", normalLoad);
    play.parentNode.insertBefore(n, play.nextSibling);
    play.parentNode.insertBefore(b, play.nextSibling);
    document.addEventListener("session:change", paintForce);
    if (window.Session && window.Session.ready) window.Session.ready.then(paintForce);
  }

  function embed(restart) {
    var url = game.sourceUrl || game.directUrl;
    if (url && forced && FORCE_GAMES[game.id] && FORCE_GAMES[game.id].mods) {
      url += (url.indexOf("?") < 0 ? "?" : "&") + "nomods";
    }
    if (!url) { prompt("This entry has no playable URL on file."); return; }
    if (frame) frame.remove();
    frame = document.createElement("iframe");
    frame.src = url;
    frame.title = game.title;
    frame.allow = "autoplay; fullscreen; gamepad; clipboard-write; microphone";
    frame.setAttribute("allowfullscreen", "");
    if (game.sandbox) frame.setAttribute("sandbox", game.sandbox);

    loaded = false;
    showLoading(true);
    frame.addEventListener("load", function () {
      loaded = true;
      /* Fade the frame in now that it reports loaded, instead of letting it
         pop in as a blank rectangle. */
      frame.classList.add("is-live");
      showLoading(false);
      window.setTimeout(function () { try { frame.focus(); } catch (e) {} }, 60);
    });
    stage().insertBefore(frame, curtain());
    if (mods) mods.frameReady();

    /* Tells the shell to stand down its single-key shortcuts — R would
       navigate away from a game in progress, K would cover it. */
    document.body.dataset.gameActive = "1";
    if (window.playAnnounce) window.playAnnounce(game.id);

    curtain().hidden = true;
    if (!restart) {
      window.Store.recordPlay(game.id);
      window.Store.pushRecent(game.id);
      since = Date.now();
    }
    counters();
    $("a-play").textContent = "↻ Reload";

    if (window.Store.settings().autoFullscreen) fullscreen();
    watchdog();
  }

  /* No repo carries this title's files. Say so, rather than loading a frame
     that will only ever 404. */
  function unavailable() {
    var c = curtain();
    c.hidden = false;
    c.dataset.mode = "gone";
    $("c-label").textContent = "Unavailable";
    $("c-title").textContent = "This one isn't hosted anywhere";
    $("c-body").textContent =
      "It's still listed so the index stays honest, but none of the game hosts " +
      "carry its files. Nothing to load.";
    $("c-action").textContent = "⇢ Play something else";
    $("c-alt").hidden = true;

    ["a-play", "a-full", "a-tab"].forEach(function (id) { $(id).disabled = true; });
  }

  function prompt(reason) {
    var c = curtain();
    c.hidden = false;
    c.dataset.mode = "direct";
    $("c-label").textContent = reason ? "Blocked" : "External";
    $("c-title").textContent = reason ? "Can't load in the page" : "This one opens in its own tab";
    $("c-body").textContent = reason ||
      "The game refuses to be framed, so it runs in a fresh tab. Your time still counts.";
    $("c-action").textContent = "↗ Open " + game.title;

    var alt = $("c-alt");
    alt.hidden = false;
    alt.textContent = "Try loading it in the page anyway";
  }

  function newTab() {
    var url = game.directUrl || game.sourceUrl;
    if (!url) { window.UI.toast("No launch URL on file"); return; }
    /* Open the arcade's OWN play wrapper (same origin as this page), not the raw game URL. */
    var wrapper = "play.html?id=" + encodeURIComponent(game.id) + "&auto=1";
    var target = game.embeddable ? wrapper : url;
    /* With "noopener" window.open always returns null, which read as a
       blocked pop-up every time. Cut the opener link by hand instead. */
    var win = window.open(target, "_blank");
    if (!win) { window.UI.toast("Pop-up blocked — allow it and retry"); return; }
    try { win.opener = null; } catch (e) {}
    if (target === wrapper) return;      // the wrapper tab counts the play itself
    window.Store.recordPlay(game.id);
    window.Store.pushRecent(game.id);
    counters();
  }

  /* Open the game in a URL-less about:blank tab. The address bar and history
     show nothing about the game or the arcade — the reliable way past a filter
     that watches URLs. Falls back to a normal new tab if popups are blocked. */
  function cloakTab() {
    var url = game.directUrl || game.sourceUrl;
    if (!url) { window.UI.toast("No launch URL on file"); return; }
    if (!(window.Cloak && window.Cloak.supported())) { newTab(); return; }
    var win = window.Cloak.open(url, { disguise: window.Store.settings().cloakDisguise });
    if (!win) { window.UI.toast("Pop-up blocked — allow it and retry"); return; }
    window.Store.recordPlay(game.id);
    window.Store.pushRecent(game.id);
    counters();
    window.UI.toast("Opened in a hidden tab");
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }

  function exitFullscreen() {
    var node = stage();
    if (node.classList.contains("is-pseudo-fullscreen")) {
      node.classList.remove("is-pseudo-fullscreen");
      document.body.classList.remove("game-pseudo-fullscreen");
      syncFullscreenUI();
      return Promise.resolve();
    }
    var exit = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
    if (!exit) return Promise.resolve();
    var out = exit.call(document);
    return out && out.catch ? out : Promise.resolve(out);
  }

  /* Fullscreen only renders descendants of the fullscreen element. */
  function syncFullscreenUI() {
    var node = stage();
    var active = fullscreenElement() === node || node.classList.contains("is-pseudo-fullscreen");
    node.classList.toggle("is-fullscreen", active);
    var button = $("a-full");
    if (button) {
      button.textContent = active ? "↙ Exit fullscreen" : "⛶ Fullscreen";
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
    var title = $("stage-fullscreen-title");
    if (title) title.textContent = game ? game.title : "Playing";
    /* The Fullscreen button took the keyboard; hand it back to the game. */
    window.setTimeout(function () { try { if (frame) frame.focus(); } catch (e) {} }, 60);

    var calls = document.querySelector(".callroot");
    if (active && calls && calls.parentNode !== node) {
      callRootHome = calls.parentNode;
      callRootNext = calls.nextSibling;
      node.appendChild(calls);
    } else if (!active && calls && callRootHome && calls.parentNode === node) {
      if (callRootNext && callRootNext.parentNode === callRootHome) callRootHome.insertBefore(calls, callRootNext);
      else callRootHome.appendChild(calls);
      callRootHome = null;
      callRootNext = null;
    }
  }

  function fullscreen() {
    var node = stage();
    if (fullscreenElement() === node || node.classList.contains("is-pseudo-fullscreen")) {
      exitFullscreen().catch(function () { window.UI.toast("Fullscreen could not close"); });
      return;
    }
    var req = node.requestFullscreen || node.webkitRequestFullscreen || node.msRequestFullscreen;
    if (!req) {
      /* iPhone/iPad browsers and some managed-school builds expose no element
         Fullscreen API. A fixed immersive stage is a real usable fallback,
         with the same exit button and Escape behavior. */
      node.classList.add("is-pseudo-fullscreen");
      document.body.classList.add("game-pseudo-fullscreen");
      syncFullscreenUI();
      return;
    }
    var out = req.call(node, { navigationUI: "hide" });
    if (out && out.catch) out.catch(function () { window.UI.toast("Fullscreen was blocked"); });
  }

  /* Some of these are large Unity builds on a CDN, so a blank black box for
     ten seconds is normal, not broken. Say so instead of showing nothing. */
  function showLoading(on) {
    var box = $("stage-loading");
    if (!box) return;
    box.hidden = !on;
  }

  /* Fill the loading card once: this game's real logo (or its generated
     plate) and its title, so the wait reads as loading THIS game. */
  function dressLoading() {
    var art = $("load-art");
    var title = $("load-title");
    if (!art || !title) return;
    title.textContent = "Loading " + game.title;
    if (art.childNodes.length) return;
    if (game.art) {
      var img = document.createElement("img");
      img.src = game.art;
      img.alt = "";
      img.decoding = "async";
      img.addEventListener("error", function () {
        img.remove();
        art.appendChild(window.Art.cover(game, { plain: false }));
      });
      art.appendChild(img);
    } else {
      art.appendChild(window.Art.cover(game, { plain: false }));
    }
  }

  /* Start pulling the game's first bytes while the play page itself is still
     showing. A no-cors low-priority fetch warms the HTTP cache and the
     connection without needing CORS cooperation; the opaque response is
     never read, and any failure is harmless. */
  function warmUp() {
    if (game.unavailable) return;
    var url = game.sourceUrl || game.directUrl;
    if (!url) return;
    try {
      var origin = new URL(url, location.href).origin;
      if (origin !== location.origin) {
        var link = document.createElement("link");
        link.rel = "preconnect";
        link.href = origin;
        document.head.appendChild(link);
      }
    } catch (e) {}
    /* No early fetch of the game page itself: the frame asks for it a moment
       later, before that fetch is done, so the browser downloaded it twice
       at once (Minecraft is a single 16-21 MB file). The preconnect above
       already saves the DNS + TLS round trips. */
  }

  /* If a framed game never loads at all, offer the new-tab route. */
  function watchdog() {
    window.setTimeout(function () {
      if (!frame || loaded) return;
      showLoading(false);
      var c = curtain();
      c.hidden = false;
      c.dataset.mode = "direct";
      $("c-label").textContent = "Timed out";
      $("c-title").textContent = "This one is taking too long";
      $("c-body").textContent =
        "It may be blocked on this network, or the host is slow. A separate " +
        "tab usually works — the game keeps loading there.";
      $("c-action").textContent = "↗ Open in a new tab";
      $("c-alt").hidden = false;
      $("c-alt").textContent = "Keep waiting";
    }, 20000);
  }

  /* -------------------------------------------------------------- playtime */

  function flush() {
    if (!since) return;
    var seconds = (Date.now() - since) / 1000;
    since = document.hidden ? 0 : Date.now();
    window.Store.addSeconds(game.id, seconds);
    counters();
  }

  /* ------------------------------------------------------- progress backup */

  /* The game writes its own progress into its origin's storage as you play. */
  var backupTimer = null;
  var gameSaveTimer = null;
  var lastBackup = 0;
  var backingUp = null;

  /* The host key to sync under. Self-hosted games (served from the arcade's
     own origin, so no `host` field and a games/ or root-relative source) sync
     under the "self" host, whose bridge is the arcade root. */
  function effectiveHost() {
    if (!game) return null;
    if (game.host && game.host !== "external") return game.host;
    if (game.host) return null;
    var src = String(game.source || game.direct || "");
    if (/^https?:/i.test(src)) return null;      // external but hostless: can't map
    return "self";
  }

  function hostOrigin() {
    var h = effectiveHost();
    return h ? (window.SITE.gameHosts || {})[h] || null : null;
  }

  function canBackup() {
    return !forced && window.Store.settings().autoBackup &&
           window.GameSaves && window.Session && window.Session.user &&
           game && hostOrigin() && !game.unavailable;
  }

  function markSaved(text, tone) {
    var badge = $("save-state");
    if (!badge) return;
    badge.hidden = false;
    badge.textContent = text;
    badge.className = "save-state" + (tone ? " " + tone : "");
  }

  /* What the host's storage looked like when this game opened. Anything that
     moves between here and a backup is this game's doing, which is the only
     reliable way to tell one game's keys from the others sharing the origin. */
  var baseline = null;

  function takeBaseline() {
    if (!window.GameSaves || !hostOrigin()) return;
    window.GameSaves.readAll(hostOrigin())
      .then(function (res) { baseline = flatten(res); })
      .catch(function () { /* no bridge on that host; attribution just waits */ });
  }

  function flatten(res) {
    var out = {};
    Object.keys(res.data || {}).forEach(function (k) { out[k] = res.data[k]; });
    Object.keys(res.cookies || {}).forEach(function (k) {
      out["cookie:" + k] = res.cookies[k];
    });
    Object.keys(res.idb || {}).forEach(function (db) {
      out["idb:" + db] = JSON.stringify(res.idb[db]).length;   // size, not contents
    });
    return out;
  }

  function backupProgress(reason) {
    if (!canBackup()) return Promise.resolve();
    if (backingUp) return backingUp;
    if (reason === "interval" && Date.now() - lastBackup < 15000) return Promise.resolve();
    lastBackup = Date.now();

    var origin = hostOrigin();
    backingUp = window.GameSaves.readAll(origin)
      .then(function (res) {
        if (window.GameKeys && baseline) {
          var now = flatten(res);
          window.GameKeys.learnFromSnapshots(game, res.host, baseline, now);
          baseline = now;
        }
        return window.GameSaves.syncUp(origin, res);
      })
      .then(function (out) {
        if (out && out.uploaded) markSaved("progress saved " + clock(), "ok");
        else if (out && out.unchanged && !saveShown && !/loaded/.test(($("save-state") || {}).textContent || "")) {
          markSaved("progress up to date", "ok");
        }
        if (out && (out.uploaded || out.unchanged)) saveShown = true;
      })
      .catch(function (err) {
        /* Offline, bridge not deployed, storage blocked or too big — say so
           rather than pretending it worked. */
        markSaved("progress not synced" + (err && err.message ? " — " + err.message : ""), "warn");
      })
      .then(function () { backingUp = null; });
    return backingUp;
  }

  var saveShown = false;
  function clock() {
    var d = new Date();
    return d.getHours() + ":" + ("0" + d.getMinutes()).slice(-2);
  }

  function watchProgress() {
    if (!canBackup()) return;
    var shown = ($("save-state") || {}).textContent || "";
    if (!saveShown && !/loaded|checking/.test(shown)) markSaved("progress saves automatically", "");
    takeBaseline();
    window.clearInterval(backupTimer);
    var heavy = game && game.category === "minecraft";
    backupTimer = window.setInterval(function () {
      if (frame && !heavy) backupProgress("interval");
    }, 20000);
    window.clearInterval(gameSaveTimer);
    if (heavy) return;
    gameSaveTimer = window.setInterval(function () {
      if (frame && !document.hidden) saveGameNow(false);
    }, 120000);
  }

  /* ------------------------------------------------------------ save now */

  /* Some games only write their progress now and then, and on play.<domain>
     every proxied game shares one backup row that big saves crowd out. The
     Save button asks the game to write what it has, then uploads just this
     game's data to its own row. The same runs every few minutes on its own. */
  var gameConflict = false;
  var savingGame = null;
  var lastGameSave = 0;

  function capped(p, ms, fallback) {
    return Promise.race([p, new Promise(function (r) { window.setTimeout(function () { r(fallback); }, ms); })]);
  }

  /* Games on play.<domain> are another origin; _mods/agent.html, loaded
     from there, reaches inside them for us. */
  var flushAgent = null;
  function agentFlush(where) {
    var origin = where.origin;
    if (!flushAgent || flushAgent.url !== where.url || !flushAgent.frame.isConnected) {
      if (flushAgent) flushAgent.frame.remove();
      var fr = document.createElement("iframe");
      fr.src = where.url;
      fr.setAttribute("aria-hidden", "true");
      fr.tabIndex = -1;
      fr.style.cssText = "position:absolute;width:1px;height:1px;left:-9999px;top:-9999px;border:0;";
      flushAgent = { frame: fr, origin: origin, url: where.url, seq: 1000000, ready: new Promise(function (r) { fr.addEventListener("load", r); }) };
      document.body.appendChild(fr);
    }
    var a = flushAgent;
    return a.ready.then(function () {
      return new Promise(function (resolve) {
        var id = ++a.seq;
        function on(e) {
          var m = e.data;
          if (e.source !== a.frame.contentWindow || e.origin !== a.origin || !m || m.channel !== "ach-mods" || m.reply !== id) return;
          window.removeEventListener("message", on);
          resolve(m.data || {});
        }
        window.addEventListener("message", on);
        a.frame.contentWindow.postMessage({ channel: "ach-mods", id: id, action: "flush" }, a.origin);
      });
    });
  }

  function flushGame() {
    if (!frame || !window.GameCheats || !window.GameCheats.flush) return Promise.resolve({});
    var w = frame.contentWindow;
    try {
      if (w && w.document && w.location.href !== "about:blank") {
        return capped(window.GameCheats.flush(w), 5000, {});
      }
    } catch (e) { /* another origin */ }
    var where = window.ModMenu && window.ModMenu.agentFor ? window.ModMenu.agentFor(frame.src) : null;
    if (!where) return Promise.resolve({});
    return capped(agentFlush(where), 6000, {});
  }

  /* Learn which keys this game moved since it opened, so its save can be
     told apart from the other games on the same origin. */
  function learnKeys() {
    if (!window.GameKeys || !baseline || !hostOrigin()) return Promise.resolve();
    return window.GameSaves.readAll(hostOrigin()).then(function (res) {
      var now = flatten(res);
      window.GameKeys.learnFromSnapshots(game, res.host, baseline, now);
      baseline = now;
    }).catch(function () {});
  }

  function saveButton(busy) {
    var b = $("a-save");
    if (!b) return;
    b.disabled = !!busy;
    b.lastChild.textContent = busy ? "Saving…" : "Save";
  }

  function saveGameNow(manual) {
    if (!game || game.unavailable) return Promise.resolve();
    if (forced && !manual) return Promise.resolve();
    if (!window.Session || !window.Session.user) {
      if (manual) {
        markSaved("sign in to save to your account", "warn");
        window.UI.toast("Sign in to save games to your account");
      }
      return Promise.resolve();
    }
    if (!frame) {
      if (manual) window.UI.toast("Start the game first, then save");
      return Promise.resolve();
    }
    if (!hostOrigin() || !window.GameSaves || !window.GameSaves.saveGame) {
      if (manual) markSaved("this game can't be cloud-saved", "warn");
      return Promise.resolve();
    }
    if (gameConflict) return Promise.resolve();
    if (savingGame) return savingGame;
    if (!manual && Date.now() - lastGameSave < 90000) return Promise.resolve();
    lastGameSave = Date.now();

    if (manual) { saveButton(true); markSaved("saving…", ""); }
    var info = {};
    savingGame = flushGame().then(function (got) {
      info = got || {};
      /* Give the game a moment to finish writing after being asked. */
      return new Promise(function (r) { window.setTimeout(r, info.flushed && info.flushed.length ? 400 : 50); });
    }).then(function () {
      return canBackup() ? backupProgress(manual ? "manual" : "game") : learnKeys();
    }).then(function () {
      return window.GameSaves.saveGame(game, hostOrigin(), info, { auto: !manual });
    }).then(function (out) {
      out = out || {};
      if (out.uploaded) {
        markSaved("saved to your account " + clock(), "ok");
        if (manual) window.UI.toast("Saved " + game.title + " to your account");
      } else if (out.empty) {
        if (manual) {
          markSaved("nothing saved yet — play until the game saves", "warn");
          window.UI.toast("This game hasn't saved anything yet. Play until it saves (finish a level or round), then press Save.");
        }
      } else if (out.newerElsewhere) {
        markSaved("newer save on another device — press Save to replace it", "warn");
      } else if (out.unchanged && manual) {
        markSaved("saved to your account " + clock(), "ok");
      }
    }).catch(function (err) {
      var msg = (err && err.message) || "offline";
      if (manual) {
        markSaved("couldn't save — " + msg, "warn");
        window.UI.toast("Couldn't save: " + msg);
      }
    }).then(function () {
      savingGame = null;
      if (manual) saveButton(false);
    });
    return savingGame;
  }

  /* --------------------------------------------------------------- actions */

  function actions() {
    $("a-play").addEventListener("click", function () {
      if (game.embeddable && !game.preferDirect) embed();
      else newTab();
    });

    $("c-action").addEventListener("click", function () {
      var mode = curtain().dataset.mode;
      if (mode === "gone") window.Shell.playRandom();
      else if (mode === "embed") embed();
      else newTab();
    });

    $("c-alt").addEventListener("click", function () {
      curtain().dataset.mode = "embed";
      embed();
    });

    $("a-tab").addEventListener("click", function () {
      if (window.Store.settings().confirmExternal &&
          !window.confirm("Open " + game.title + " in a new tab?")) return;
      newTab();
    });

    (function () {
      var cbtn = $("a-cloak");
      if (cbtn) cbtn.addEventListener("click", function () { cloakTab(); });
    })();

    $("a-full").addEventListener("click", function () {
      if (!frame) {
        if (game.embeddable) embed();
        else { newTab(); return; }
      }
      fullscreen();
    });
    var exitFull = $("stage-exit-fullscreen");
    if (exitFull) exitFull.addEventListener("click", fullscreen);
    ["fullscreenchange", "webkitfullscreenchange", "MSFullscreenChange"].forEach(function (name) {
      document.addEventListener(name, syncFullscreenUI);
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && stage().classList.contains("is-pseudo-fullscreen")) exitFullscreen();
    });

    var saveBtn = $("a-save");
    if (saveBtn) {
      saveBtn.textContent = "";
      saveBtn.appendChild(window.UI.icon("save"));
      saveBtn.appendChild(document.createTextNode("Save"));
      saveBtn.addEventListener("click", function () { saveGameNow(true); });
    }

    $("a-pin").addEventListener("click", function () {
      var on = window.Store.toggleFavorite(game.id);
      pinButton(on);
      window.UI.toast(on ? "Pinned" : "Unpinned");
    });

    var aspect = $("a-aspect");
    aspect.addEventListener("click", function () {
      tall = !tall;
      stage().classList.toggle("tall", tall);
      aspect.textContent = tall ? "16:9" : "4:3";
    });

    $("a-share").addEventListener("click", function () {
      var url = window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(
          function () { window.UI.toast("Link copied"); },
          function () { window.prompt("Copy this link:", url); }
        );
      } else {
        window.prompt("Copy this link:", url);
      }
    });

    /* Single-key shortcuts are off while a game is actually running. */
    document.addEventListener("keydown", function (event) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!window.Store.settings().shortcuts) return;
      if (document.body.dataset.gameActive) return;
      var t = event.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (event.key === "f" || event.key === "F") $("a-pin").click();
      else if (event.key === "p" || event.key === "P") $("a-play").click();
    });
  }

  /* ---------------------------------------------------------------- rating */

  function stars() {
    var host = $("stars");
    host.innerHTML = "";
    var current = window.Store.ratingFor(game.id);
    for (var i = 1; i <= 5; i++) {
      (function (value) {
        var b = window.UI.el("button", value <= current ? "on" : "", value <= current ? "★" : "☆");
        b.type = "button";
        b.setAttribute("aria-label", "Rate " + value + " of 5");
        b.addEventListener("click", function () {
          var next = current === value ? 0 : value;
          window.Store.setRating(game.id, next);
          window.UI.toast(next ? "Rated " + next + "/5" : "Rating cleared");
          stars();
        });
        host.appendChild(b);
      })(i);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
