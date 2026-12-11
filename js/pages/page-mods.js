/* Mod Hub: live Modrinth search for 1.8.8 / 1.12.2 / 1.12.1 with an offline snapshot fallback.
   All text is set with textContent; icon and download URLs must be on cdn.modrinth.com. */
(function () {
  "use strict";
  var API = "https://api.modrinth.com/v2";
  var PAGE = 24;
  var $ = function (id) { return document.getElementById(id); };
  var grid = $("mh-grid"), statusEl = $("mh-status"), moreBtn = $("mh-more");
  var state = { v: "1.12.2", q: "", loader: "", cat: "", sort: "downloads", offset: 0, total: 0, offline: false, seq: 0 };
  var timer = null;

  function fmt(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
    return String(n);
  }
  function safeCdn(u) {
    try { var x = new URL(u); return x.protocol === "https:" && /(^|\.)modrinth\.com$/.test(x.hostname) ? x.href : ""; } catch (e) { return ""; }
  }
  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function loadersOf(h) {
    var L = ["forge", "fabric", "neoforge", "quilt", "liteloader", "rift", "modloader"];
    return (h.categories || h.loaders || []).filter(function (c) { return L.indexOf(c) > -1; });
  }

  function card(h) {
    var a = mk("article", "mh-card");
    var icon = safeCdn(h.icon_url || h.icon);
    var ico;
    if (icon) {
      ico = mk("img", "mh-ico"); ico.src = icon; ico.alt = ""; ico.loading = "lazy"; ico.width = 56; ico.height = 56;
      ico.addEventListener("error", function () { var f = mk("div", "mh-ico", (h.title || "?").charAt(0).toUpperCase()); ico.replaceWith(f); });
    } else ico = mk("div", "mh-ico", (h.title || "?").charAt(0).toUpperCase());
    var body = mk("div", "mh-body");
    body.appendChild(mk("h3", "", h.title));
    body.appendChild(mk("span", "mh-by", "by " + (h.author || "unknown")));
    body.appendChild(mk("p", "mh-desc", h.description || h.desc || ""));
    var meta = mk("ul", "mh-meta");
    var dl = h.downloads != null ? h.downloads : h.dl;
    meta.appendChild(mk("li", "", "⇩ " + fmt(dl || 0)));
    loadersOf(h).forEach(function (l) { meta.appendChild(mk("li", "", l)); });
    (h.display_categories || h.cats || []).filter(function (c) { return loadersOf({ categories: [c] }).length === 0; }).slice(0, 2)
      .forEach(function (c) { meta.appendChild(mk("li", "", c)); });
    body.appendChild(meta);
    var act = mk("div", "mh-act");
    var btn = mk("button", "btn btn-cta", "Download " + state.v);
    btn.type = "button";
    btn.addEventListener("click", function () { download(h, btn); });
    var det = mk("a", "btn btn-flat", "Details");
    det.href = "https://modrinth.com/mod/" + encodeURIComponent(h.slug); det.target = "_blank"; det.rel = "noopener noreferrer";
    act.appendChild(btn); act.appendChild(det);
    body.appendChild(act);
    a.appendChild(ico); a.appendChild(body);
    return a;
  }

  function download(h, btn) {
    var id = h.project_id || h.id, old = btn.textContent;
    btn.disabled = true; btn.textContent = "Finding file…";
    var u = API + "/project/" + encodeURIComponent(id) + "/version?game_versions=" + encodeURIComponent(JSON.stringify([state.v])) +
      (state.loader ? "&loaders=" + encodeURIComponent(JSON.stringify([state.loader])) : "");
    fetch(u).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (vs) {
      var f = null;
      for (var i = 0; i < vs.length && !f; i++) {
        var files = vs[i].files || [];
        f = files.filter(function (x) { return x.primary; })[0] || files[0];
      }
      var url = f && safeCdn(f.url);
      if (!url) throw new Error("none");
      var a = document.createElement("a"); a.href = url; a.rel = "noopener noreferrer"; a.download = f.filename;
      document.body.appendChild(a); a.click(); a.remove();
      statusEl.textContent = "Downloading " + f.filename + " (" + (f.size ? (f.size / 1048576).toFixed(2) + " MB" : "size unknown") + ").";
    }).catch(function () {
      statusEl.textContent = "Couldn't find a " + state.v + " file for " + h.title + ". Opening its Modrinth page instead.";
      window.open("https://modrinth.com/mod/" + encodeURIComponent(h.slug) + "/versions", "_blank", "noopener,noreferrer");
    }).then(function () { btn.disabled = false; btn.textContent = old; });
  }

  function facets() {
    var f = [["versions:" + state.v], ["project_type:mod"]];
    if (state.loader) f.push(["categories:" + state.loader]);
    if (state.cat) f.push(["categories:" + state.cat]);
    return JSON.stringify(f);
  }

  function snapshot(reset) {
    var S = window.MODS_SNAPSHOT; state.offline = true;
    if (!S) { statusEl.textContent = "Couldn't reach Modrinth and no offline list is available."; return; }
    var q = state.q.toLowerCase();
    var list = S.mods.filter(function (m) {
      return m.v.indexOf(state.v) > -1 && (!state.loader || m.loaders.indexOf(state.loader) > -1) &&
        (!state.cat || m.cats.indexOf(state.cat) > -1) &&
        (!q || (m.title + " " + m.desc + " " + m.author).toLowerCase().indexOf(q) > -1);
    });
    var key = { downloads: "dl", follows: "fol", updated: "upd", newest: "upd", relevance: "dl" }[state.sort];
    list.sort(function (a, b) { return a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0; });
    state.total = list.length;
    list.slice(state.offset, state.offset + PAGE).forEach(function (m) {
      var c = Object.assign({}, m, { project_id: m.id }); grid.appendChild(card(c));
    });
    state.offset += PAGE;
    statusEl.textContent = "Offline mode: showing the saved list from " + S.built + " (" + state.total + " mods). Modrinth isn't reachable right now.";
    moreBtn.hidden = state.offset >= state.total;
  }

  function load(reset) {
    var my = ++state.seq;
    if (reset) { state.offset = 0; grid.textContent = ""; }
    moreBtn.disabled = true;
    statusEl.textContent = "Loading…";
    var url = API + "/search?facets=" + encodeURIComponent(facets()) + "&limit=" + PAGE + "&offset=" + state.offset +
      "&index=" + state.sort + (state.q ? "&query=" + encodeURIComponent(state.q) : "");
    fetch(url).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
      if (my !== state.seq) return;
      state.offline = false; state.total = d.total_hits;
      d.hits.forEach(function (h) { grid.appendChild(card(h)); });
      state.offset += d.hits.length;
      statusEl.textContent = state.total ? "Showing " + Math.min(state.offset, state.total) + " of " + state.total.toLocaleString() + " mods for " + state.v + "." : "No mods match that. Try fewer filters.";
      moreBtn.hidden = state.offset >= state.total;
    }).catch(function () {
      if (my !== state.seq) return;
      state.offset = reset ? 0 : state.offset;
      snapshot(reset);
    }).then(function () { if (my === state.seq) moreBtn.disabled = false; });
  }

  function sync() {
    var p = new URLSearchParams();
    if (state.v !== "1.12.2") p.set("v", state.v);
    if (state.q) p.set("q", state.q);
    if (state.loader) p.set("loader", state.loader);
    if (state.cat) p.set("cat", state.cat);
    if (state.sort !== "downloads") p.set("sort", state.sort);
    history.replaceState(null, "", location.pathname + (p.toString() ? "?" + p : ""));
  }
  function refresh() { sync(); load(true); }

  var p = new URLSearchParams(location.search);
  if (["1.8.8", "1.12.2", "1.12.1"].indexOf(p.get("v")) > -1) state.v = p.get("v");
  state.q = (p.get("q") || "").slice(0, 100);
  if (["forge", "fabric", "liteloader"].indexOf(p.get("loader")) > -1) state.loader = p.get("loader");
  if (/^[a-z-]+$/.test(p.get("cat") || "")) state.cat = p.get("cat");
  if (["downloads", "follows", "updated", "newest", "relevance"].indexOf(p.get("sort")) > -1) state.sort = p.get("sort");
  $("mh-q").value = state.q; $("mh-loader").value = state.loader; $("mh-cat").value = state.cat; $("mh-sort").value = state.sort;
  if (!$("mh-cat").value) state.cat = "";
  Array.prototype.forEach.call(document.querySelectorAll("#mh-ver .pill"), function (b) {
    b.setAttribute("aria-pressed", String(b.dataset.v === state.v));
    b.addEventListener("click", function () {
      state.v = b.dataset.v;
      Array.prototype.forEach.call(document.querySelectorAll("#mh-ver .pill"), function (x) { x.setAttribute("aria-pressed", String(x === b)); });
      refresh();
    });
  });
  $("mh-q").addEventListener("input", function (e) { clearTimeout(timer); timer = setTimeout(function () { state.q = e.target.value.trim(); if (state.q && state.sort !== "relevance") { state.sort = "relevance"; $("mh-sort").value = "relevance"; } refresh(); }, 300); });
  $("mh-loader").addEventListener("change", function (e) { state.loader = e.target.value; refresh(); });
  $("mh-cat").addEventListener("change", function (e) { state.cat = e.target.value; refresh(); });
  $("mh-sort").addEventListener("change", function (e) { state.sort = e.target.value; refresh(); });
  $("mh-reset").addEventListener("click", function () {
    state.q = ""; state.loader = ""; state.cat = ""; state.sort = "downloads";
    $("mh-q").value = ""; $("mh-loader").value = ""; $("mh-cat").value = ""; $("mh-sort").value = "downloads"; refresh();
  });
  moreBtn.addEventListener("click", function () { load(false); });
  load(true);
})();
