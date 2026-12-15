/* Skin converter core (no DOM). Turns any RGBA image into a 64x64 Minecraft/Eaglercraft skin.
   Used by js/pages/page-skin-converter.js; also loads in Node for tests (module.exports).

   What the games accept (read from the clients' own code):
   - Eaglercraft 1.8.8 / 1.12.2 (GuiScreenEditProfile "Add Skin"): a PNG that is exactly 64x64 or
     64x32, anything else is refused with "Eaglercraft only supports 64x32 or 64x64 skins".
     64x32 is converted by its SkinConverter.convert64x32to64x64 (same copies as vanilla 1.8), and
     the body base rectangle x16-40,y20-32 is forced opaque. Nothing else is cleaned up, so holes
     and semi-transparent base pixels show up as see-through in game. We clean them here.
   - Vanilla 1.8 (ImageBufferDownload): setAreaTransparent(32,0,64,32) (an all-opaque hat region
     is wiped), setAreaOpaque on the head, body/right limbs and left limbs base rectangles. */
(function (root) {
  "use strict";

  function img(w, h, d) { return { w: w, h: h, d: d || new Uint8ClampedArray(w * h * 4) }; }
  function clone(a) { return img(a.w, a.h, new Uint8ClampedArray(a.d)); }
  function idx(a, x, y) { return (y * a.w + x) * 4; }
  function get(a, x, y) { var i = idx(a, x, y); return [a.d[i], a.d[i + 1], a.d[i + 2], a.d[i + 3]]; }
  function set(a, x, y, c) { var i = idx(a, x, y); a.d[i] = c[0]; a.d[i + 1] = c[1]; a.d[i + 2] = c[2]; a.d[i + 3] = c.length > 3 ? c[3] : 255; }

  /* ------------------------------------------------------------ layout */
  /* ModelBox UV layout for a box of w x h x d at (u, v) */
  function boxFaces(u, v, w, h, d) {
    return {
      top: [u + d, v, w, d], bottom: [u + d + w, v, w, d],
      right: [u, v + d, d, h], front: [u + d, v + d, w, h],
      left: [u + d + w, v + d, d, h], back: [u + d + w + d, v + d, w, h]
    };
  }
  function parts(slim) {
    var aw = slim ? 3 : 4;
    return {
      head: { base: [0, 0], over: [32, 0], size: [8, 8, 8] },
      body: { base: [16, 16], over: [16, 32], size: [8, 12, 4] },
      rarm: { base: [40, 16], over: [40, 32], size: [aw, 12, 4] },
      larm: { base: [32, 48], over: [48, 48], size: [aw, 12, 4] },
      rleg: { base: [0, 16], over: [0, 32], size: [4, 12, 4] },
      lleg: { base: [16, 48], over: [0, 48], size: [4, 12, 4] }
    };
  }
  var FACE_NAMES = ["top", "bottom", "right", "front", "left", "back"];
  function eachFace(slim, layer, fn) {
    var P = parts(slim);
    Object.keys(P).forEach(function (name) {
      var p = P[name], uv = p[layer], f = boxFaces(uv[0], uv[1], p.size[0], p.size[1], p.size[2]);
      FACE_NAMES.forEach(function (fn2) { fn(name, fn2, f[fn2]); });
    });
  }
  /* 0 = unused, 1 = base layer, 2 = overlay layer */
  var maskCache = {};
  function layerMask(slim) {
    var k = slim ? "s" : "c";
    if (maskCache[k]) return maskCache[k];
    var m = new Uint8Array(4096);
    ["base", "over"].forEach(function (layer, li) {
      eachFace(slim, layer, function (_p, _f, r) {
        for (var y = r[1]; y < r[1] + r[3]; y++) for (var x = r[0]; x < r[0] + r[2]; x++) m[y * 64 + x] = li + 1;
      });
    });
    return (maskCache[k] = m);
  }

  /* ------------------------------------------------------------ 64x32 -> 64x64 (vanilla/Eaglercraft) */
  function copyFlip(src, dst, dx1, dy1, dx2, dy2, sx1, sy1, sx2, sy2) {
    /* mirrors SkinConverter.copyRawPixels(…12 args): dx1 > dx2 means flip horizontally */
    var flip = dx1 > dx2, dx = flip ? dx2 : dx1, w = sx2 - sx1, h = sy2 - sy1;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      set(dst, flip ? dx + w - x - 1 : dx + x, dy1 + y, get(src, sx1 + x, sy1 + y));
    }
  }
  function legacyTo64(src) {
    var o = img(64, 64);
    for (var y = 0; y < 32; y++) for (var x = 0; x < 64; x++) set(o, x, y, get(src, x, y));
    copyFlip(src, o, 24, 48, 20, 52, 4, 16, 8, 20);
    copyFlip(src, o, 28, 48, 24, 52, 8, 16, 12, 20);
    copyFlip(src, o, 20, 52, 16, 64, 8, 20, 12, 32);
    copyFlip(src, o, 24, 52, 20, 64, 4, 20, 8, 32);
    copyFlip(src, o, 28, 52, 24, 64, 0, 20, 4, 32);
    copyFlip(src, o, 32, 52, 28, 64, 12, 20, 16, 32);
    copyFlip(src, o, 40, 48, 36, 52, 44, 16, 48, 20);
    copyFlip(src, o, 44, 48, 40, 52, 48, 16, 52, 20);
    copyFlip(src, o, 36, 52, 32, 64, 48, 20, 52, 32);
    copyFlip(src, o, 40, 52, 36, 64, 44, 20, 48, 32);
    copyFlip(src, o, 44, 52, 40, 64, 40, 20, 44, 32);
    copyFlip(src, o, 48, 52, 44, 64, 52, 20, 56, 32);
    return o;
  }

  /* ------------------------------------------------------------ resampling */
  /* Downscale to w x h. method: "auto" (majority colour of each cell when one colour covers at least
     half of it, else an alpha-weighted average), "nearest" (centre sample) or "average". */
  function resample(a, w, h, method) {
    method = method || "auto";
    var o = img(w, h), sx = a.w / w, sy = a.h / h;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      if (method === "nearest" || sx < 1 || sy < 1) {
        set(o, x, y, get(a, Math.min(a.w - 1, Math.floor((x + 0.5) * sx)), Math.min(a.h - 1, Math.floor((y + 0.5) * sy))));
        continue;
      }
      var x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx)), y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      var n = 0, r = 0, g = 0, b = 0, al = 0, counts = {}, best = null, bestN = 0;
      for (var j = y0; j < y1; j++) for (var i = x0; i < x1; i++) {
        var p = get(a, i, j), wa = p[3] / 255;
        r += p[0] * wa; g += p[1] * wa; b += p[2] * wa; al += p[3]; n++;
        if (method === "auto") {
          var key = p[3] < 128 ? "t" : (p[0] << 16 | p[1] << 8 | p[2]) + ":" + p[3];
          var c = (counts[key] = (counts[key] || 0) + 1);
          if (c > bestN) { bestN = c; best = p[3] < 128 ? [0, 0, 0, 0] : p; }
        }
      }
      if (method === "auto" && bestN * 2 >= n) { set(o, x, y, best); continue; }
      var aw = al / 255;
      set(o, x, y, aw > 0 ? [Math.round(r / aw), Math.round(g / aw), Math.round(b / aw), Math.round(al / n)] : [0, 0, 0, 0]);
    }
    return o;
  }
  /* area average of a sub-rectangle (photos) */
  function cropTo(a, cx, cy, cw, ch, w, h) {
    var o = img(w, h);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var ax = cx + x * cw / w, bx = cx + (x + 1) * cw / w, ay = cy + y * ch / h, by = cy + (y + 1) * ch / h;
      var r = 0, g = 0, b = 0, al = 0, n = 0;
      var i0 = Math.floor(ax), i1 = Math.max(i0 + 1, Math.ceil(bx)), j0 = Math.floor(ay), j1 = Math.max(j0 + 1, Math.ceil(by));
      for (var j = j0; j < j1; j++) for (var i = i0; i < i1; i++) {
        var ii = Math.min(a.w - 1, Math.max(0, i)), jj = Math.min(a.h - 1, Math.max(0, j));
        var p = get(a, ii, jj), wa = p[3] / 255;
        r += p[0] * wa; g += p[1] * wa; b += p[2] * wa; al += p[3]; n++;
      }
      var aw = al / 255;
      set(o, x, y, aw > 0 ? [r / aw, g / aw, b / aw, al / n] : [0, 0, 0, 0]);
    }
    return o;
  }

  /* ------------------------------------------------------------ classification */
  function alphaRatio(a, rects) {
    var t = 0, n = 0, sx = a.w / 64, sy = a.h / (a.h * 2 === a.w ? 32 : 64);
    rects.forEach(function (r) {
      for (var y = Math.floor(r[1] * sy); y < Math.floor((r[1] + r[3]) * sy); y++)
        for (var x = Math.floor(r[0] * sx); x < Math.floor((r[0] + r[2]) * sx); x++) { n++; if (a.d[idx(a, x, y) + 3] < 128) t++; }
    });
    return n ? t / n : 0;
  }
  /* Returns { kind: "modern"|"legacy"|"picture", scale, exact, reason } */
  function classify(a) {
    var square = a.w === a.h, legacy = a.w === a.h * 2;
    if (!square && !legacy) return { kind: "picture", reason: "Not shaped like a skin (" + a.w + "\u00d7" + a.h + ")." };
    var exact = a.w % 64 === 0, scale = a.w / 64;
    /* the unused corners of the head and hat areas are transparent in real skins */
    var corners = alphaRatio(a, [[0, 0, 8, 8], [24, 0, 16, 8], [56, 0, 8, 8]]);
    var looks = corners > 0.9;
    if (!looks && !(exact && a.w <= 1024)) return { kind: "picture", reason: "Shaped like a skin but does not look like one." };
    if (!looks && a.w > 64 && corners < 0.5) {
      /* a big square photo that happens to be 512x512 etc: opaque corners and no clear layout */
      return { kind: "picture", maybeSkin: true, scale: scale, exact: exact, legacy: legacy, reason: "Shaped like a skin, but the empty corners are filled in." };
    }
    return { kind: legacy ? "legacy" : "modern", scale: scale, exact: exact, looks: looks };
  }

  /* ------------------------------------------------------------ slim detection / arm remap */
  function allClear(a, x0, y0, w, h) {
    for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) if (a.d[idx(a, x, y) + 3] !== 0) return false;
    return true;
  }
  function allSame(a, x0, y0, w, h) {
    var f = get(a, x0, y0).join();
    for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) if (get(a, x, y).join() !== f) return false;
    return true;
  }
  /* 64x64 only. In a slim (Alex) skin x54-55,y20-31 and x50-51,y16-19 (right arm) are unused. */
  function detectSlim(a) {
    var right = allClear(a, 54, 20, 2, 12) && allClear(a, 50, 16, 2, 4);
    if (right) return true;
    /* some editors fill unused pixels with one flat colour (often black) */
    var rightFlat = allSame(a, 54, 20, 2, 12) && allSame(a, 50, 16, 2, 4) && get(a, 54, 20).join() === get(a, 50, 16).join() && get(a, 54, 20).join() !== get(a, 53, 20).join();
    var leftFlat = allSame(a, 46, 52, 2, 12) && allSame(a, 42, 48, 2, 4) && get(a, 46, 52).join() === get(a, 54, 20).join();
    return rightFlat && leftFlat;
  }
  function mapCol(t, wf, wt) { return Math.max(0, Math.min(wf - 1, Math.round((t + 0.5) * wf / wt - 0.5))); }
  /* Re-lay the arm textures between slim (3px) and classic (4px). */
  function remapArms(a, fromSlim, toSlim) {
    if (!!fromSlim === !!toSlim) return clone(a);
    var o = clone(a), Pf = parts(fromSlim), Pt = parts(toSlim);
    ["rarm", "larm"].forEach(function (name) {
      ["base", "over"].forEach(function (layer) {
        var pf = Pf[name], pt = Pt[name], u = pf[layer][0], v = pf[layer][1];
        var ff = boxFaces(u, v, pf.size[0], 12, 4), ft = boxFaces(u, v, pt.size[0], 12, 4);
        for (var y = v; y < v + 16; y++) for (var x = u; x < u + 16; x++) set(o, x, y, [0, 0, 0, 0]);
        FACE_NAMES.forEach(function (fn) {
          var s = ff[fn], t = ft[fn];
          for (var y = 0; y < t[3]; y++) for (var x = 0; x < t[2]; x++) set(o, t[0] + x, t[1] + y, get(a, s[0] + mapCol(x, s[2], t[2]), s[1] + y));
        });
      });
    });
    return o;
  }

  /* ------------------------------------------------------------ clean-up */
  /* opts.fill: "nearest" (default) or "black"; opts.vanillaHat (default true)
     Returns { img, report: {holes, semi, overlaySemi, hatWiped, cleared} } */
  function normalize(src, slim, opts) {
    opts = opts || {};
    var a = clone(src), m = layerMask(slim), rep = { holes: 0, semi: 0, overlaySemi: 0, hatWiped: false, cleared: 0 };
    /* hat clean-up, like vanilla setAreaTransparent(32, 0, 64, 32): a hat area with no see-through pixel
       is a painted background, not a hat, so it is dropped (else it draws a box round the head) */
    if (opts.vanillaHat !== false) {
      /* we check only the hat rectangle (32-64 x 0-16, unused corners included): when even the
         corners are painted, the hat is background paint. This catches everything vanilla's
         32-64 x 0-32 check does, plus old 64x32 skins whose arm area has a transparent gap. */
      var anyClear = false;
      for (var y = 0; y < 16 && !anyClear; y++) for (var x = 32; x < 64; x++) if (a.d[idx(a, x, y) + 3] < 128) { anyClear = true; break; }
      if (!anyClear) {
        rep.hatWiped = true;
        for (var y2 = 0; y2 < 16; y2++) for (var x2 = 32; x2 < 64; x2++) set(a, x2, y2, [0, 0, 0, 0]);
      }
    }
    var src2 = clone(a);
    /* base layer: opaque; holes filled per face */
    eachFace(slim, "base", function (_p, _f, r) {
      var opaque = [];
      for (var y = r[1]; y < r[1] + r[3]; y++) for (var x = r[0]; x < r[0] + r[2]; x++) if (src2.d[idx(src2, x, y) + 3] >= 128) opaque.push([x, y]);
      for (var y3 = r[1]; y3 < r[1] + r[3]; y3++) for (var x3 = r[0]; x3 < r[0] + r[2]; x3++) {
        var i = idx(a, x3, y3), al = src2.d[i + 3];
        if (al === 255) continue;
        if (al >= 128) { a.d[i + 3] = 255; rep.semi++; continue; }
        rep.holes++;
        var c = [0, 0, 0, 255];
        if (opts.fill !== "black" && opaque.length) {
          var best = 1e9;
          for (var k = 0; k < opaque.length; k++) {
            var dx = opaque[k][0] - x3, dy = opaque[k][1] - y3, dd = dx * dx + dy * dy;
            if (dd < best) { best = dd; c = get(src2, opaque[k][0], opaque[k][1]); c[3] = 255; }
          }
        }
        set(a, x3, y3, c);
      }
    });
    for (var p = 0; p < 4096; p++) {
      var j = p * 4;
      if (m[p] === 2) {
        if (a.d[j + 3] === 0) { a.d[j] = a.d[j + 1] = a.d[j + 2] = 0; }
        else if (a.d[j + 3] < 255) rep.overlaySemi++;
      } else if (m[p] === 0) {
        if (a.d[j + 3] !== 0) rep.cleared++;
        a.d[j] = a.d[j + 1] = a.d[j + 2] = a.d[j + 3] = 0;
      }
    }
    return { img: a, report: rep };
  }
  /* remove the hat/jacket/sleeve layer entirely */
  function stripOverlay(a, slim) {
    var o = clone(a), m = layerMask(slim);
    for (var p = 0; p < 4096; p++) if (m[p] === 2) o.d[p * 4] = o.d[p * 4 + 1] = o.d[p * 4 + 2] = o.d[p * 4 + 3] = 0;
    return o;
  }

  /* ------------------------------------------------------------ picture -> skin */
  function lum(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, 255]; }
  function shade(c, f) { return [Math.min(255, c[0] * f), Math.min(255, c[1] * f), Math.min(255, c[2] * f), 255]; }
  function avg(list) {
    var r = 0, g = 0, b = 0, n = 0;
    list.forEach(function (c) { if (c[3] >= 128) { r += c[0]; g += c[1]; b += c[2]; n++; } });
    return n ? [r / n, g / n, b / n, 255] : [128, 128, 128, 255];
  }
  /* bounding box of the visible pixels (character drawings on a transparent background) */
  function opaqueBounds(a) {
    var x0 = a.w, y0 = a.h, x1 = -1, y1 = -1;
    for (var y = 0; y < a.h; y++) for (var x = 0; x < a.w; x++) if (a.d[idx(a, x, y) + 3] >= 128) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return x1 < 0 ? [0, 0, a.w, a.h] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
  }
  /* small deterministic k-means; returns clusters sorted by population */
  function palette(a, k) {
    var small = a.w * a.h > 4096 ? cropTo(a, 0, 0, a.w, a.h, Math.min(64, a.w), Math.min(64, a.h)) : a, pts = [];
    for (var i = 0; i < small.d.length; i += 4) if (small.d[i + 3] >= 128) pts.push([small.d[i], small.d[i + 1], small.d[i + 2]]);
    if (!pts.length) return [{ c: [128, 128, 128, 255], n: 1 }];
    pts.sort(function (p, q) { return lum(p) - lum(q); });
    var cs = [];
    for (var c = 0; c < k; c++) cs.push(pts[Math.floor((c + 0.5) * pts.length / k)].slice());
    var asg = new Array(pts.length);
    for (var it = 0; it < 12; it++) {
      var sums = cs.map(function () { return [0, 0, 0, 0]; });
      pts.forEach(function (p, pi) {
        var best = 0, bd = 1e12;
        cs.forEach(function (q, qi) { var d = (p[0] - q[0]) * (p[0] - q[0]) + (p[1] - q[1]) * (p[1] - q[1]) + (p[2] - q[2]) * (p[2] - q[2]); if (d < bd) { bd = d; best = qi; } });
        asg[pi] = best; var s = sums[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
      });
      cs = cs.map(function (q, qi) { var s = sums[qi]; return s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : q; });
      if (it === 11) return cs.map(function (q, qi) { return { c: [q[0], q[1], q[2], 255], n: sums[qi][3] }; })
        .filter(function (e) { return e.n > 0; }).sort(function (x, y) { return y.n - x.n; });
    }
  }
  function sat(c) { var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]); return mx ? (mx - mn) / mx : 0; }
  /* A deterministic per-pixel wobble so flat colours look like cloth instead of plastic. */
  function noise(x, y) { var h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) & 255) / 255; }

  /* opts: { zoom 0.2-1 (face crop size as a share of the shorter side), fx, fy 0-1 (face crop centre),
     chest: true|false (picture on the chest), sleeves: "short"|"long", slim } */
  /* 8x8 faces lose detail when averaged; a little contrast and saturation keeps them readable */
  function punch(t) {
    var m = 0, n = 0, i;
    for (i = 0; i < t.d.length; i += 4) if (t.d[i + 3] >= 128) { m += lum([t.d[i], t.d[i + 1], t.d[i + 2]]); n++; }
    m = n ? m / n : 128;
    for (i = 0; i < t.d.length; i += 4) {
      var l = lum([t.d[i], t.d[i + 1], t.d[i + 2]]);
      for (var c = 0; c < 3; c++) { var v = t.d[i + c]; v = l + (v - l) * 1.2; v = m + (v - m) * 1.18; t.d[i + c] = v; }
    }
    return t;
  }
  function pictureDefaults(a) {
    var b = opaqueBounds(a), hasAlpha = b[2] < a.w || b[3] < a.h;
    var tall = b[3] > b[2] * 1.15;
    /* a cut-out character drawing: the head is near the top; a photo: the face is usually near the middle */
    if (hasAlpha && tall) return { bounds: b, zoom: 0.85, fx: 0.5, fy: 0.18, chest: true, sleeves: "short", trimmed: true };
    return { bounds: b, zoom: tall ? 0.55 : 0.6, fx: 0.5, fy: tall ? 0.38 : 0.45, chest: true, sleeves: "short", trimmed: hasAlpha };
  }
  function pictureToSkin(a, opts) {
    var d = pictureDefaults(a);
    opts = Object.assign({}, d, opts || {});
    var b = opts.bounds || d.bounds, slim = !!opts.slim;
    var pal = palette(a, 5);
    /* face crop */
    var side = Math.max(4, Math.min(b[2], b[3]) * opts.zoom);
    var cx = b[0] + b[2] * opts.fx - side / 2, cy = b[1] + b[3] * opts.fy - side / 2;
    cx = Math.max(b[0], Math.min(b[0] + b[2] - side, cx)); cy = Math.max(b[1], Math.min(b[1] + b[3] - side, cy));
    var face = punch(cropTo(a, cx, cy, side, side, 8, 8));
    /* chest: the whole picture, cropped to 2:3 */
    var cw = b[2], ch = b[3];
    if (cw / ch > 8 / 12) cw = ch * 8 / 12; else ch = cw * 12 / 8;
    var chest = punch(cropTo(a, b[0] + (b[2] - cw) / 2, b[1] + (b[3] - ch) / 2, cw, ch, 8, 12));
    /* colours */
    var faceCols = []; for (var i = 0; i < 64; i++) faceCols.push(get(face, i % 8, i >> 3));
    var skinTone = avg([2, 3, 4, 5].reduce(function (l, x) { return l.concat([get(face, x, 4), get(face, x, 5)]); }, []));
    var hair = avg([0, 1, 2, 3, 4, 5, 6, 7].map(function (x) { return get(face, x, 0); }).concat([get(face, 0, 1), get(face, 7, 1), get(face, 0, 2), get(face, 7, 2)]));
    var ranked = pal.slice().sort(function (p, q) { return (q.n * (0.6 + sat(q.c))) - (p.n * (0.6 + sat(p.c))); });
    var shirt = ranked[0].c;
    var rest = pal.filter(function (e) { return e.c !== shirt; });
    var pants = rest.length ? rest.slice(0, 3).sort(function (p, q) { return lum(p.c) - lum(q.c); })[0].c : shade(shirt, 0.6);
    if (Math.abs(lum(pants) - lum(shirt)) < 18) pants = shade(pants, lum(shirt) > 90 ? 0.62 : 1.5);
    var shoes = shade(pants, 0.55);
    var bg = shirt;
    function solid(c) { return function () { return c; }; }
    function over(c, base) { return c[3] >= 250 ? [c[0], c[1], c[2], 255] : mix(base, c, c[3] / 255); }

    var o = img(64, 64);
    function paint(r, colourAt, wobble) {
      for (var y = 0; y < r[3]; y++) for (var x = 0; x < r[2]; x++) {
        var c = colourAt(x, y);
        if (wobble) c = shade(c, 0.95 + noise(r[0] + x, r[1] + y) * 0.08);
        set(o, r[0] + x, r[1] + y, [Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), 255]);
      }
    }
    var P = parts(slim);
    function F(name) { var p = P[name]; return boxFaces(p.base[0], p.base[1], p.size[0], p.size[1], p.size[2]); }
    /* head */
    var H = F("head");
    paint(H.front, function (x, y) { return over(get(face, x, y), hair); }, false);
    paint(H.top, function (x, y) { return mix(hair, over(get(face, x, 0), hair), y / 10); }, true);
    paint(H.back, solid(hair), true);
    paint(H.bottom, solid(shade(skinTone, 0.9)), true);
    /* sides: continue the face's edge columns toward the back of the head */
    paint(H.right, function (x, y) { return mix(hair, over(get(face, 0, y), hair), Math.max(0, (x - 3) / 5)); }, true);
    paint(H.left, function (x, y) { return mix(over(get(face, 7, y), hair), hair, Math.min(1, x / 5)); }, true);
    /* body */
    var B = F("body");
    if (opts.chest) {
      paint(B.front, function (x, y) { return over(get(chest, x, y), bg); }, false);
      paint(B.right, function (x, y) { return over(get(chest, 0, y), bg); }, true);
      paint(B.left, function (x, y) { return over(get(chest, 7, y), bg); }, true);
      paint(B.top, function (x) { return over(get(chest, x, 0), bg); }, true);
      paint(B.back, solid(shirt), true);
    } else {
      ["front", "right", "left", "top", "back"].forEach(function (f) { paint(B[f], solid(shirt), true); });
    }
    paint(B.bottom, solid(pants), true);
    /* arms */
    var sleeve = opts.sleeves === "long" ? 12 : 4;
    ["rarm", "larm"].forEach(function (n) {
      var A = F(n);
      ["front", "back", "right", "left"].forEach(function (f) { paint(A[f], function (x, y) { return y < sleeve ? shirt : skinTone; }, true); });
      paint(A.top, solid(shirt), true);
      paint(A.bottom, solid(sleeve >= 12 ? shirt : skinTone), true);
    });
    /* legs */
    ["rleg", "lleg"].forEach(function (n) {
      var L = F(n);
      ["front", "back", "right", "left"].forEach(function (f) { paint(L[f], function (x, y) { return y >= 9 ? shoes : pants; }, true); });
      paint(L.top, solid(pants), true);
      paint(L.bottom, solid(shoes), true);
    });
    return { img: o, colours: { shirt: shirt, pants: pants, shoes: shoes, hair: hair, skin: skinTone }, crop: [cx, cy, side, side], bounds: b };
  }

  /* ------------------------------------------------------------ whole pipeline */
  /* opts: { mode: "auto"|"skin"|"picture", model: "auto"|"classic"|"slim", resample, fill, overlay: true|false,
             picture: {…pictureToSkin opts} }
     Returns { img, slim, detectedSlim, kind, source, report, notes[] } */
  function convert(a, opts) {
    opts = opts || {};
    var cls = classify(a), notes = [], kind = cls.kind;
    if (opts.mode === "skin" && kind === "picture") {
      if (a.w === a.h || a.w === a.h * 2) kind = a.w === a.h ? "modern" : "legacy";
      else notes.push("This picture is not 1:1 or 2:1, so it cannot be read as a skin layout.");
    }
    if (opts.mode === "picture") kind = "picture";
    var res = { kind: kind, classify: cls, source: { w: a.w, h: a.h }, notes: notes };
    if (kind === "picture") {
      var wantSlim = opts.model === "slim";
      var p = pictureToSkin(a, Object.assign({}, opts.picture || {}, { slim: wantSlim }));
      res.picture = p; res.slim = wantSlim; res.detectedSlim = false;
      var n = normalize(p.img, wantSlim, { fill: opts.fill });
      res.img = n.img; res.report = n.report;
      notes.push("Made a new skin from your picture: face on the head, picture on the chest, colours from the picture.");
      return res;
    }
    var sk = a;
    var scaleW = 64, scaleH = kind === "legacy" ? 32 : 64;
    if (a.w !== scaleW || a.h !== scaleH) {
      sk = resample(a, scaleW, scaleH, opts.resample);
      notes.push("Scaled the " + a.w + "\u00d7" + a.h + " HD skin down to " + scaleW + "\u00d7" + scaleH + (cls.exact ? "" : " (not an exact multiple of 64, so some detail is guessed)") + ".");
    }
    if (kind === "legacy") { sk = legacyTo64(sk); notes.push("Converted the old 64\u00d732 layout to 64\u00d764 (left arm and leg mirrored from the right, like Minecraft 1.8 does)."); }
    var detected = kind === "legacy" ? false : detectSlim(sk);
    var slim = opts.model === "slim" ? true : opts.model === "classic" ? false : detected;
    if (slim !== detected) {
      sk = remapArms(sk, detected, slim);
      notes.push("Re-drew the arms from " + (detected ? "slim (3 px)" : "classic (4 px)") + " to " + (slim ? "slim (3 px)" : "classic (4 px)") + ".");
    }
    var nm = normalize(sk, slim, { fill: opts.fill, vanillaHat: opts.vanillaHat });
    if (nm.report.hatWiped) notes.push("The hat layer was solid with no see-through pixels, so it was removed (Minecraft does the same; Eaglercraft would draw a box round the head).");
    if (nm.report.holes) notes.push("Filled " + nm.report.holes + " see-through pixel" + (nm.report.holes === 1 ? "" : "s") + " in the base layer.");
    if (nm.report.semi) notes.push("Made " + nm.report.semi + " half-transparent base pixel" + (nm.report.semi === 1 ? "" : "s") + " solid.");
    var out = nm.img;
    if (opts.overlay === false) { out = stripOverlay(out, slim); notes.push("Removed the outer layer (hat, jacket, sleeves, trousers)."); }
    res.img = out; res.slim = slim; res.detectedSlim = detected; res.report = nm.report;
    return res;
  }

  /* ------------------------------------------------------------ PNG (plain 8-bit RGBA, no metadata) */
  var CRC = (function () { var t = new Int32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
  function crc32(buf, s, e) { var c = -1; for (var i = s; i < e; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
  function adler32(buf) { var a = 1, b = 0; for (var i = 0; i < buf.length; i++) { a = (a + buf[i]) % 65521; b = (b + a) % 65521; } return ((b << 16) | a) >>> 0; }
  function u32(arr, o, v) { arr[o] = v >>> 24; arr[o + 1] = (v >>> 16) & 255; arr[o + 2] = (v >>> 8) & 255; arr[o + 3] = v & 255; }
  function rawScanlines(a) {
    var raw = new Uint8Array(a.h * (1 + a.w * 4));
    for (var y = 0; y < a.h; y++) { raw[y * (1 + a.w * 4)] = 0; raw.set(a.d.subarray(y * a.w * 4, (y + 1) * a.w * 4), y * (1 + a.w * 4) + 1); }
    return raw;
  }
  function zlibStored(raw) {
    var blocks = Math.ceil(raw.length / 65535) || 1, out = new Uint8Array(2 + raw.length + blocks * 5 + 4), o = 0;
    out[o++] = 0x78; out[o++] = 0x01;
    for (var b = 0; b < blocks; b++) {
      var s = b * 65535, len = Math.min(65535, raw.length - s);
      out[o++] = b === blocks - 1 ? 1 : 0; out[o++] = len & 255; out[o++] = len >>> 8; out[o++] = ~len & 255; out[o++] = (~len >>> 8) & 255;
      out.set(raw.subarray(s, s + len), o); o += len;
    }
    u32(out, o, adler32(raw));
    return out;
  }
  function pngFromZlib(a, z) {
    var sig = [137, 80, 78, 71, 13, 10, 26, 10];
    var chunks = [["IHDR", (function () { var h = new Uint8Array(13); u32(h, 0, a.w); u32(h, 4, a.h); h[8] = 8; h[9] = 6; return h; })()], ["IDAT", z], ["IEND", new Uint8Array(0)]];
    var len = 8; chunks.forEach(function (c) { len += 12 + c[1].length; });
    var out = new Uint8Array(len), o = 8; out.set(sig, 0);
    chunks.forEach(function (c) {
      u32(out, o, c[1].length); for (var i = 0; i < 4; i++) out[o + 4 + i] = c[0].charCodeAt(i);
      out.set(c[1], o + 8); u32(out, o + 8 + c[1].length, crc32(out, o + 4, o + 8 + c[1].length)); o += 12 + c[1].length;
    });
    return out;
  }
  /* synchronous, uncompressed deflate (about 16 KB for 64x64) */
  function encodePNGSync(a) { return pngFromZlib(a, zlibStored(rawScanlines(a))); }
  /* compressed when the browser has CompressionStream("deflate") (zlib format), else stored */
  function encodePNG(a) {
    var raw = rawScanlines(a);
    if (typeof CompressionStream === "undefined" || typeof Response === "undefined") return Promise.resolve(pngFromZlib(a, zlibStored(raw)));
    try {
      var cs = new CompressionStream("deflate"), w = cs.writable.getWriter();
      w.write(raw); w.close();
      return new Response(cs.readable).arrayBuffer().then(function (buf) { return pngFromZlib(a, new Uint8Array(buf)); },
        function () { return pngFromZlib(a, zlibStored(raw)); });
    } catch (e) { return Promise.resolve(pngFromZlib(a, zlibStored(raw))); }
  }

  var api = {
    img: img, clone: clone, get: get, set: set, boxFaces: boxFaces, parts: parts, layerMask: layerMask,
    legacyTo64: legacyTo64, resample: resample, cropTo: cropTo, classify: classify, detectSlim: detectSlim,
    remapArms: remapArms, normalize: normalize, stripOverlay: stripOverlay, palette: palette,
    pictureDefaults: pictureDefaults, pictureToSkin: pictureToSkin, convert: convert,
    encodePNG: encodePNG, encodePNGSync: encodePNGSync, crc32: crc32
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SkinConvert = api;
})(typeof window !== "undefined" ? window : this);
