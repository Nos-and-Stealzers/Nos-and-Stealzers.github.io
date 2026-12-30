/* Supabase adapter. */
(function () {
  "use strict";

  var SITE = window.SITE || {};
  if ((SITE.backend || "auto") !== "supabase") return;

  var conf = SITE.supabase || {};
  var URL_BASE = String(conf.url || "").replace(/\/+$/, "");
  var ANON = String(conf.anonKey || "");

  /* ICE servers for calls. */
  var _iceCache = null;
  var _iceCacheAt = 0;

  function iceStatic() {
    var list = [
      { urls: [
        "stun:stun.l.google.com:19302",
        "stun:stun1.l.google.com:19302",
        "stun:stun2.l.google.com:19302",
        "stun:stun3.l.google.com:19302",
        "stun:stun4.l.google.com:19302",
        "stun:stun.cloudflare.com:3478"
      ] }
    ];
    var turn = SITE.turn || {};
    if (turn.enabled !== false && Array.isArray(turn.servers)) {
      turn.servers.forEach(function (s) { if (s && s.urls) list.push(s); });
    }
    return list;
  }

  function iceFetch() {
    // Reuse a fresh result (credentials are long-lived; 5 min cache is plenty).
    if (_iceCache && (Date.now() - _iceCacheAt) < 5 * 60 * 1000) {
      return Promise.resolve(_iceCache);
    }
    if (typeof window.fetch !== "function") return Promise.resolve(iceStatic());
    var base = String((SITE.apiBase || "")).replace(/\/+$/, "");
    /* On static hosting (GitHub Pages) there is no /api/turn function, so the
       fetch just 404s and delays every call start by a round-trip. Skip it
       entirely when no apiBase is configured and use the static ICE list. */
    if (!base) {
      _iceCache = iceStatic(); _iceCacheAt = Date.now();
      return Promise.resolve(_iceCache);
    }
    /* The relay only mints credentials for signed-in hub accounts. The token
       goes in a text/plain body so the request stays CORS-simple. */
    var tok = (session && session.access_token) || "";
    return window.fetch(base + "/api/turn", {
      method: "POST", credentials: "omit",
      headers: { "Content-Type": "text/plain" }, body: tok
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (d && Array.isArray(d.iceServers) && d.iceServers.length) {
          // If the endpoint has real TURN, use it; otherwise merge with any
          // static TURN configured in config.js so we still get a relay.
          var list = d.turn ? d.iceServers : iceStatic();
          _iceCache = list; _iceCacheAt = Date.now();
          return list;
        }
        return iceStatic();
      })
      .catch(function () { return iceStatic(); });
  }

  /* Synchronous fallback kept for any legacy caller. */
  function iceList() { return iceStatic(); }

  /* No fetch means no backend, full stop. Bailing here keeps callers on their
     normal error path instead of a ReferenceError that would leave
     Session.ready pending forever and hang every gated page. */
  if (typeof window.fetch !== "function") {
    window.API = Object.assign({}, window.API, {
      available: function () { return Promise.resolve(false); },
      configError: "This browser can't reach the hub's server."
    });
    return;
  }

  if (!URL_BASE || !ANON) {
    /* Misconfigured is not the same as absent: say so rather than silently
       falling back to a backend that isn't there. */
    window.API = Object.assign({}, window.API, {
      available: function () { return Promise.resolve(false); },
      configError: "Supabase URL or anon key missing from js/config.js"
    });
    return;
  }

  var TOKEN_KEY = "ach:sb-session";
  var SAVE_CACHE = "ach-cloud-saves";


  /* ------------------------------------------------------------- session */

  var session = null;
  try { session = JSON.parse(window.localStorage.getItem(TOKEN_KEY) || "null"); } catch (e) {}

  function keepSession(next) {
    session = next;
    selfProfile = null;
    try {
      if (next) window.localStorage.setItem(TOKEN_KEY, JSON.stringify(next));
      else {
        window.localStorage.removeItem(TOKEN_KEY);
        if (window.caches) window.caches.delete(SAVE_CACHE).catch(function () {});
      }
    } catch (e) { /* private mode */ }
  }

  function fail(message, status) {
    var err = new Error(message);
    /* 0 means "never reached the server"; keep it so callers can tell a dead
       connection from a rejected password. */
    err.status = status === 0 ? 0 : (status || 400);
    return err;
  }

  function readError(body, status) {
    /* A raise in our own SQL (code P0001) is already written for people. A
       gateway or server fault is not, so say what to do instead. */
    var own = body && typeof body === "object" && body.code === "P0001";
    if (!own && status === 429) return "Too many requests. Wait a few seconds and try again.";
    if (!own && status >= 500) return "Something went wrong on our side. Try again in a moment.";
    if (!body) return "Request failed (" + status + ")";
    /* PostgREST puts RAISE EXCEPTION text in `message`; GoTrue uses several
       shapes depending on the endpoint. */
    return body.message || body.error_description || body.msg || body.error ||
           body.hint || ("Request failed (" + status + ")");
  }

  var refreshing = null;

  /* ------------------------------------------------------------- captcha */

  var turnstileLoading = null;
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve();
    if (turnstileLoading) return turnstileLoading;
    turnstileLoading = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      var giveUp = window.setTimeout(function () { s.onerror(); }, 15000);
      s.onload = function () {
        window.clearTimeout(giveUp);
        if (window.turnstile && typeof window.turnstile.render === "function") resolve();
        else s.onerror();
      };
      s.onerror = function () {
        window.clearTimeout(giveUp);
        turnstileLoading = null;
        s.remove();
        reject(fail("The human check couldn't load. Check your connection or blocker, then try again.", 0));
      };
      document.head.appendChild(s);
    });
    return turnstileLoading;
  }

  /* One fresh token per request (they can only be used once). Nothing shows
     unless Cloudflare wants the visitor to tick the box. Resolves to the
     request body with the token added. */
  function withCaptcha(body) {
    var key = SITE.turnstileSiteKey;
    if (!key) return Promise.resolve(body);
    return loadTurnstile().then(function () {
      return new Promise(function (resolve, reject) {
        var box = document.createElement("div");
        box.setAttribute("style", "position:fixed;right:16px;bottom:16px;z-index:2147483647");
        document.body.appendChild(box);
        var id = null;
        var done = function (failed, token) {
          window.setTimeout(function () {
            try { if (id !== null) window.turnstile.remove(id); } catch (e) {}
            box.remove();
          }, 0);
          if (failed) return reject(fail("The human check didn't finish. Try again.", 0));
          body.gotrue_meta_security = { captcha_token: token };
          resolve(body);
        };
        id = window.turnstile.render(box, {
          sitekey: key,
          appearance: "interaction-only",
          callback: function (token) { done(false, token); },
          "error-callback": function () { done(true); return true; },
          "timeout-callback": function () { done(true); }
        });
      });
    });
  }

  function refresh() {
    if (!session || !session.refresh_token) return Promise.reject(fail("Signed out.", 401));
    if (refreshing) return refreshing;

    refreshing = fetch(URL_BASE + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { apikey: ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        if (!res.ok || !body || !body.access_token) {
          keepSession(null);
          throw fail("Your session expired — sign in again.", 401);
        }
        keepSession(body);
        return body;
      });
    }).then(function (v) { refreshing = null; return v; },
            function (e) { refreshing = null; throw e; });

    return refreshing;
  }

  function authHeader() {
    return session && session.access_token ? "Bearer " + session.access_token : "Bearer " + ANON;
  }

  /* One fetch wrapper for both APIs, with a single transparent token retry. */
  function call(path, opts, retried) {
    opts = opts || {};
    var headers = Object.assign({
      apikey: ANON,
      Authorization: authHeader(),
      "Content-Type": "application/json"
    }, opts.headers || {});

    /* A request that never answers (a network that silently drops the host)
       used to leave every page waiting forever. Give small requests a
       deadline; big save uploads keep waiting as long as they need to. */
    var payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    var limit = opts.timeout || (payload && payload.length > 1000000 ? 0 : 45000);
    var ctl = limit && typeof AbortController === "function" ? new AbortController() : null;
    var timer = ctl ? window.setTimeout(function () { ctl.abort(); }, limit) : 0;

    return fetch(URL_BASE + path, {
      method: opts.method || "GET",
      headers: headers,
      body: payload,
      signal: ctl ? ctl.signal : undefined
    }).then(function (res) {
      window.clearTimeout(timer);
      return res;
    }, function (err) {
      window.clearTimeout(timer);
      throw err;
    }).catch(function (err) {
      /* fetch only rejects when nothing came back at all. */
      throw fail(navigator.onLine === false
        ? "You're offline. Check your connection and try again."
        : "Can't reach the server right now. Check your connection and try again.", 0);
    }).then(function (res) {
      if (res.status === 204) return null;
      return res.text().then(function (text) {
        var body = null;
        if (text) { try { body = JSON.parse(text); } catch (e) { body = text; } }

        if (res.status === 401 && session && !retried) {
          return refresh().then(function () { return call(path, opts, true); });
        }
        if (!res.ok) throw fail(readError(body, res.status), res.status);
        return body;
      });
    });
  }

  function rest(path, opts) { return call("/rest/v1" + path, opts); }
  function rpc(fn, args) {
    return call("/rest/v1/rpc/" + fn, { method: "POST", body: args || {} });
  }

  /* PostgREST returns arrays; most of our reads want one row. */
  function one(rows) { return Array.isArray(rows) ? rows[0] || null : rows; }

  /* admin_users used to stop at the newest 200 rows. When a query comes
     back full, split it into narrower substring searches until every slice
     fits, and merge by id. The upgraded RPC (admin-accounts.sql) has no cap,
     so this only does extra work on a database that hasn't been upgraded. */
  var ADMIN_USERS_CAP = 200;
  var ADMIN_USERS_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789@._";
  function allAdminUsers(q) {
    var seen = {};
    var out = [];
    var calls = 0;
    function add(rows) {
      (rows || []).forEach(function (r) {
        if (r && r.id && !seen[r.id]) { seen[r.id] = true; out.push(r); }
      });
    }
    function search(term) {
      calls++;
      return rpc("admin_users", { q: term }).then(function (rows) {
        add(rows);
        if (!rows || rows.length < ADMIN_USERS_CAP || calls > 1500) return null;
        var base = term || "";
        if (base.length >= 6) return null;
        return Promise.all(ADMIN_USERS_CHARS.split("").map(function (ch) {
          return search(base + ch);
        }));
      });
    }
    return search(q).then(function () {
      out.sort(function (a, b) { return Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0); });
      return out;
    });
  }

  function replaceError(err) {
    if (err && err.status === 404) {
      throw fail("Replacing an account isn't switched on yet: the site's database needs its update first.", 404);
    }
    throw err;
  }

  function anonFetch(path, opts) {
    return fetch(URL_BASE + path, {
      method: opts.method || "POST",
      headers: Object.assign({
        apikey: ANON,
        Authorization: "Bearer " + (opts.token || ANON),
        "Content-Type": "application/json"
      }, opts.headers || {}),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    }).then(function (res) {
      return res.text().then(function (text) {
        var body = null;
        if (text) { try { body = JSON.parse(text); } catch (e) { body = text; } }
        if (!res.ok) throw fail(readError(body, res.status), res.status);
        return body;
      });
    });
  }

  function createViaSignup(uname, password, email, displayName, role) {
    if (!/^[A-Za-z][A-Za-z0-9_]{2,19}$/.test(uname)) {
      return Promise.reject(fail("Username must be 3-20 characters: letters, numbers or _, starting with a letter.", 400));
    }
    if (!password || password.length < 8) {
      return Promise.reject(fail("Password must be at least 8 characters.", 400));
    }
    var placeholder = !email;
    var address = email || (uname.toLowerCase() + "@accounts.arcadecampus.invalid");
    return rest("/profiles?select=id&username=eq." + encodeURIComponent(uname)).then(function (rows) {
      if (rows && rows.length) throw fail("That username is already taken.", 409);
      return withCaptcha({
        email: address,
        password: password,
        data: { username: uname, display_name: displayName || uname, created_by_staff: true }
      }).then(function (payload) { return anonFetch("/auth/v1/signup", { body: payload }); });
    }).catch(function (err) {
      if (err && /profiles_username_key/i.test(err.message || "")) throw fail("That username is already taken.", 409);
      throw err;
    }).then(function (body) {
      var user = body && (body.user || (body.id ? body : null));
      if (!body || !body.access_token || !user || !user.id) {
        if (body && Array.isArray(body.identities) && body.identities.length === 0) {
          throw fail("An account already uses that email.", 409);
        }
        throw fail("Sign-up didn't hand back the new account. Is email confirmation turned on?", 502);
      }
      var id = user.id;
      return anonFetch("/rest/v1/profiles?id=eq." + id, {
        method: "PATCH",
        token: body.access_token,
        body: { email_verified: true }
      }).catch(function () {}).then(function () {
        anonFetch("/auth/v1/logout", { token: body.access_token }).catch(function () {});
        if (role === "user") return null;
        return rpc("admin_set_user", { target: id, next_role: role, next_state: null }).catch(function (err) {
          throw fail("@" + uname + " was created as a regular user, but setting the rank failed: " +
            ((err && err.message) || "unknown error"), 500);
        });
      }).then(function () {
        return rpc("admin_add_note", { target: id, note_body: "Account created from the admin console" +
          (role !== "user" ? " as " + role : "") + "." }).catch(function () {});
      }).then(function () {
        return { user: { id: id, username: uname, role: role, email: placeholder ? null : address } };
      });
    });
  }

  /* --------------------------------------------------------------- shapes */

  var ONLINE_MS = 150000;

  function shapeUser(row, extra) {
    if (!row) return null;
    var seen = row.last_seen ? Date.parse(row.last_seen) : 0;
    return Object.assign({
      id: row.id,
      username: row.username,
      displayName: row.display_name || row.username,
      bio: row.bio || "",
      role: row.role,
      state: row.state,
      online: !!seen && Date.now() - seen < ONLINE_MS,
      lastSeen: seen,
      isPlus: !!row.is_plus,
      avatarUrl: row.avatar_url || "",
      banned: !!row.banned,
      banReason: row.ban_reason || "",
      createdAt: row.created_at ? Date.parse(row.created_at) : 0
    }, extra || {});
  }

  function shapeSelf(row) {
    return Object.assign(shapeUser(row), {
      acceptsDms: !!row.accepts_dms,
      showActivity: !!row.show_activity,
      emailVerified: !!row.email_verified,
      termsVersion: row.terms_version || "",
      email: row.email || "",
      friendCode: row.friend_code || ""
    });
  }

  function ms(value) { return value ? Date.parse(value) : 0; }

  /* PostgREST returns an embedded count as [{ count: n }]. */
  function embeddedCount(value) {
    if (Array.isArray(value)) return (value[0] && value[0].count) || 0;
    return Number(value) || 0;
  }

  function shapeTicket(t, from) {
    return {
      id: t.id,
      subject: t.subject,
      category: t.category,
      priority: t.priority,
      state: t.state,
      at: ms(t.created_at),
      updatedAt: ms(t.updated_at),
      from: from || "(deleted account)",
      userId: t.user_id,
      replies: embeddedCount(t.support_messages)
    };
  }

  /* Base profile columns that always exist. avatar_url is added at runtime only
     if the column is present (see AVATAR_READY probe), so the site never breaks
     if the avatar migration (part of supabase/SETUP-ALL-IN-ONE.sql) hasn't been run yet. */
  var PROFILE_COLS_BASE = "id,username,display_name,bio,role,state,accepts_dms,show_activity," +
                     "friend_code,created_at,last_seen,is_plus,banned,ban_reason,email_verified,terms_version";
  var AVATAR_READY = null;   // null=unknown, true/false once probed
  function profileCols() {
    return AVATAR_READY ? PROFILE_COLS_BASE + ",avatar_url" : PROFILE_COLS_BASE;
  }
  /* One cheap probe: does profiles.avatar_url exist? Cached for the session. */
  function avatarReady() {
    if (AVATAR_READY !== null) return Promise.resolve(AVATAR_READY);
    return rest("/profiles?select=avatar_url&limit=1")
      .then(function () { AVATAR_READY = true; return true; })
      .catch(function () { AVATAR_READY = false; return false; });
  }
  var PROFILE_COLS = PROFILE_COLS_BASE;   // legacy alias; call sites migrated to profileCols()

  /* The signed-in account's own profile row. */
  var selfProfile = null;
  var healingAvatar = false;

  /* Write to the account's GoTrue user_metadata (no DB schema needed). Used as
     the avatar fallback when the profiles.avatar_url migration hasn't run. */
  function setAuthMeta(data) {
    if (!session) return Promise.reject(fail("Signed out.", 401));
    return window.fetch(URL_BASE + "/auth/v1/user", {
      method: "PUT",
      headers: {
        apikey: ANON, Authorization: authHeader(), "Content-Type": "application/json"
      },
      body: JSON.stringify({ data: data })
    }).then(function (r) {
      if (!r.ok) throw fail("Couldn't save that.", r.status);
      return r.json();
    }).then(function (u) {
      /* Keep the local session's metadata fresh so a reload reflects it. */
      var meta = (u && (u.user_metadata || (u.user && u.user.user_metadata))) || {};
      if (session && session.user) session.user.user_metadata =
        Object.assign({}, session.user.user_metadata, meta);
      keepSession(session);
      return u;
    });
  }

  function uploadAvatarMeta(dataUrl) {
    if (!dataUrl) return Promise.reject(fail("No image to upload.", 400));
    /* Metadata has a size ceiling; the capture pipeline already downscales, but
       guard so a huge paste can't wedge the account. ~100KB of base64 is fine. */
    if (dataUrl.length > 160000) {
      return Promise.reject(fail("That image is too large — try a smaller one.", 413));
    }
    /* This fallback fires whenever the storage bucket upload path fails (most commonly: the "avatars" storage… */
    return avatarReady().then(function (ready) {
      if (ready) {
        return API.updateProfile({ avatarUrl: dataUrl }).then(function (res) {
          /* The public copy is now authoritative; drop the private one so the
             two can never disagree again. */
          setAuthMeta({ avatar_url: null }).catch(function () {});
          return { user: res.user, url: dataUrl, shared: true };
        }).catch(function () {
          return uploadAvatarMetaOnly(dataUrl);
        });
      }
      return uploadAvatarMetaOnly(dataUrl);
    });
  }

  /* Last-resort fallback: self-only, via GoTrue user_metadata. No DB write at
     all, so it works even against a database that has never run any avatar
     migration — but friends/threads/calls never see this copy. */
  function uploadAvatarMetaOnly(dataUrl) {
    return setAuthMeta({ avatar_url: dataUrl }).then(function () {
      if (selfProfile) selfProfile.avatar_url = dataUrl;
      return me(true).then(function (row) {
        if (row) row.avatar_url = dataUrl;   // reflect immediately
        /* Only this account can read auth metadata: other people won't see
           this picture. Callers surface that instead of claiming success. */
        return { user: shapeSelf(row || selfProfile), url: dataUrl, shared: false };
      });
    });
  }

  function me(force) {
    if (!session) return Promise.resolve(null);
    if (selfProfile && !force) return Promise.resolve(selfProfile);
    /* Probe avatar support once, then select with the right column set so an
       un-migrated database (no avatar_url column) never 400s the whole load. */
    return avatarReady().then(function () {
      return rest("/profiles?select=" + profileCols() + "&id=eq." + session.user.id);
    })
      .then(one)
      .then(function (row) {
        if (row && session && session.user) {
          row.email = session.user.email || "";
          /* Avatar fallback: if the column is absent (migration not run) but the
             account has one in its metadata, surface it so the user's own pfp
             shows everywhere they're signed in. */
          if (!row.avatar_url) {
            var meta = session.user.user_metadata || {};
            if (meta.avatar_url) {
              row.avatar_url = meta.avatar_url;
              /* Self-heal: a picture saved by the old private-only fallback
                 is copied onto the public profile so friends see it too. */
              if (AVATAR_READY && !healingAvatar) {
                healingAvatar = true;
                rest("/profiles?id=eq." + session.user.id, {
                  method: "PATCH", body: { avatar_url: meta.avatar_url },
                  headers: { Prefer: "return=representation" }
                }).then(function (rows) {
                  if (one(rows)) setAuthMeta({ avatar_url: null }).catch(function () {});
                }).catch(function () {});
              }
            }
          }
        }
        selfProfile = row;
        return row;
      });
  }

  /* Cached so relation lookups don't refetch the whole graph per row. */
  var edgesCache = null;

  function edges(force) {
    if (edgesCache && !force) return Promise.resolve(edgesCache);
    if (!session) return Promise.resolve([]);
    var id = session.user.id;
    return rest("/friendships?select=*&or=(requester.eq." + id + ",addressee.eq." + id + ")")
      .then(function (rows) { edgesCache = rows || []; return edgesCache; });
  }

  function edgeOf(rows, otherId) {
    if (!session) return null;
    var mine = session.user.id;
    return (rows || []).filter(function (r) {
      return (r.requester === mine && r.addressee === otherId) ||
             (r.requester === otherId && r.addressee === mine);
    })[0] || null;
  }

  function relationOf(rows, otherId) {
    if (!session) return "none";
    if (otherId === session.user.id) return "self";
    var me = session.user.id;
    var row = edgeOf(rows, otherId);
    if (!row) return "none";
    if (row.state === "accepted") return "friends";
    if (row.state === "blocked") return row.blocked_by === me ? "blocked" : "blocked-by";
    return row.requester === me ? "pending-out" : "pending-in";
  }

  /* Every people-shaped response carries the edge id as well as the relation. */
  function withRelation(rows, row) {
    var edge = edgeOf(rows, row.id);
    return shapeUser(row, {
      relation: relationOf(rows, row.id),
      edgeId: edge ? edge.id : null
    });
  }

  function listAvatarObjects(userId) {
    return call("/storage/v1/object/list/avatars", {
      method: "POST",
      body: { prefix: String(userId), limit: 100, offset: 0, sortBy: { column: "name", order: "asc" } }
    }).then(function (rows) {
      return (Array.isArray(rows) ? rows : []).filter(function (row) { return row && row.name; })
        .map(function (row) { return String(userId) + "/" + row.name; });
    });
  }

  function deleteAvatarObjects(paths) {
    if (!paths || !paths.length) return Promise.resolve();
    return call("/storage/v1/object/avatars", { method: "DELETE", body: { prefixes: paths } });
  }

  /* ------------------------------------------------------------------ API */

  var API = {
    backend: "supabase",
    health: { ok: true, supabase: true },

    available: function () {
      return rest("/game_stats?select=game_id&limit=1", { timeout: 12000 })
        .then(function () { return true; })
        .catch(function (err) {
          /* A 404 here means the schema was never applied — worth saying so
             plainly, because everything else will fail confusingly. */
          if (err.status === 404) {
            API.configError = "Supabase reachable, but the schema isn't applied. " +
              "Run supabase/SETUP-ALL-IN-ONE.sql in the SQL editor.";
          }
          return false;
        });
    },

    /* --- auth --- */

    /* Always re-read: this is the call every page boots on, and a stale copy
       is how a role change or a suspension went unnoticed until the tab was
       closed. */
    me: function () {
      if (!session) return Promise.resolve({ user: null });
      return me(true).then(function (row) {
        if (!row) { keepSession(null); return { user: null }; }
        rpc("touch_last_seen").catch(function () {});
        return { user: shapeSelf(row) };
      }).catch(function () { return { user: null }; });
    },

    signup: function (username, password, displayName, email) {
      return withCaptcha({
        email: String(email).trim().toLowerCase(),
        password: password,
        data: { username: username, display_name: displayName || username }
      }).then(function (payload) {
        return call("/auth/v1/signup", { method: "POST", body: payload });
      }).then(function (body) {
        if (!body || !body.access_token) {
          /* Supabase Auth deliberately never says "that email is already registered" outright (it would let anyone probe… */
          var alreadyRegistered = body && Array.isArray(body.identities) && body.identities.length === 0;
          if (alreadyRegistered) {
            throw fail("An account already uses that email. Try signing in instead, " +
              "or use \u201cForgot your password\u201d if you don't remember it.", 409);
          }
          /* Confirm Email is ON: the account was genuinely just created and
             needs the link in their inbox clicked before a session is handed
             out. That's success, not an error — just a different next step. */
          return { user: null, needsConfirmation: true };
        }
        keepSession(body);
        edgesCache = null;
        return me().then(function (row) {
          return { user: shapeSelf(row), firstAccount: row && row.role === "admin" };
        });
      }).catch(function (err) {
        /* The trigger that creates the profiles row surfaces Postgres' raw constraint-violation text ("duplicate key… */
        if (err && /profiles_username_key/i.test(err.message || "")) {
          throw fail("That username is already taken.", 409);
        }
        throw err;
      });
    },

    /* Signup found the email taken. These remove that old account, but only
       with proof it's yours: its password, or a code sent to the email. */
    replaceAccountWithPassword: function (email, password) {
      email = String(email || "").trim().toLowerCase();
      return withCaptcha({ email: email, password: password || "" })
        .then(function (payload) { return anonFetch("/auth/v1/token?grant_type=password", { body: payload }); })
        .catch(function (err) {
          if (err && (err.status === 400 || err.status === 401)) throw fail("That isn't the old account's password.", 401);
          throw err;
        })
        .then(function (body) {
          if (!body || !body.access_token) throw fail("That isn't the old account's password.", 401);
          return anonFetch("/rest/v1/rpc/delete_my_account", { token: body.access_token, body: {} });
        })
        .then(function () { return { ok: true }; }, replaceError);
    },
    requestReplaceCode: function (email) {
      return anonFetch("/rest/v1/rpc/request_account_replace_code", { body: { p_email: String(email || "").trim() } })
        .then(function () { return { ok: true }; }, replaceError);
    },
    replaceAccountWithCode: function (email, code) {
      return anonFetch("/rest/v1/rpc/replace_account_with_code",
        { body: { p_email: String(email || "").trim(), p_code: String(code || "").trim() } })
        .then(function (ok) {
          if (ok === false) throw fail("That code is wrong or has expired. After 5 tries, ask for a new one.", 401);
          return { ok: true };
        }, replaceError);
    },

    login: function (identifier, password) {
      /* Supabase's password grant only takes an email, and the box accepts a
         username too. email_for_login only resolves the address when the
         password is right, so it can't be used to look up someone's email. */
      return rpc("email_for_login", { identifier: String(identifier || "").trim(), pw: password || "" })
        .then(function (email) {
          if (!email) throw fail("Wrong username/email or password.", 401);
          return withCaptcha({ email: email, password: password }).then(function (payload) {
            return call("/auth/v1/token?grant_type=password", { method: "POST", body: payload });
          });
        })
        .then(function (body) {
          if (!body || !body.access_token) throw fail("Wrong username/email or password.", 401);
          keepSession(body);
          edgesCache = null;
          rpc("record_login", { agent: String(navigator.userAgent || "").slice(0, 200) })
            .catch(function () {});
          return me().then(function (row) { return { user: shapeSelf(row) }; });
        })
        .catch(function (err) {
          var msg = (err && err.message) || "";
          if (/^Banned:|Too many sign-in attempts/i.test(msg)) throw fail(msg, 403);
          if (err && (err.status === 400 || err.status === 401 || err.status === 403)) {
            throw fail("Wrong username/email or password.", 401);
          }
          throw err;
        });
    },

    logout: function () {
      var had = session;
      keepSession(null);
      edgesCache = null;
      if (!had) return Promise.resolve({ ok: true });
      return call("/auth/v1/logout", { method: "POST" })
        .catch(function () { return null; })
        .then(function () { return { ok: true }; });
    },

    changePassword: function (current, next) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      /* Re-authenticate first: GoTrue would otherwise let anyone holding the
         tab change the password without knowing the old one. */
      return withCaptcha({ email: session.user.email, password: current }).then(function (payload) {
        return call("/auth/v1/token?grant_type=password", { method: "POST", body: payload });
      }).catch(function () {
        throw fail("Current password is wrong.", 403);
      }).then(function () {
        return call("/auth/v1/user", { method: "PUT", body: { password: next } });
      }).then(function () { return { ok: true }; });
    },

    /* Forgot-password flow. */
    requestPasswordReset: function (email) {
      var redirectTo = encodeURIComponent(window.location.origin + "/reset-password.html");
      return withCaptcha({ email: String(email).trim().toLowerCase() }).then(function (payload) {
        return call("/auth/v1/recover?redirect_to=" + redirectTo, { method: "POST", body: payload });
      }).then(function () { return { ok: true }; })
        .catch(function () { return { ok: true }; });
    },

    /* Called on reset-password.html once the recovery link has handed back
       an access token (see that page's script for how the fragment becomes
       a session). */
    resetPassword: function (accessToken, next) {
      return fetch(URL_BASE + "/auth/v1/user", {
        method: "PUT",
        headers: {
          apikey: ANON,
          Authorization: "Bearer " + accessToken,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ password: next })
      }).then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          if (!res.ok) throw fail(readError(body, res.status), res.status);
          return { ok: true };
        });
      });
    },

    sessions: function () {
      /* Supabase does not expose a per-device session list to the client. */
      return Promise.resolve({
        sessions: session ? [{
          current: true,
          createdAt: Date.now(),
          expiresAt: (session.expires_at || 0) * 1000,
          agent: "This device"
        }] : []
      });
    },

    /* Cross-site sign-in (sso.html, api/sso.js). ssoIssue runs on a domain
       where you're signed in and returns a one-time code for `target`;
       ssoRedeem runs on the target and trades it for its own session. */
    ssoIssue: function (target) {
      if (!session) return Promise.reject(fail("Sign in first.", 401));
      var soon = session.expires_at && session.expires_at * 1000 < Date.now() + 60000;
      return (soon ? refresh() : Promise.resolve()).then(function () {
        return fetch("/api/sso", {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: JSON.stringify({ token: session.access_token, target: target }),
          credentials: "omit",
          cache: "no-store"
        });
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok || !body.code) throw fail(body.error || "Couldn't sign you in there.", res.status);
          return body.code;
        });
      });
    },

    ssoRedeem: function (code) {
      if (!/^[A-Za-z0-9_-]{16,200}$/.test(String(code || ""))) {
        return Promise.reject(fail("That sign-in link isn't valid.", 400));
      }
      return call("/auth/v1/verify", { method: "POST", body: { type: "magiclink", token_hash: code } })
        .then(function (body) {
          if (!body || !body.access_token) throw fail("That sign-in link expired. Try again.", 401);
          keepSession(body);
          edgesCache = null;
          rpc("record_login", { agent: String(navigator.userAgent || "").slice(0, 200) })
            .catch(function () {});
          return me().then(function (row) { return { user: shapeSelf(row) }; });
        })
        .catch(function (err) {
          if (err && (err.status === 400 || err.status === 401 || err.status === 403 || err.status === 422)) {
            throw fail("That sign-in link expired or was already used. Try again.", 401);
          }
          throw err;
        });
    },

    signOutEverywhere: function () {
      return call("/auth/v1/logout?scope=others", { method: "POST" })
        .then(function () { return { ok: true }; });
    },

    /* --- profile --- */

    updateProfile: function (patch) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      var row = {};
      if (patch.displayName !== undefined) row.display_name = String(patch.displayName).slice(0, 32);
      if (patch.bio !== undefined) row.bio = String(patch.bio).slice(0, 300);
      if (patch.acceptsDms !== undefined) row.accepts_dms = !!patch.acceptsDms;
      if (patch.showActivity !== undefined) row.show_activity = !!patch.showActivity;
      if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl || null;

      return rest("/profiles?id=eq." + session.user.id, {
        method: "PATCH", body: row, headers: { Prefer: "return=representation" }
      }).then(function (rows) {
        var row = one(rows);
        /* PostgREST answers 200 with no rows when row-level security quietly
           filters the update out. That is a failure, not a success. */
        if (!row) throw fail("Your profile couldn't be saved. Try signing out and back in.", 403);
        if (session && session.user) row.email = session.user.email || "";
        selfProfile = row;
        return { user: shapeSelf(selfProfile) };
      });
    },

    /* Upload a profile picture. */
    uploadAvatar: function (blob, mime, dataUrl) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return avatarReady().then(function (ready) {
        if (ready && blob) {
          var ext = (mime && mime.indexOf("png") >= 0) ? "png"
                  : (mime && mime.indexOf("webp") >= 0) ? "webp"
                  : (mime && mime.indexOf("gif") >= 0) ? "gif" : "jpg";
          var path = session.user.id + "/profile." + ext;
          return window.fetch(URL_BASE + "/storage/v1/object/avatars/" + path, {
            method: "POST",
            headers: {
              apikey: ANON, Authorization: authHeader(),
              "Content-Type": mime || "image/jpeg", "x-upsert": "true"
            },
            body: blob
          }).then(function (r) {
            if (!r.ok) return uploadAvatarMeta(dataUrl);   // fall back on any storage error
            var publicUrl = URL_BASE + "/storage/v1/object/public/avatars/" + path;
            return API.updateProfile({ avatarUrl: publicUrl }).then(function (res) {
              /* Keep one deterministic object per account. */
              return listAvatarObjects(session.user.id).then(function (paths) {
                return deleteAvatarObjects(paths.filter(function (item) { return item !== path; }));
              }).catch(function () {}).then(function () {
                setAuthMeta({ avatar_url: null }).catch(function () {});
                return { user: res.user, url: publicUrl, shared: true };
              });
            });
          }).catch(function () { return uploadAvatarMeta(dataUrl); });
        }
        return uploadAvatarMeta(dataUrl);
      });
    },

    removeAvatar: function () {
      /* Clear both the column (if present) and the metadata fallback. */
      var jobs = [setAuthMeta({ avatar_url: null })];
      return avatarReady().then(function (ready) {
        if (ready) {
          jobs.push(rest("/profiles?id=eq." + session.user.id, {
            method: "PATCH", body: { avatar_url: null }
          }).catch(function () {}));
          jobs.push(listAvatarObjects(session.user.id).then(deleteAvatarObjects).catch(function () {}));
        }
        return Promise.all(jobs);
      }).then(function () {
        if (selfProfile) selfProfile.avatar_url = "";
        return me(true).then(function (row) { return { user: shapeSelf(row) }; });
      });
    },

    avatarsEnabled: function () { return avatarReady(); },

    deleteAccount: function (confirm) {
      return me().then(function (row) {
        if (!row || confirm !== row.username) {
          throw fail("Type your username exactly to confirm.", 400);
        }
        /* delete_my_account removes the login too, which frees the email
           (supabase/2026-10-14-replace-account.sql). Before that SQL is run,
           only the profile can go, and the email stays taken. */
        return rpc("delete_my_account").catch(function (err) {
          if (err && err.status === 404) return rest("/profiles?id=eq." + session.user.id, { method: "DELETE" });
          throw err;
        });
      }).then(function () {
        keepSession(null);
        return { ok: true };
      });
    },

    user: function (username) {
      return avatarReady().then(function () {
      return Promise.all([
        rest("/profiles?select=" + profileCols() + "&username=eq." + encodeURIComponent(username)),
        edges(true)
      ]).then(function (out) {
        var row = one(out[0]);
        if (!row) throw fail("No such user.", 404);
        var rel = relationOf(out[1], row.id);
        if (rel === "blocked-by") throw fail("No such user.", 404);

        var user = withRelation(out[1], row);
        if (rel === "self") user.friendCode = row.friend_code || "";

        if (!row.show_activity || (rel !== "friends" && rel !== "self")) {
          return { user: user };
        }
        return rest("/saves?select=payload&user_id=eq." + row.id).then(function (saves) {
          var save = one(saves);
          if (save && save.payload) {
            var stats = save.payload.stats || {};
            user.activity = {
              totalSeconds: Object.keys(stats).reduce(function (n, k) {
                return n + (stats[k].seconds || 0);
              }, 0),
              gamesPlayed: Object.keys(stats).length,
              recent: (save.payload.recents || []).slice(0, 5).map(function (r) { return r.id; })
            };
          }
          return { user: user };
        }).catch(function () { return { user: user }; });
      });
      });
    },

    searchUsers: function (q) {
      if (!q || q.length < 2) return Promise.resolve({ users: [] });
      var safe = String(q).toLowerCase().replace(/[%,()*]/g, "");
      return Promise.all([
        rest("/profiles?select=" + profileCols() + "&username=ilike." +
             encodeURIComponent(safe + "%") + "&state=eq.active&limit=20"),
        edges(true)
      ]).then(function (out) {
        var mine = session ? session.user.id : null;
        return {
          users: (out[0] || [])
            .filter(function (r) { return r.id !== mine; })
            .map(function (r) { return withRelation(out[1], r); })
            .filter(function (u) { return u.relation !== "blocked-by"; })
        };
      });
    },

    /* --- friends --- */

    friends: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      var mine = session.user.id;

      return edges(true).then(function (rows) {
        var ids = rows.map(function (r) {
          return r.requester === mine ? r.addressee : r.requester;
        });
        if (!ids.length) return { friends: [], incoming: [], outgoing: [], blocked: [] };

        return rest("/profiles?select=" + profileCols() + "&id=in.(" + ids.join(",") + ")")
          .then(function (people) {
            var byId = {};
            (people || []).forEach(function (p) { byId[p.id] = p; });

            var out = { friends: [], incoming: [], outgoing: [], blocked: [] };
            rows.forEach(function (edge) {
              var otherId = edge.requester === mine ? edge.addressee : edge.requester;
              var row = byId[otherId];
              if (!row) return;
              var person = shapeUser(row, {
                edgeId: edge.id,
                relation: relationOf(rows, otherId)
              });

              if (edge.state === "accepted") out.friends.push(person);
              else if (edge.state === "blocked") {
                if (edge.blocked_by === mine) out.blocked.push(person);
              } else if (edge.requester === mine) out.outgoing.push(person);
              else out.incoming.push(person);
            });

            out.friends.sort(function (a, b) {
              return Number(b.online) - Number(a.online) || a.username.localeCompare(b.username);
            });
            return out;
          });
      });
    },

    addFriend: function (username) {
      var name = String(username).replace(/^@/, "");
      /* A six-character handle typed into the username box is a friend
         code, not a username — the Node backend already tolerates that. */
      if (/^[A-Za-z0-9]{3}[- ]?[A-Za-z0-9]{3}$/.test(name)) {
        return API.addFriendByCode(name).catch(function (err) {
          if (err.status === 404 || /no account uses that code/i.test(err.message)) {
            return lookupUser(name).then(function (row) { return sendRequest(row.id); });
          }
          throw err;
        });
      }
      return lookupUser(name).then(function (row) { return sendRequest(row.id); });
    },

    addFriendByCode: function (code) {
      return rpc("find_by_code", { code: code }).then(function (hit) {
        return sendRequest(hit.id);
      });
    },

    /* find_by_code now returns a full person plus the relation and edge id,
       so a code lookup renders exactly like a search hit — buttons and all. */
    lookupCode: function (code) {
      return rpc("find_by_code", { code: code }).then(function (hit) {
        edgesCache = null;
        return { user: hit, relation: hit.relation || "none" };
      });
    },

    rotateCode: function () {
      return rpc("rotate_friend_code").then(function (code) {
        if (selfProfile) selfProfile.friend_code = code;
        return { friendCode: code };
      });
    },

    /* Through an RPC rather than a PATCH: the update policy grants the row to both sides of an edge, so a direct… */
    acceptFriend: function (id) {
      return rpc("accept_request", { edge: Number(id) })
        .then(function () { edgesCache = null; return { state: "friends" }; });
    },

    removeFriend: function (id) {
      if (id == null || id === "" || !isFinite(Number(id))) {
        return Promise.reject(fail("That request is no longer there — reload the page.", 400));
      }
      return rest("/friendships?id=eq." + Number(id), {
        method: "DELETE", headers: { Prefer: "return=representation" }
      }).then(function (rows) {
        edgesCache = null;
        /* A block raised by the other person is not yours to lift, and the
           delete policy refuses it by returning nothing rather than erroring. */
        if (Array.isArray(rows) && !rows.length) {
          throw fail("That isn't yours to undo.", 403);
        }
        return { ok: true };
      });
    },

    blockUser: function (username) {
      return lookupUser(String(username).replace(/^@/, ""))
        .then(function (row) { return rpc("block_user", { target: row.id }); })
        .then(function () { edgesCache = null; return { state: "blocked" }; });
    },

    /* --- messages --- */

    /* One RPC. */
    threads: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));

      return rpc("thread_list").then(function (rows) {
        return {
          threads: (rows || []).map(function (t) {
            var people = (t.members || []).map(function (m) {
              return {
                id: m.id,
                username: m.username,
                displayName: m.displayName || m.username,
                role: m.role,
                state: m.state,
                avatarUrl: m.avatarUrl || "",
                lastSeen: Number(m.lastSeen) || 0,
                online: !!m.lastSeen && Date.now() - Number(m.lastSeen) < ONLINE_MS
              };
            });
            return {
              id: t.id,
              isGroup: !!t.isGroup,
              title: t.isGroup
                ? (t.rawTitle || people.map(function (p) { return p.displayName; }).join(", ") || "Group")
                : (people[0] ? people[0].displayName : "Conversation"),
              with: t.isGroup ? null : (people[0] || null),
              members: people,
              memberCount: people.length + 1,
              owner: !!t.owner,
              lastAt: Number(t.lastAt) || 0,
              unread: Number(t.unread) || 0,
              preview: t.preview && t.preview.at ? {
                body: t.preview.body || "",
                mine: !!t.preview.mine,
                who: t.preview.who || "",
                at: Number(t.preview.at) || 0
              } : null
            };
          })
        };
      });
    },

    /* `after` means "the caller already has the conversation open and only wants what is new". */
    thread: function (id, after) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      var mine = session.user.id;
      var incremental = Number(after) > 0;

      var newMessages =
        rest("/messages?select=id,sender,body,created_at,deleted,attachment_id," +
             "profiles!inner(username,display_name)," +
             "attachments(id,mime,width,height,bytes,kind)" +
             "&thread_id=eq." + id + "&id=gt." + (Number(after) || 0) +
             "&order=id.asc&limit=200");

      return Promise.all(incremental ? [null, null, newMessages, null] : [
        rest("/threads?select=*&id=eq." + id).then(one),
        rest("/thread_members?select=user_id,profiles!inner(" + profileCols() + ")&thread_id=eq." + id),
        newMessages,
        /* Whether posting here is actually allowed. It used to be hardcoded
           true, so a conversation with someone who has since blocked you, or
           turned off open DMs, looked normal right up until send failed. */
        rpc("post_block_reason", { t: Number(id) }).catch(function () { return null; })
      ]).then(function (out) {
        var messages = out[2] || [];

        /* Mark anything of theirs we just read. */
        if (!incremental || messages.length) {
          rpc("mark_thread_read", { t: Number(id) }).catch(function () {});
        }

        if (incremental) {
          return { threadId: Number(id), messages: messages.map(shapeMessage) };
        }

        var t = out[0];
        if (!t) throw fail("No such thread.", 404);

        var people = (out[1] || [])
          .filter(function (m) { return m.user_id !== mine; })
          .map(function (m) { return shapeUser(m.profiles); });

        return {
          threadId: t.id,
          isGroup: !!t.is_group,
          title: t.is_group
            ? (t.title || people.map(function (p) { return p.displayName; }).join(", ") || "Group")
            : (people[0] ? people[0].displayName : "Conversation"),
          with: t.is_group ? null : (people[0] || null),
          members: people,
          memberCount: people.length + 1,
          owner: t.owner_id === mine,
          canSend: !out[3],
          lockedReason: out[3] || "",
          messages: messages.map(shapeMessage)
        };

        function shapeMessage(m) {
          var att = Array.isArray(m.attachments) ? m.attachments[0] : m.attachments;
          return {
            id: m.id,
            mine: m.sender === mine,
            from: {
              username: m.profiles.username,
              displayName: m.profiles.display_name || m.profiles.username
            },
            body: m.deleted ? "" : (m.body || ""),
            deleted: !!m.deleted,
            at: ms(m.created_at),
            image: att && !m.deleted ? {
              id: att.id,
              url: URL_BASE + "/rest/v1/attachments?select=data&id=eq." + att.id,
              mime: att.mime, width: att.width, height: att.height,
              bytes: att.bytes, kind: att.kind,
              /* PostgREST can't stream a blob to an <img>, so the adapter
                 hands back a loader the UI resolves into a data URL. */
              fetchData: function () {
                return rest("/attachments?select=data,mime&id=eq." + att.id)
                  .then(one)
                  .then(function (row) {
                    return row ? "data:" + row.mime + ";base64," + row.data : "";
                  });
              }
            } : null
          };
        }
      });
    },

    /* The echoed message needs a name on it. */
    send: function (id, body, image) {
      return me().then(function (self) {
        return rpc("send_message", { t: Number(id), body: body || "", image: image || null })
          .then(function (messageId) {
            return {
              message: {
                id: messageId,
                mine: true,
                from: {
                  username: (self && self.username) || "you",
                  displayName: (self && (self.display_name || self.username)) || "You"
                },
                body: body || "",
                deleted: false,
                at: Date.now(),
                image: image ? {
                  id: 0, url: image.dataUrl,
                  mime: String(image.dataUrl || "").slice(5).split(";")[0] || "image/jpeg",
                  width: image.width, height: image.height, kind: image.kind
                } : null
              }
            };
          });
      });
    },

    /* Calls made in a conversation, oldest first, for the chat history. */
    threadCalls: function (id) {
      return rpc("thread_calls", { t: Number(id) }).then(function (rows) { return rows || []; });
    },

    openThread: function (username) {
      return rpc("open_thread", { with_username: String(username).replace(/^@/, "") })
        .then(function (threadId) { return { threadId: threadId }; });
    },

    /* Through an RPC so the attachment goes with it. A retracted message used
       to keep its image row, still readable by everyone else in the thread —
       "message removed" on screen and the picture still served underneath. */
    deleteMessage: function (id) {
      return rpc("retract_message", { m: Number(id) })
        .then(function () { return { ok: true }; });
    },

    unread: function () {
      return rpc("badge_counts").then(function (counts) {
        return {
          messages: (counts && counts.messages) || 0,
          requests: (counts && counts.requests) || 0,
          notifications: (counts && counts.notifications) || 0
        };
      });
    },

    /* --- groups --- */

    createGroup: function (title, usernames) {
      return rpc("create_group", { title: title || "", usernames: usernames })
        .then(function (id) { return { thread: { id: id, isGroup: true, title: title, owner: true, memberCount: usernames.length + 1 } }; });
    },
    renameGroup: function (id, title) {
      /* Parameter is `new_title`, not `title` — see the note in SETUP-ALL-IN-ONE.sql. */
      return rpc("rename_group", { t: Number(id), new_title: title })
        .then(function () { return { ok: true }; });
    },
    addToGroup: function (id, username) {
      return rpc("add_to_group", { t: Number(id), username: username }).then(function () { return { ok: true }; });
    },
    removeFromGroup: function (id, userId) {
      return rpc("leave_thread", { t: Number(id), who: userId || null }).then(function () { return { ok: true }; });
    },

    /* --- notifications --- */

    notifications: function (opts) {
      opts = opts || {};
      var q = "/notifications?select=id,kind,body,link,read_at,created_at," +
              "profiles:actor_id(username,display_name)" +
              "&order=id.desc&limit=" + (opts.limit || 40);
      if (opts.unreadOnly) q += "&read_at=is.null";

      return Promise.all([rest(q), rpc("badge_counts")]).then(function (out) {
        return {
          unread: (out[1] && out[1].notifications) || 0,
          notifications: (out[0] || []).map(function (n) {
            return {
              id: n.id, kind: n.kind, body: n.body, link: n.link,
              read: !!n.read_at, at: ms(n.created_at),
              actor: n.profiles ? {
                username: n.profiles.username,
                displayName: n.profiles.display_name || n.profiles.username
              } : null
            };
          })
        };
      });
    },

    markRead: function (ids) {
      return rpc("mark_notifications_read", { ids: ids === "all" ? null : ids })
        .then(function (unread) { return { unread: unread || 0 }; });
    },
    dismissNotification: function (id) {
      return rest("/notifications?id=eq." + id, { method: "DELETE" })
        .then(function () { return { ok: true }; });
    },
    clearNotifications: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/notifications?user_id=eq." + session.user.id, { method: "DELETE" })
        .then(function () { return { ok: true, unread: 0 }; });
    },

    /* --- save sync --- */

    getSave: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/saves?select=payload,updated_at&user_id=eq." + session.user.id)
        .then(one)
        .then(function (row) {
          return {
            save: (row && row.payload) || { version: 2, favorites: [], recents: [], stats: {}, ratings: {} },
            updatedAt: row ? ms(row.updated_at) : 0
          };
        });
    },

    putSave: function (save) {
      return rpc("sync_save", { incoming: save }).then(function (merged) {
        return { save: merged, updatedAt: Date.now() };
      });
    },

    /* Display settings ride on the auth user's metadata: sync_save only
       keeps favorites/recents/stats/ratings, and this needs no schema. */
    getPrefs: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return call("/auth/v1/user").then(function (u) {
        var meta = (u && u.user_metadata) || {};
        return meta.ach_prefs || null;
      });
    },

    putPrefs: function (prefs) {
      return call("/auth/v1/user", { method: "PUT", body: { data: { ach_prefs: prefs } } })
        .then(function () { return { ok: true }; });
    },

    popular: function () {
      return rest("/game_stats?select=game_id,plays,seconds&order=seconds.desc&limit=40")
        .then(function (rows) {
          return {
            games: (rows || []).map(function (r) {
              return { id: r.game_id, plays: r.plays, seconds: r.seconds };
            })
          };
        });
    },

    /* --- reports --- */

    report: function (kind, target, reason) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/reports", {
        method: "POST",
        body: { reporter: session.user.id, kind: kind, target: target, reason: reason }
      }).then(function () { return { ok: true }; });
    },

    /* --- feedback --- */

    sendFeedback: function (payload) {
      var row = {
        user_id: session ? session.user.id : null,
        kind: payload.kind,
        subject: payload.subject,
        body: payload.body,
        page: String(payload.page || "").slice(0, 200),
        game_id: String(payload.gameId || "").slice(0, 120),
        agent: String(navigator.userAgent || "").slice(0, 200)
      };
      return rest("/feedback", { method: "POST", body: row })
        .then(function () { return { ok: true }; });
    },

    myFeedback: function () {
      if (!session) return Promise.resolve({ feedback: [] });
      return rest("/feedback?select=id,kind,subject,body,state,reply,created_at" +
                  "&user_id=eq." + session.user.id + "&order=id.desc&limit=50")
        .then(function (rows) {
          return {
            feedback: (rows || []).map(function (f) {
              return {
                id: f.id, kind: f.kind, subject: f.subject, body: f.body,
                state: f.state, reply: f.reply, at: ms(f.created_at)
              };
            })
          };
        });
    },

    adminFeedback: function (state) {
      var want = state || "new";
      return Promise.all([
        rest("/feedback?select=*,profiles:user_id(username)&state=eq." + want +
             "&order=id.desc&limit=200"),
        /* PostgREST returns the count in a header, so ask per state rather
           than pulling every row just to length them. */
        Promise.all(["new", "triaged", "done", "declined"].map(function (s) {
          return call("/rest/v1/feedback?select=id&state=eq." + s + "&limit=1000")
            .then(function (rows) { return [s, (rows || []).length]; })
            .catch(function () { return [s, 0]; });
        }))
      ]).then(function (out) {
        var counts = {};
        out[1].forEach(function (pair) { counts[pair[0]] = pair[1]; });
        return {
          counts: counts,
          feedback: (out[0] || []).map(function (f) {
            return {
              id: f.id, kind: f.kind, subject: f.subject, body: f.body,
              page: f.page, gameId: f.game_id, agent: f.agent,
              state: f.state, reply: f.reply,
              from: f.profiles ? f.profiles.username : "(anonymous)",
              at: ms(f.created_at)
            };
          })
        };
      });
    },

    adminUpdateFeedback: function (id, patch) {
      var row = {};
      if (patch.state !== undefined) row.state = patch.state;
      if (patch.reply !== undefined) row.reply = String(patch.reply).slice(0, 1000);
      row.updated_at = new Date().toISOString();
      return rest("/feedback?id=eq." + id, { method: "PATCH", body: row })
        .then(function () { return { ok: true }; });
    },

    /* --- presence and sign-in history --- */

    setPlaying: function (gameId) {
      if (!session) return Promise.resolve({ ok: true });
      return rpc("set_playing", { game: gameId || null })
        .then(function () { return { ok: true }; });
    },

    adminLive: function () {
      return rpc("admin_live");
    },

    /* On this backend the password check happens inside Supabase Auth, in a schema the anon key cannot read — so… */
    adminLogins: function () {
      return rpc("admin_logins").then(function (rows) {
        return { logins: rows || [], failuresVisible: false };
      });
    },

    /* --- support tickets --- */

    /* Reads go straight to the tables — RLS already limits them to your own tickets, or everything if you're staff. */

    openTicket: function (payload) {
      return rpc("open_ticket", {
        subject: payload.subject, body: payload.body, category: payload.category || "other"
      }).then(function (id) { return { id: id }; });
    },

    myTickets: function () {
      if (!session) return Promise.resolve({ tickets: [] });
      return rest("/support_tickets?select=*,support_messages(count)" +
                  "&user_id=eq." + session.user.id + "&order=updated_at.desc&limit=50")
        .then(function (rows) {
          return {
            tickets: (rows || []).map(function (t) {
              return shapeTicket(t, session.user.username);
            })
          };
        });
    },

    ticket: function (id) {
      return Promise.all([
        rest("/support_tickets?select=*,profiles:user_id(username)&id=eq." + Number(id)),
        rest("/support_messages?select=*,profiles:sender_id(username,display_name)" +
             "&ticket_id=eq." + Number(id) + "&order=id.asc")
      ]).then(function (out) {
        var t = one(out[0]);
        if (!t) throw fail("No such ticket.", 404);
        return {
          ticket: shapeTicket(t, t.profiles && t.profiles.username),
          messages: (out[1] || []).map(function (m) {
            var who = m.profiles;
            return {
              id: m.id,
              body: m.body,
              staff: !!m.from_staff,
              author: who ? (who.display_name || who.username)
                          : (m.from_staff ? "Support" : "(deleted account)"),
              at: ms(m.created_at)
            };
          })
        };
      });
    },

    replyTicket: function (id, body) {
      return rpc("reply_ticket", { t: Number(id), body: body })
        .then(function () { return { ok: true }; });
    },

    updateTicket: function (id, patch) {
      var jobs = [];
      if (patch.state !== undefined) {
        jobs.push(rpc("set_ticket_state", { t: Number(id), next_state: patch.state }));
      }
      if (patch.priority !== undefined) {
        jobs.push(rpc("set_ticket_priority", { t: Number(id), next_priority: patch.priority }));
      }
      if (!jobs.length) return Promise.reject(fail("Nothing to change.", 400));
      return Promise.all(jobs).then(function () { return { ok: true }; });
    },

    adminTickets: function (state) {
      return rpc("admin_tickets", { want_state: state || "open" });
    },

    /* --- calling --- */

    /* Signalling only; the media is peer-to-peer and never reaches Supabase.
       ICE servers come from /api/turn (Cloudflare TURN) with STUN fallback. */
    iceServers: function () {
      return iceFetch().then(function (list) {
        return { iceServers: list, maxPeers: 25 };
      });
    },

    startCall: function (payload) {
      iceFetch();   /* warm the cache while the call row is created */
      return rpc("start_call", {
        target: payload.userId || null,
        t: payload.threadId ? Number(payload.threadId) : null,
        call_kind: payload.kind || "audio"
      }).then(function (id) {
        return Promise.all([API.pollSignals(id), iceFetch()]).then(function (arr) {
          return { call: arr[0].call, iceServers: arr[1] };
        });
      });
    },

    pendingCalls: function () {
      if (!session) return Promise.resolve({ calls: [] });
      return rpc("pending_calls").then(function (calls) {
        return { calls: calls || [] };
      });
    },

    joinCall: function (id) {
      iceFetch();
      return rpc("join_call", { c: Number(id) }).then(function () {
        return Promise.all([API.pollSignals(id), iceFetch()]).then(function (arr) {
          return {
            call: arr[0].call,
            self: session ? session.user.id : null,
            iceServers: arr[1]
          };
        });
      });
    },

    leaveCall: function (id) {
      return rpc("leave_call", { c: Number(id) }).then(function () { return { ok: true }; });
    },

    sendSignal: function (id, to, kind, payload) {
      return rpc("send_signal", {
        c: Number(id), target: to, signal_kind: kind, body: payload || {}
      }).then(function () { return { ok: true }; });
    },

    pollSignals: function (id) {
      return rpc("take_signals", { c: Number(id) }).then(function (res) {
        return { call: (res && res.call) || null, signals: (res && res.signals) || [] };
      });
    },

    /* --- catalogue (owner) --- */

    customCatalog: function () {
      return rest("/custom_games_public?select=game_id,payload,removed").then(function (rows) {
        var added = [], removed = [];
        (rows || []).forEach(function (r) {
          if (r.removed) removed.push(r.game_id);
          else if (r.payload) added.push(Object.assign({}, r.payload, { id: r.game_id }));
        });
        return { added: added, removed: removed };
      });
    },

    saveCatalogEntry: function (entry) {
      return rpc("save_custom_game", { entry: entry }).then(function (game) {
        return { game: game };
      });
    },

    removeCatalogEntry: function (id, hard) {
      return rpc("remove_custom_game", { slug: id, hard: !!hard })
        .then(function () { return { ok: true }; });
    },

    restoreCatalogEntry: function (id) {
      return rpc("restore_custom_game", { slug: id })
        .then(function () { return { ok: true }; });
    },

    /* --- third-party game progress --- */

    putGameSave: function (host, payload) {
      return rpc("put_game_save", { p_host: host, payload: payload })
        .then(function (keys) { return { ok: true, keys: keys }; });
    },

    /* A save can be several MB and was downloaded again every time a game
       opened, which is what used up the data allowance. Keep the last copy
       on this device and fetch only the timestamp; download again only when
       the account's copy has changed. */
    getGameSave: function (host) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      var user = session.user.id;
      var none = { payload: {}, keys: 0, updatedAt: 0 };
      var at = "/__save-cache/" + user + "/" + encodeURIComponent(host);
      function download(cache) {
        return rest("/game_saves?select=payload,keys,updated_at&user_id=eq." +
                    user + "&host=eq." + encodeURIComponent(host))
          .then(one)
          .then(function (row) {
            if (!row) return none;
            var out = { payload: row.payload || {}, keys: row.keys, updatedAt: ms(row.updated_at) };
            if (cache) cache.put(at, new Response(JSON.stringify(out))).catch(function () {});
            return out;
          });
      }
      var opened = window.caches
        ? window.caches.open(SAVE_CACHE).catch(function () { return null; })
        : Promise.resolve(null);
      return opened.then(function (cache) {
        if (!cache) return download(null);
        return cache.match(at)
          .then(function (hit) { return hit ? hit.json() : null; })
          .catch(function () { return null; })
          .then(function (held) {
            if (!held) return download(cache);
            return API.gameSaveStamp(host).then(function (stamp) {
              if (!stamp) return none;
              return stamp === held.updatedAt ? held : download(cache);
            });
          });
      });
    },

    /* Just the row's timestamp — cheap enough to check before every upload. */
    gameSaveStamp: function (host) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/game_saves?select=updated_at&user_id=eq." + session.user.id +
                  "&host=eq." + encodeURIComponent(host))
        .then(one)
        .then(function (row) { return row ? ms(row.updated_at) : 0; });
    },

    listGameSaves: function () {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/game_saves?select=host,keys,updated_at&user_id=eq." + session.user.id +
                  "&order=host")
        .then(function (rows) {
          return {
            hosts: (rows || []).map(function (r) {
              return { host: r.host, keys: r.keys, bytes: 0, updatedAt: ms(r.updated_at) };
            })
          };
        });
    },

    dropGameSave: function (host) {
      if (!session) return Promise.reject(fail("Signed out.", 401));
      return rest("/game_saves?user_id=eq." + session.user.id +
                  "&host=eq." + encodeURIComponent(host), { method: "DELETE" })
        .then(function () { return { ok: true }; });
    },

    /* --- admin --- */

    /* Both go through RPCs that check is_staff() server-side. */
    adminOverview: function () {
      return rpc("admin_overview");
    },

    adminUsers: function (q) {
      return allAdminUsers(q || null).then(function (rows) {
        return {
          users: (rows || []).map(function (r) {
            return Object.assign(shapeUser(r), {
              email: r.email || "",
              acceptsDms: !!r.accepts_dms,
              showActivity: !!r.show_activity,
              sessions: 0,
              friends: Number(r.friends) || 0,
              messages: Number(r.messages) || 0,
              reports: Number(r.reports) || 0,
              playing: r.current_game || "",
              lastLogin: ms(r.last_login),
              mutedUntil: r.muted_until || null,
              noProfile: !!r.no_profile
            });
          })
        };
      });
    },

    /* Every one of these used to be a direct table write, which meant none of the rank rules existed on this… */
    adminUpdateUser: function (id, patch) {
      return rpc("admin_set_user", {
        target: id,
        next_role: patch.role === undefined ? null : patch.role,
        next_state: patch.state === undefined ? null : patch.state
      }).then(function (user) { return { user: user }; });
    },

    /* Admin+ creates an account. No email means they sign in with the username.
       Uses the admin_create_user RPC when the database has it; otherwise makes
       the account through normal sign-up (without touching the admin's own
       session), marks it verified as the new account, then sets the rank with
       the admin's own rights through admin_set_user. */
    /* Which account uses this email (confirm=false), or delete it so the
       email can be reused (confirm=true). Rank rules are enforced in SQL. */
    adminReplaceEmailAccount: function (email, confirm) {
      return rpc("admin_replace_email_account", { p_email: String(email || "").trim(), p_confirm: !!confirm })
        .catch(function (err) {
          if (err && err.status === 404) {
            throw fail("Replacing isn't switched on yet: the site's database needs its update first.", 404);
          }
          throw err;
        });
    },

    adminCreateUser: function (fields) {
      var uname = String(fields.username || "").trim();
      var email = String(fields.email || "").trim().toLowerCase();
      var role = fields.role || "user";
      return rpc("admin_create_user", {
        new_username: uname,
        new_password: fields.password,
        new_email: email || null,
        new_display: fields.displayName || null,
        new_role: role
      }).then(function (row) {
        if (!row || !row.id) throw fail("Account was not created.", 500);
        return { user: row };
      }, function (err) {
        var missing = err && (err.status === 404 ||
          /admin_create_user|could not find the function|schema cache/i.test(err.message || ""));
        if (!missing) throw err;
        return createViaSignup(uname, fields.password, email, fields.displayName, role);
      });
    },

    /* Staff-issued password reset — the account-recovery answer to "I lost access". */
    adminSetPassword: function (id, newPassword) {
      return rpc("admin_set_password", { target: id, new_password: newPassword });
    },

    adminDeleteUser: function (id) {
      return rpc("admin_delete_user", { target: id })
        .then(function () { return { ok: true }; });
    },

    /* Staff-only notes on an account — never visible to the user themselves.
       Lets a report or ticket carry context ("already warned 3/1") without
       leaking it to the person it's about. */
    adminAddNote: function (id, body) {
      return rpc("admin_add_note", { target: id, note_body: body });
    },
    adminListNotes: function (id) {
      return rpc("admin_list_notes", { target: id });
    },
    adminDeleteNote: function (noteId) {
      return rpc("admin_delete_note", { note_id: noteId })
        .then(function () { return { ok: true }; });
    },

    /* Site-wide announcement card, admin+ only. One row is live at a time.
       ann: { title?, body, variant?, linkUrl?, linkLabel?, startsAt?, endsAt? }
       — dates are ISO strings; endsAt null means "until cleared". */
    adminSetAnnouncement: function (ann) {
      ann = ann || {};
      return rpc("admin_set_announcement", {
        p_title: ann.title || null,
        p_body: ann.body,
        p_variant: ann.variant || "info",
        p_link_url: ann.linkUrl || null,
        p_link_label: ann.linkLabel || null,
        p_starts_at: ann.startsAt || null,
        p_ends_at: ann.endsAt || null
      });
    },
    adminClearAnnouncement: function () {
      return rpc("admin_clear_announcement", {}).then(function () { return { ok: true }; });
    },
    currentAnnouncement: function () {
      return rpc("current_announcement", {});
    },

    /* Chat mute — refused at the database, same as `suspended` already is. */
    adminSetMute: function (id, minutes) {
      return rpc("admin_set_mute", { target: id, minutes: minutes });
    },
    adminWarn: function (id, message) {
      return rpc("admin_warn", { target: id, message: message });
    },
    adminKick: function (id) {
      return rpc("admin_kick", { target: id });
    },
    adminResetProfile: function (id, parts) {
      return rpc("admin_reset_profile", { target: id, parts: parts });
    },
    adminPurgeMessages: function (id, hours) {
      return rpc("admin_purge_messages", { target: id, hours: hours });
    },
    /* Site switches (dev+ to change, anyone to read). */
    siteFlags: function () {
      return rpc("site_flags", {}).then(function (f) { return f || {}; });
    },
    adminSetFlag: function (flag, value) {
      return rpc("admin_set_flag", { flag: flag, val: value === undefined ? null : value });
    },

    /* ---- Campus+ : YouTube-link playlists ---- */
    createPlaylist: function (title, description, isPublic) {
      return rpc("create_playlist", {
        p_title: title, p_description: description || "", p_is_public: !!isPublic
      });
    },
    updatePlaylist: function (id, patch) {
      return rpc("update_playlist", {
        p_id: id,
        p_title: patch.title === undefined ? null : patch.title,
        p_description: patch.description === undefined ? null : patch.description,
        p_is_public: patch.isPublic === undefined ? null : patch.isPublic
      });
    },
    deletePlaylist: function (id) {
      return rpc("delete_playlist", { p_id: id }).then(function () { return { ok: true }; });
    },
    addPlaylistItem: function (playlistId, videoId, title) {
      return rpc("add_playlist_item", {
        p_playlist_id: playlistId, p_video_id: videoId, p_title: title || ""
      });
    },
    removePlaylistItem: function (itemId) {
      return rpc("remove_playlist_item", { p_item_id: itemId }).then(function () { return { ok: true }; });
    },
    reorderPlaylistItem: function (itemId, position) {
      return rpc("reorder_playlist_item", { p_item_id: itemId, p_position: position })
        .then(function () { return { ok: true }; });
    },
    myPlaylists: function () {
      return rpc("my_playlists", {});
    },
    publicPlaylists: function (q) {
      return rpc("public_playlists", { q: q || null });
    },
    playlistDetail: function (id) {
      return rpc("playlist_detail", { p_id: id });
    },
    acceptPolicy: function (version) {
      return rpc("accept_policy", { version: version });
    },
    myLogins: function () {
      return rpc("my_logins");
    },
    requestEmailCode: function () {
      return rpc("request_email_code");
    },
    verifyEmailCode: function (code) {
      return rpc("verify_email_code", { code: String(code || "") }).then(function (ok) {
        if (ok === false) throw fail("That code is not right.", 400);
        return ok;
      });
    },
    myEmailVerified: function () {
      return rpc("my_email_verified");
    },
    adminListPlaylists: function (q) {
      return rpc("admin_list_playlists", { q: q || null });
    },
    adminDeletePlaylist: function (id) {
      return rpc("delete_playlist", { p_id: id }).then(function () { return { ok: true }; });
    },
    adminSetPlus: function (id, grant) {
      return rpc("admin_set_plus", { target: id, grant_it: !!grant });
    },
    adminSetBanned: function (id, ban, reason) {
      return rpc("admin_set_banned", { target: id, ban: !!ban, reason: reason || null });
    },

    adminReports: function (state) {
      return rpc("admin_reports", { want_state: state || "open" }).then(function (rows) {
        return {
          reports: (rows || []).map(function (r) {
            return {
              id: r.id, kind: r.kind, target: r.target, reason: r.reason,
              state: r.state, at: Number(r.at) || 0,
              reporter: r.reporter || "(deleted)",
              subject: r.subject || null
            };
          })
        };
      });
    },

    adminCloseReport: function (id, state) {
      return rpc("admin_set_report", { r: Number(id), next_state: state || "closed" })
        .then(function () { return { ok: true }; });
    },

    adminAudit: function (q) {
      return rpc("admin_audit", { q: q || null, limit_to: 300 }).then(function (rows) {
        return {
          entries: (rows || []).map(function (r) {
            return {
              id: r.id, actor: r.actor || "system",
              action: r.action, detail: r.detail, at: Number(r.at) || 0
            };
          })
        };
      });
    }
  };

  /* One place that turns a typed handle into a row, so every caller reports
     a missing account the same way. A profile hidden by a block reads as
     absent here, which is the point of a block. */
  function lookupUser(username) {
    return rest("/profiles?select=id,username,state&username=eq." +
                encodeURIComponent(String(username)))
      .then(one)
      .then(function (row) {
        if (!row) throw fail("No such user.", 404);
        return row;
      });
  }

  function sendRequest(otherId) {
    if (!session) return Promise.reject(fail("Signed out.", 401));
    var mine = session.user.id;
    if (otherId === mine) return Promise.reject(fail("That's you.", 400));

    return Promise.all([
      edges(true),
      rest("/profiles?select=id,state&id=eq." + otherId).then(one)
    ]).then(function (out) {
      var rows = out[0];
      var them = out[1];
      if (!them) throw fail("No such user.", 404);
      if (them.state === "suspended") throw fail("That account is suspended.", 403);

      var existing = edgeOf(rows, otherId);

      if (existing) {
        if (existing.state === "accepted") throw fail("Already friends.", 409);
        if (existing.state === "blocked") throw fail("That isn't possible.", 403);
        if (existing.requester === mine) throw fail("Request already sent.", 409);
        /* They asked first — treat this as accepting. */
        return rpc("accept_request", { edge: existing.id })
          .then(function () { edgesCache = null; return { state: "friends" }; });
      }

      return rest("/friendships", {
        method: "POST", body: { requester: mine, addressee: otherId, state: "pending" }
      }).then(function () { edgesCache = null; return { state: "pending-out" }; });
    });
  }

  /* Realtime (websocket) transport config, consumed by js/core/realtime.js. */
  API.realtime = {
    url: URL_BASE.replace(/^http/, "ws") + "/realtime/v1/websocket",
    anonKey: ANON,
    token: function () {
      return (session && session.access_token) ? session.access_token : ANON;
    },
    ready: function () { return !!URL_BASE && !!ANON; }
  };

  window.API = API;
})();
