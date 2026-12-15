/* Minimal WebGL player-model preview for 64x64 skins (no libraries).
   SkinPreview3D(canvas) -> { setSkin(img, slim), set(opts), destroy() }
   img is { w: 64, h: 64, d: Uint8ClampedArray RGBA }. Drag (mouse/touch) or arrow keys to turn.
   Falls back to a flat front/back drawing on a 2D context when WebGL is unavailable. */
(function (root) {
  "use strict";

  function boxFaces(u, v, w, h, d) {
    return {
      top: [u + d, v, w, d], bottom: [u + d + w, v, w, d],
      right: [u, v + d, d, h], front: [u + d, v + d, w, h],
      left: [u + d + w, v + d, d, h], back: [u + d + w + d, v + d, w, h]
    };
  }
  /* parts in model space: pixels, y up, feet at 0, facing +z (towards the viewer at yaw 0).
     The character's right side is at -x. */
  function layout(slim) {
    var aw = slim ? 3 : 4;
    return [
      { n: "head", uv: [0, 0], ov: [32, 0], s: [8, 8, 8], at: [-4, 24, -4], pivot: [0, 24, 0], inf: 0.5 },
      { n: "body", uv: [16, 16], ov: [16, 32], s: [8, 12, 4], at: [-4, 12, -2], pivot: [0, 24, 0], inf: 0.25 },
      { n: "rarm", uv: [40, 16], ov: [40, 32], s: [aw, 12, 4], at: [-4 - aw, 12, -2], pivot: [-4 - aw / 2, 22, 0], inf: 0.25, swing: 1 },
      { n: "larm", uv: [32, 48], ov: [48, 48], s: [aw, 12, 4], at: [4, 12, -2], pivot: [4 + aw / 2, 22, 0], inf: 0.25, swing: -1 },
      { n: "rleg", uv: [0, 16], ov: [0, 32], s: [4, 12, 4], at: [-4, 0, -2], pivot: [-2, 12, 0], inf: 0.25, swing: -1 },
      { n: "lleg", uv: [16, 48], ov: [0, 48], s: [4, 12, 4], at: [0, 0, -2], pivot: [2, 12, 0], inf: 0.25, swing: 1 }
    ];
  }
  /* face corners TL, TR, BR, BL as seen from outside; shade = fake light */
  function faceQuads(x0, y0, z0, x1, y1, z1) {
    return {
      front: { p: [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]], l: 0.92 },
      back: { p: [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]], l: 0.7 },
      right: { p: [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]], l: 0.8 },
      left: { p: [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]], l: 0.8 },
      top: { p: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], l: 1.0 },
      bottom: { p: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], l: 0.55 }
    };
  }
  function rotX(p, piv, a) {
    if (!a) return p;
    var y = p[1] - piv[1], z = p[2] - piv[2], c = Math.cos(a), s = Math.sin(a);
    return [p[0], piv[1] + y * c - z * s, piv[2] + y * s + z * c];
  }
  function buildMesh(slim, overlay, t, walk) {
    var out = [], L = layout(slim);
    L.forEach(function (part) {
      var ang = walk && part.swing ? Math.sin(t * 4) * 0.6 * part.swing : 0;
      if (walk && part.n === "head") ang = Math.sin(t * 2) * 0.08;
      [false, true].forEach(function (isOver) {
        if (isOver && !overlay) return;
        var inf = isOver ? part.inf : 0, s = part.s, a = part.at;
        var q = faceQuads(a[0] - inf, a[1] - inf, a[2] - inf, a[0] + s[0] + inf, a[1] + s[1] + inf, a[2] + s[2] + inf);
        var uv = isOver ? part.ov : part.uv, F = boxFaces(uv[0], uv[1], s[0], s[1], s[2]);
        Object.keys(q).forEach(function (fn) {
          var r = F[fn], P = q[fn].p.map(function (p) { return rotX(p, part.pivot, ang); });
          var u0 = r[0] / 64, v0 = r[1] / 64, u1 = (r[0] + r[2]) / 64, v1 = (r[1] + r[3]) / 64;
          var T = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
          [0, 1, 2, 0, 2, 3].forEach(function (k) { out.push(P[k][0], P[k][1], P[k][2], T[k][0], T[k][1], q[fn].l); });
        });
      });
    });
    return new Float32Array(out);
  }

  /* --- tiny matrix helpers (column-major) --- */
  function mul(a, b) {
    var o = new Float32Array(16);
    for (var i = 0; i < 4; i++) for (var j = 0; j < 4; j++) {
      var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k];
      o[i * 4 + j] = s;
    }
    return o;
  }
  function persp(fov, asp, n, f) {
    var t = 1 / Math.tan(fov / 2), o = new Float32Array(16);
    o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f);
    return o;
  }
  function trans(x, y, z) { var o = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]); return o; }
  function rY(a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); }
  function rXm(a) { var c = Math.cos(a), s = Math.sin(a); return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); }

  var VS = "attribute vec3 p;attribute vec2 uv;attribute float l;uniform mat4 m;varying vec2 v;varying float vl;" +
    "void main(){v=uv;vl=l;gl_Position=m*vec4(p,1.0);}";
  var FS = "precision mediump float;uniform sampler2D t;varying vec2 v;varying float vl;" +
    "void main(){vec4 c=texture2D(t,v);if(c.a<0.1)discard;gl_FragColor=vec4(c.rgb*vl,1.0);}";

  function SkinPreview3D(canvas, opts) {
    opts = opts || {};
    var st = { yaw: -0.5, pitch: 0.12, spin: opts.spin !== false, walk: !!opts.walk, overlay: opts.overlay !== false, slim: false, skin: null, t: 0, raf: 0, dirty: true };
    var gl = null;
    try { gl = canvas.getContext("webgl", { antialias: true, alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false }) || canvas.getContext("experimental-webgl"); } catch (e) { gl = null; }
    var api = { webgl: !!gl, state: st };
    var prog, buf, tex, loc = {};
    if (gl) {
      var sh = function (type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
      prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl = null; api.webgl = false; }
    }
    if (gl) {
      gl.useProgram(prog);
      ["p", "uv", "l"].forEach(function (n) { loc[n] = gl.getAttribLocation(prog, n); });
      loc.m = gl.getUniformLocation(prog, "m");
      buf = gl.createBuffer();
      tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.enable(gl.DEPTH_TEST);
    }

    function size() {
      var dpr = Math.min(2, root.devicePixelRatio || 1), w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    }
    function drawGL() {
      size();
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!st.skin) return;
      var mesh = buildMesh(st.slim, st.overlay, st.t, st.walk);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc.p); gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(loc.uv); gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 24, 12);
      gl.enableVertexAttribArray(loc.l); gl.vertexAttribPointer(loc.l, 1, gl.FLOAT, false, 24, 20);
      var asp = canvas.width / canvas.height;
      var m = mul(persp(0.62, asp, 1, 200), mul(trans(0, 0, -62), mul(rXm(st.pitch), mul(rY(st.yaw), trans(0, -16, 0)))));
      gl.uniformMatrix4fv(loc.m, false, m);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 6);
    }
    /* 2D fallback: front and back views side by side */
    function draw2D() {
      size();
      var c = canvas.getContext("2d"); if (!c) return;
      c.clearRect(0, 0, canvas.width, canvas.height);
      if (!st.skin) return;
      var tc = document.createElement("canvas"); tc.width = 64; tc.height = 64;
      tc.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(st.skin.d), 64, 64), 0, 0);
      var sc = Math.floor(Math.min(canvas.width / 40, canvas.height / 34)), aw = st.slim ? 3 : 4;
      c.imageSmoothingEnabled = false;
      function blit(r, x, y, flip) { c.save(); if (flip) { c.translate(x + r[2] * sc, y); c.scale(-1, 1); x = 0; y = 0; } c.drawImage(tc, r[0], r[1], r[2], r[3], x, y, r[2] * sc, r[3] * sc); c.restore(); }
      [["front", 0], ["back", 1]].forEach(function (v) {
        var ox = (v[1] ? 22 : 3) * sc, oy = sc, back = v[1] === 1, L = layout(st.slim);
        L.forEach(function (p) {
          [p.uv].concat(st.overlay ? [p.ov] : []).forEach(function (uv) {
            var F = boxFaces(uv[0], uv[1], p.s[0], p.s[1], p.s[2]), r = back ? F.back : F.front;
            var x = back ? (-(p.at[0] + p.s[0])) : p.at[0];
            blit(r, ox + (x + 4 + aw) * sc, oy + (32 - p.at[1] - p.s[1]) * sc, false);
          });
        });
      });
    }
    function frame(ts) {
      st.raf = 0;
      var now = ts / 1000, dt = st.last ? Math.min(0.1, now - st.last) : 0; st.last = now;
      if (st.spin && !st.dragging) st.yaw += dt * 0.7;
      if (st.walk) st.t += dt;
      if (gl) drawGL(); else draw2D();
      if (st.spin || st.walk || st.dragging) st.raf = root.requestAnimationFrame(frame);
    }
    function kick() { if (!st.raf) st.raf = root.requestAnimationFrame(frame); }

    /* pointer + keyboard */
    var lastX = 0, lastY = 0;
    canvas.addEventListener("pointerdown", function (e) { st.dragging = true; lastX = e.clientX; lastY = e.clientY; try { canvas.setPointerCapture(e.pointerId); } catch (x) {} kick(); });
    canvas.addEventListener("pointermove", function (e) {
      if (!st.dragging) return;
      st.yaw += (e.clientX - lastX) * 0.012; st.pitch = Math.max(-1.2, Math.min(1.2, st.pitch + (e.clientY - lastY) * 0.01));
      lastX = e.clientX; lastY = e.clientY; kick();
    });
    function up() { st.dragging = false; kick(); }
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("keydown", function (e) {
      var k = e.key;
      if (k === "ArrowLeft") st.yaw -= 0.3; else if (k === "ArrowRight") st.yaw += 0.3;
      else if (k === "ArrowUp") st.pitch = Math.max(-1.2, st.pitch - 0.2); else if (k === "ArrowDown") st.pitch = Math.min(1.2, st.pitch + 0.2);
      else return;
      e.preventDefault(); kick();
    });
    if (root.ResizeObserver) new root.ResizeObserver(kick).observe(canvas);

    api.setSkin = function (img, slim) {
      st.skin = img; st.slim = !!slim;
      if (gl && img) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(img.d.buffer, img.d.byteOffset, img.d.length));
      }
      kick();
    };
    api.set = function (o) { Object.keys(o).forEach(function (k) { st[k] = o[k]; }); kick(); };
    api.view = function (yaw, pitch) { st.yaw = yaw; if (pitch != null) st.pitch = pitch; kick(); };
    api.redraw = function () { if (gl) drawGL(); else draw2D(); };
    kick();
    return api;
  }
  root.SkinPreview3D = SkinPreview3D;
})(window);
