/* Skin converter page: any picture -> 64x64 Eaglercraft skin. Logic lives in js/features/skin-convert.js,
   the 3D model in js/features/skin-preview3d.js. Everything runs locally; nothing is uploaded. */
(function () {
  "use strict";
  var SC = window.SkinConvert;
  if (!SC) return;
  function $(id) { return document.getElementById(id); }
  var els = {
    file: $("sk-file"), drop: $("sk-drop"), status: $("sk-status"), controls: $("sk-controls"), src: $("sk-src"), srcInfo: $("sk-src-info"),
    pic: $("sk-pic"), skinopts: $("sk-skinopts"), zoom: $("sk-zoom"), fx: $("sk-fx"), fy: $("sk-fy"), chest: $("sk-chest"), sleeves: $("sk-sleeves"),
    keepover: $("sk-keepover"), fill: $("sk-fill"), resample: $("sk-resample"), resampleRow: $("sk-resample-row"), modelNote: $("sk-model-note"),
    c3d: $("sk-3d"), flat: $("sk-flat"), notes: $("sk-notes"), name: $("sk-name"), dl: $("sk-dl"), dlModel: $("sk-dl-model"),
    spin: $("sk-spin"), walk: $("sk-walk"), over: $("sk-over"), front: $("sk-front"), back: $("sk-back"), sample: $("sk-sample")
  };
  var MAX_SIDE = 2048;          /* bigger pictures are shrunk on load (skins keep their exact size up to this) */
  var state = { src: null, cls: null, mode: null, model: null, result: null, fileName: "", pic: null };
  var view = window.SkinPreview3D ? window.SkinPreview3D(els.c3d, { spin: !matchMedia("(prefers-reduced-motion: reduce)").matches }) : null;
  if (view && !view.state.spin) els.spin.setAttribute("aria-pressed", "false");

  function setStatus(msg, bad) { els.status.textContent = msg; els.status.classList.toggle("is-bad", !!bad); }
  function pressed(attr, val) {
    Array.prototype.forEach.call(document.querySelectorAll("[data-" + attr + "]"), function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-" + attr) === val)); });
  }

  /* ---------------------------------------------------------------- decoding */
  function toRGBA(source, w, h) {
    var c = document.createElement("canvas");
    var scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    var ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(source, 0, 0, c.width, c.height);
    return { img: SC.img(c.width, c.height, ctx.getImageData(0, 0, c.width, c.height).data), scaled: scale < 1 };
  }
  function decode(blob) {
    /* createImageBitmap gives the first frame of a GIF and skips colour-profile conversion */
    if (window.createImageBitmap) {
      return createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" }).then(function (bm) {
        var r = toRGBA(bm, bm.width, bm.height); if (bm.close) bm.close(); return r;
      }, function () { return decodeImg(blob); });
    }
    return decodeImg(blob);
  }
  function decodeImg(blob) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(blob), im = new Image();
      im.onload = function () { URL.revokeObjectURL(url); try { res(toRGBA(im, im.naturalWidth, im.naturalHeight)); } catch (e) { rej(e); } };
      im.onerror = function () { URL.revokeObjectURL(url); rej(new Error("decode")); };
      im.src = url;
    });
  }

  function load(blob, name) {
    if (!blob || (blob.type && !/^image\//.test(blob.type))) { setStatus("That file is not a picture. Use a PNG, JPG, WebP or GIF.", true); return; }
    setStatus("Reading " + (name || "picture") + "\u2026");
    decode(blob).then(function (r) {
      state.src = r.img; state.fileName = name || "picture";
      state.cls = SC.classify(r.img);
      state.mode = state.cls.kind === "picture" ? "picture" : "skin";
      state.model = null;
      var d = SC.pictureDefaults(r.img);
      state.pic = { bounds: d.bounds };
      els.zoom.value = Math.round(d.zoom * 100); els.fx.value = Math.round(d.fx * 100); els.fy.value = Math.round(d.fy * 100);
      els.chest.checked = true; els.sleeves.checked = false;
      var base = (name || "my-skin").replace(/\.[a-z0-9]+$/i, "").replace(/[^A-Za-z0-9 _-]+/g, "-").replace(/^[-\s]+|[-\s]+$/g, "").slice(0, 32) || "my-skin";
      els.name.value = /skin/i.test(base) ? base : base + "-skin";
      els.controls.classList.remove("sk-hidden");
      run(true);
    }, function () {
      setStatus("Could not read that picture. Try saving it as a PNG or JPG first.", true);
    });
  }

  /* ---------------------------------------------------------------- convert + draw */
  function options() {
    return {
      mode: state.mode, model: state.model || "auto", fill: els.fill.value, resample: els.resample.value, overlay: els.keepover.checked,
      picture: { bounds: state.pic && state.pic.bounds, zoom: els.zoom.value / 100, fx: els.fx.value / 100, fy: els.fy.value / 100, chest: els.chest.checked, sleeves: els.sleeves.checked ? "long" : "short" }
    };
  }
  function describe(cls, src) {
    var s = src.w + "\u00d7" + src.h;
    if (cls.kind === "legacy") return s + " old-style skin" + (src.w > 64 ? " (HD)" : "") + ".";
    if (cls.kind === "modern") return s + " skin" + (src.w > 64 ? " (HD)" : "") + ".";
    return s + " picture" + (cls.maybeSkin ? " (skin-sized, but it does not look like a skin)" : "") + ".";
  }
  function run(first) {
    if (!state.src) return;
    var r;
    try { r = SC.convert(state.src, options()); } catch (e) { setStatus("Something went wrong converting that picture.", true); return; }
    state.result = r;
    if (!state.model) pressed("model", r.slim ? "slim" : "classic"); else pressed("model", state.model);
    pressed("mode", r.kind === "picture" ? "picture" : "skin");
    var isPic = r.kind === "picture";
    els.pic.classList.toggle("sk-hidden", !isPic);
    els.skinopts.querySelector("#sk-keepover").closest(".sk-row").classList.toggle("sk-hidden", isPic);
    els.resampleRow.classList.toggle("sk-hidden", isPic || (state.src.w <= 64));
    els.modelNote.textContent = isPic ? "Slim gives 3 px arms (Alex). Pick Alex in the game for slim skins."
      : r.classify.kind === "legacy" ? "Old 64\u00d732 skins are always classic; choose Slim to narrow the arms."
      : "Detected: " + (r.detectedSlim ? "slim (Alex)" : "classic (Steve)") + ". Pick the same one (Steve or Alex) in the game.";
    els.dlModel.textContent = r.slim ? "Alex" : "Steve";
    els.notes.innerHTML = "";
    (r.notes.length ? r.notes : ["Already a clean 64\u00d764 skin. Nothing needed changing."]).forEach(function (n) {
      var li = document.createElement("li"); li.textContent = n; els.notes.appendChild(li);
    });
    drawSource(r);
    drawFlat(r.img);
    if (view) view.setSkin(r.img, r.slim);
    els.dl.disabled = false;
    var lead = describe(r.classify, r.source);
    setStatus(first ? "Loaded " + state.fileName + ": " + lead + " Your skin is ready below." : lead + " Updated.");
  }
  function drawSource(r) {
    var c = els.src, a = state.src, k = Math.min(140 / a.w, 140 / a.h);
    c.width = Math.max(1, Math.round(a.w * k)); c.height = Math.max(1, Math.round(a.h * k));
    var t = document.createElement("canvas"); t.width = a.w; t.height = a.h;
    t.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(a.d), a.w, a.h), 0, 0);
    var x = c.getContext("2d");
    x.imageSmoothingEnabled = a.w > c.width;
    x.clearRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0, c.width, c.height);
    els.srcInfo.textContent = describe(r.classify, r.source);
    if (r.picture) {
      var cr = r.picture.crop;
      x.lineWidth = 2; x.strokeStyle = "#ffcc33"; x.strokeRect(cr[0] * k, cr[1] * k, cr[2] * k, cr[3] * k);
      x.strokeStyle = "#000"; x.lineWidth = 1; x.strokeRect(cr[0] * k - 1.5, cr[1] * k - 1.5, cr[2] * k + 3, cr[3] * k + 3);
    }
  }
  function drawFlat(img) {
    var c = els.flat, x = c.getContext("2d"), s = c.width / 64;
    for (var y = 0; y < 64; y++) for (var i = 0; i < 64; i++) { x.fillStyle = (i + y) & 1 ? "#3a3f48" : "#2b2f36"; x.fillRect(i * s, y * s, s, s); }
    var t = document.createElement("canvas"); t.width = 64; t.height = 64;
    t.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(img.d), 64, 64), 0, 0);
    x.imageSmoothingEnabled = false;
    x.drawImage(t, 0, 0, c.width, c.height);
  }

  /* ---------------------------------------------------------------- download */
  els.dl.addEventListener("click", function () {
    if (!state.result) return;
    var name = (els.name.value || "my-skin").trim().replace(/\.png$/i, "").replace(/[\\/:*?"<>|]+/g, "-") || "my-skin";
    SC.encodePNG(state.result.img).then(function (bytes) {
      var blob = new Blob([bytes], { type: "image/png" }), url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = name + ".png"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      setStatus("Saved " + name + ".png. Now add it in the game (steps below).");
    });
  });

  /* ---------------------------------------------------------------- inputs */
  els.file.addEventListener("change", function () { var f = els.file.files && els.file.files[0]; if (f) load(f, f.name); els.file.value = ""; });
  ["dragenter", "dragover"].forEach(function (t) { els.drop.addEventListener(t, function (e) { e.preventDefault(); els.drop.classList.add("is-over"); }); });
  ["dragleave", "drop"].forEach(function (t) { els.drop.addEventListener(t, function () { els.drop.classList.remove("is-over"); }); });
  els.drop.addEventListener("drop", function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) load(f, f.name); else setStatus("Drop a picture file (PNG, JPG, WebP or GIF).", true);
  });
  document.addEventListener("paste", function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) if (items[i].kind === "file" && /^image\//.test(items[i].type)) { load(items[i].getAsFile(), "pasted-image.png"); e.preventDefault(); return; }
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-mode]"), function (b) {
    b.addEventListener("click", function () {
      var m = b.getAttribute("data-mode");
      if (m === "skin" && state.src && !(state.src.w === state.src.h || state.src.w === state.src.h * 2)) {
        setStatus("A skin file has to be square (64\u00d764) or twice as wide as tall (64\u00d732). This picture is " + state.src.w + "\u00d7" + state.src.h + ", so it can only be made into a skin.", true);
        return;
      }
      state.mode = m; state.model = null; run();
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-model]"), function (b) {
    b.addEventListener("click", function () { state.model = b.getAttribute("data-model"); run(); });
  });
  [els.zoom, els.fx, els.fy].forEach(function (r) { r.addEventListener("input", function () { run(); }); });
  [els.chest, els.sleeves, els.keepover, els.fill, els.resample].forEach(function (r) { r.addEventListener("change", function () { run(); }); });

  /* preview buttons */
  function toggle(btn, key) {
    btn.addEventListener("click", function () {
      var on = btn.getAttribute("aria-pressed") !== "true";
      btn.setAttribute("aria-pressed", String(on));
      if (view) { var o = {}; o[key] = on; view.set(o); }
    });
  }
  toggle(els.spin, "spin"); toggle(els.walk, "walk"); toggle(els.over, "overlay");
  els.front.addEventListener("click", function () { if (view) { view.set({ spin: false }); els.spin.setAttribute("aria-pressed", "false"); view.view(0, 0.1); } });
  els.back.addEventListener("click", function () { if (view) { view.set({ spin: false }); els.spin.setAttribute("aria-pressed", "false"); view.view(Math.PI, 0.1); } });

  /* sample: a small drawn character, made into a skin (no third-party art shipped) */
  els.sample.addEventListener("click", function () {
    var c = document.createElement("canvas"); c.width = 240; c.height = 320;
    var x = c.getContext("2d");
    x.fillStyle = "#f2c79b"; x.beginPath(); x.arc(120, 90, 62, 0, Math.PI * 2); x.fill();
    x.fillStyle = "#6b3b1f"; x.beginPath(); x.arc(120, 78, 64, Math.PI, 0); x.fill();
    x.fillStyle = "#1e4fb8"; x.fillRect(92, 84, 14, 14); x.fillRect(134, 84, 14, 14);
    x.fillStyle = "#a3322a"; x.fillRect(100, 122, 40, 7);
    x.fillStyle = "#2f9e6a"; x.fillRect(60, 160, 120, 110);
    x.fillStyle = "#ffffff"; x.fillRect(108, 190, 24, 24);
    x.fillStyle = "#2b3a7a"; x.fillRect(70, 270, 44, 50); x.fillRect(126, 270, 44, 50);
    c.toBlob(function (b) { load(b, "sample-character.png"); }, "image/png");
  });

  window.achSkinConverter = { state: state, view: view, load: load };
})();
