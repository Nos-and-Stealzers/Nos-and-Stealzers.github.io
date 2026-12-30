'use strict';
/* Per-game cloud save flow (Save button / load before embed) against a fake cloud
   and a fake storage bridge. Run: node --test tools/test-game-saves-flow.js */
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const tick = (n = 5) => new Promise(r => setTimeout(r, n));

function rig() {
  const events = {}, disk = new Map();
  const device = { local: {}, cookies: {} };          // the game origin's storage
  const cloud = new Map();                              // host -> {payload, updatedAt}
  const log = [];
  let clock = 1000;
  const fail = { put: null, stamp: null };
  const w = {
    console, URL, Promise, Date, Object, JSON, Error, Number, String, Array, Blob, Response, atob, btoa, Uint8Array,
    CompressionStream, DecompressionStream, Math, RegExp, parseInt, isNaN,
    setTimeout, clearTimeout, setInterval() {},
    addEventListener(n, fn) { (events[n] ||= []).push(fn); },
    dispatchEvent(e) { (events[e.type] || []).forEach(fn => fn(e)); },
    localStorage: { getItem: k => disk.get(k) ?? null, setItem(k, v) { disk.set(k, String(v)); }, removeItem(k) { disk.delete(k); },
      get length() { return disk.size; }, key: i => [...disk.keys()][i] },
    location: { origin: 'https://hub.example', href: 'https://hub.example/', pathname: '/', search: '' },
    SITE: { gameHosts: { one: 'https://one.example' } },
    Session: { user: { id: 'u1' } },
    GameKeys: { forGame: () => ({ watched: ['progress', 'coins'], guessed: [] }) },
  };
  w.window = w; w.document = w;
  w.body = { appendChild(f) { setTimeout(() => f.handlers.load && f.handlers.load(), 0); } };
  w.createElement = () => {
    const f = { style: {}, handlers: {}, setAttribute() {}, addEventListener(n, fn) { this.handlers[n] = fn; }, remove() {} };
    f.contentWindow = { postMessage(msg, origin) {
      setTimeout(() => {
        let reply;
        if (msg.action === 'index') {
          const local = {}; Object.keys(device.local).forEach(k => local[k] = String(device.local[k]).length);
          reply = { local, cookies: Object.keys(device.cookies), idb: [], scoped: true };
        } else if (msg.action === 'read') {
          const data = {}; const sc = msg.scope ? msg.scope.local : Object.keys(device.local);
          sc.forEach(k => { if (k in device.local) data[k] = device.local[k]; });
          reply = { data, cookies: {}, idb: {}, idbDropped: [], scoped: true };
        } else if (msg.action === 'write') {
          log.push(['write', JSON.parse(JSON.stringify(msg.data || {}))]);
          Object.assign(device.local, msg.data || {}); reply = {};
        } else reply = {};
        w.dispatchEvent({ type: 'message', source: f.contentWindow, origin, data: Object.assign({ channel: 'ach-save-bridge', id: msg.id, ok: true }, reply) });
      }, 0);
    } };
    return f;
  };
  w.API = {
    putGameSave(host, payload) {
      if (fail.put) return Promise.reject(new Error(fail.put));
      cloud.set(host, { payload, updatedAt: ++clock }); log.push(['put', host]); return Promise.resolve({ ok: true });
    },
    gameSaveStamp(host) { if (fail.stamp) return Promise.reject(new Error(fail.stamp)); return Promise.resolve(cloud.has(host) ? cloud.get(host).updatedAt : 0); },
    getGameSave(host) { const c = cloud.get(host); return Promise.resolve(c ? { payload: c.payload, keys: 1, updatedAt: c.updatedAt } : { payload: {}, keys: 0, updatedAt: 0 }); },
  };
  vm.createContext(w);
  vm.runInContext(fs.readFileSync(path.join(root, 'js/features/game-saves.js'), 'utf8'), w);
  return { w, device, cloud, log, fail, disk, bump: () => ++clock };
}
const game = { id: 'crossy', title: 'Crossy' };
const O = 'https://one.example';

test('manual save uploads this game and records the sync point', async () => {
  const r = rig(); r.device.local = { progress: '7', coins: '3', other: 'zzz' };
  const out = await r.w.GameSaves.saveGame(game, O, null, {});
  assert.equal(out.uploaded, true);
  assert.ok(r.cloud.has('game.crossy'));
  assert.equal(r.cloud.has('game.crossy.prev'), false);
});

test('empty device storage never uploads (cannot blank a cloud save)', async () => {
  const r = rig();
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '9' } } }, updatedAt: 5 });
  const out = await r.w.GameSaves.saveGame(game, O, null, {});
  assert.ok(out.empty);
  assert.equal(r.log.filter(l => l[0] === 'put').length, 0);
});

test('saving over another device\'s newer save keeps theirs as .prev first', async () => {
  const r = rig(); r.device.local = { progress: '1' };
  await r.w.GameSaves.saveGame(game, O, null, {});
  const mine = r.cloud.get('game.crossy').payload;
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '50' } }, marker: 'theirs' }, updatedAt: r.bump() });
  r.device.local.progress = '2';
  const out = await r.w.GameSaves.saveGame(game, O, null, {});
  assert.equal(out.uploaded, true);
  assert.equal(r.cloud.get('game.crossy.prev').payload.marker, 'theirs');
  assert.notDeepEqual(r.cloud.get('game.crossy').payload, mine);
});

test('auto save never replaces a newer save from another device', async () => {
  const r = rig(); r.device.local = { progress: '1' };
  await r.w.GameSaves.saveGame(game, O, null, {});
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '50' } } }, updatedAt: r.bump() });
  r.device.local.progress = '2';
  const out = await r.w.GameSaves.saveGame(game, O, null, { auto: true });
  assert.ok(out.newerElsewhere);
  assert.equal(r.cloud.get('game.crossy').payload.j.local.progress, '50');
});

test('failed upload (offline / quota) rejects and does not move the sync point', async () => {
  const r = rig(); r.device.local = { progress: '1' };
  r.fail.put = 'Failed to fetch';
  await assert.rejects(r.w.GameSaves.saveGame(game, O, null, {}), /fetch/);
  r.fail.put = null;
  const out = await r.w.GameSaves.saveGame(game, O, null, { auto: true });
  assert.ok(out.skipped, 'no record yet: auto save still skips');
  r.fail.put = 'quota exceeded';
  r.fail.put = null;
  assert.equal((await r.w.GameSaves.saveGame(game, O, null, {})).uploaded, true);
});

test('unreadable cloud backup aborts the overwrite instead of losing the other device\'s save', async () => {
  const r = rig(); r.device.local = { progress: '1' };
  await r.w.GameSaves.saveGame(game, O, null, {});
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '50' } } }, updatedAt: r.bump() });
  r.device.local.progress = '2';
  r.w.API.getGameSave = () => Promise.reject(new Error('offline'));
  await assert.rejects(r.w.GameSaves.saveGame(game, O, null, {}), /offline/);
  assert.equal(r.cloud.get('game.crossy').payload.j.local.progress, '50');
});

test('load: untouched entries take the cloud copy; differing local progress is a conflict that writes nothing', async () => {
  const r = rig(); r.device.local = { progress: '1' };
  await r.w.GameSaves.saveGame(game, O, null, {});
  // another device advances the save
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '9', coins: '4' } }, savedAt: 1 }, updatedAt: r.bump() });
  let out = await r.w.GameSaves.loadGame(game, O, null, false);
  assert.equal(out.written, 2);
  assert.equal(r.device.local.progress, '9');
  // this device now diverges AND the cloud moves again => conflict
  r.device.local.progress = '10';
  r.cloud.set('game.crossy', { payload: { j: { local: { progress: '20', coins: '4' } }, savedAt: 2 }, updatedAt: r.bump() });
  r.log.length = 0;
  out = await r.w.GameSaves.loadGame(game, O, null, false);
  assert.equal(out.conflict, true);
  assert.equal(r.log.filter(l => l[0] === 'write').length, 0);
  assert.equal(r.device.local.progress, '10');
});

test('load: a device whose game storage was wiped still restores even though the sync record says "current"', async () => {
  const r = rig(); r.device.local = { progress: '5', coins: '8' };
  await r.w.GameSaves.saveGame(game, O, null, {});           // sync record now matches the cloud
  r.device.local = {};                                          // game origin cleared (school wipe), hub record survives
  const out = await r.w.GameSaves.loadGame(game, O, null, false);
  assert.equal(r.device.local.progress, '5', JSON.stringify(out));
});
