/* scripts/sync-local.mjs -- the module's ONE place for "this page", "am I the writer", "ask the writer", "read a setting", "hear the socket",
   "queue a write", "delete a key", "keep my hooks" and "run at a start phase". Built in cleanup C6 (2026-11-30) as the single point;
   since stage 3 of the sync migration (2026-11-30, Data/dev-shared/sync-primitives.md §12) the multi-client parts are a thin adapter over
   the vendored moinen-sync library (scripts/shared/sync/, never edited here: dev-shared/moinen-sync/sync.mjs):
     page      S1: this page's identity and the ONE acting page of this user (the library's PageElection over the module socket).
     role      S2: isWriter() = the active GM's ACTING page (no longer every tab of that GM: IPU-1 step 2); duty() for work a new writer
               catches up on.
     rpc       S3: a request to the writer over CONFIG.queries (replaces the four relays' own request / answer messages: IPU-6).
   The rest (settings, the raw socket listener, the write queue and the deletion, scope, atPhase) is the C6 code, unchanged.

   ALL PAGES OF A TABLE MUST RUN THE SAME VERSION of this module: the requests travel as user queries now (old pages do not answer them)
   and the pages of one user talk the library's page protocol on the module socket. Reload every client after an update.

   Foundry vs node: in Foundry (a real socket.io socket: game.socket.io) the library is built with sync() at init (module.js calls
   syncLib(): this file registers nothing at load). In the node checks (a
   fake or no game) every page is alone (always acting), nothing touches the fake socket or the fake Hooks, and queries go straight to
   CONFIG.queries of this very process (tests call the handlers with { user } themselves). Reads Foundry's globals only when called. */
import { MOD } from "./util.mjs";
import { sync, createPage, createModule } from "./shared/sync/index.mjs";

/** the roles this module asks for; every one is the active GM (one queue per role at the writer, as each relay had its own) */
const ROLES = Object.freeze(["activeGM", "tactics", "log", "session", "base"]);
const inFoundry = () => { const g = globalThis.game; return !!g?.socket?.io && typeof g.modules?.get === "function"; };

let lib = null, nodeActing = null;
/** the library's handles for this module (built once; in Foundry at init, see the bottom of this file) */
export function syncLib() {
  if (lib) return lib;
  if (inFoundry()) lib = sync(MOD);
  else {
    const io = nodeIO();
    const pg = createPage(io, { channel: null });
    // node checks: a test may make this page "not acting" (_nodeActing) to see what a sibling tab does
    const acting = () => (nodeActing === null ? true : nodeActing);
    Object.assign(pg, { acting: async () => acting(), actingNow: acting, confirm: async () => acting() });
    lib = createModule({ io, page: pg, ns: MOD, tickMs: 0 });
  }
  for (const r of ROLES) if (!lib.role.has(r)) lib.role.define(r, "activeGM");
  return lib;
}
/** node checks only: null = alone and acting (the default); false = this page is a non-acting sibling; true = acting */
export function _nodeActing(v) { nodeActing = v === null || v === undefined ? null : !!v; try { lib?.role.refresh(); } catch { /* not built */ } }

/** the io of a node check: the fake game's users and user, CONFIG.queries, no socket, no hooks */
function nodeIO() {
  const g = () => globalThis.game;
  return {
    get userId() { return g()?.user?.id ?? g()?.userId ?? null; },
    now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t),
    randomID: (n = 16) => { let s = ""; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); },
    serverNow: () => Date.now(), mono: () => globalThis.performance?.now?.() ?? Date.now(), online: () => true, sceneId: () => null,
    deletion: () => docWrite.deletion(),
    users: () => { const u = g()?.users; try { return !u ? [] : u.contents ? [...u.contents] : typeof u.values === "function" ? [...u.values()] : [...u]; } catch { return []; } },
    user: (id) => { try { return g()?.users?.get?.(id) ?? null; } catch { return null; } },
    socket: null, hooks: null, session: null, trace: null,
    registerQuery: (name, fn) => { const C = (globalThis.CONFIG ??= {}); (C.queries ??= {})[name] = fn; },
    query: async (userId, name, data, opts) => {
      const u = g()?.users?.get?.(userId);
      if (!u?.active) throw new Error(`User [${userId}] is not active`);
      if (typeof u.query === "function") return u.query(name, data, opts);
      throw new Error("timeout");      // a fake user nobody answers for
    }
  };
}

/* ------------------------------------------------------------------ S1 page */
/** page: this page load (S1). id (the library's randomID(16)); acting() / actingNow(): the one acting page of this user (in doubt, during the
    library's settle window of 1.5 s after load, actingNow() is false: do nothing, a duty catches up); confirm(): still acting, checked with a
    round trip to the sibling pages right now (the fence before a write that must not happen twice, D20); onChange(fn); mark(options) /
    isOwn(options): tag a document operation with this page (msPage) and know its echo. */
export const page = Object.freeze({
  get id() { return syncLib().page.id; },
  acting: () => syncLib().page.acting(),
  actingNow: () => { try { return syncLib().page.actingNow(); } catch { return false; } },
  confirm: () => syncLib().page.confirm(),
  stale: () => { try { return !!syncLib().page.stale?.(); } catch { return false; } },
  onChange: (fn) => syncLib().page.onChange(fn),
  mark: (options = {}) => syncLib().page.mark(options),
  isOwn: (options) => { try { return syncLib().page.isOwn(options); } catch { return false; } }
});

/* ------------------------------------------------------------------ S2 role: the writer and the staff */
/** role.isWriter(): this page is the active GM's ACTING page (stage 3, IPU-1 step 2: the C6 copy said yes on every tab of that GM).
    false when there is no game yet. role.onWriterChange(fn): fn({ userId, mine }) when the writer or "this page writes" changed; off().
    role.duty(name, { run, catchUp }): the library's S2 duty on one of ROLES (catchUp runs on the page that BECOMES the writer).
    role.isStaff(user): a GM or an assistant GM (false for no user). */
export const role = Object.freeze({
  isWriter() { try { return !!game.user?.isGM && game.users.activeGM?.id === game.user.id && page.actingNow(); } catch { return false; } },
  onWriterChange(fn) { return syncLib().role.onChange("activeGM", fn); },
  duty(name, spec) { return syncLib().role.duty(name, spec); },
  isStaff(u) { return !!u && (u.isGM === true || u.hasRole?.(CONST.USER_ROLES.ASSISTANT) === true); }
});

/* ------------------------------------------------------------------ S3 rpc: ask the writer */
/** rpc.handle(name, fn, opts) / rpc.ask(name, data, opts): the library's S3 under the query name "<module id>.<name>" (opts.role: one of
    ROLES). Errors are plain codes (Error#message): notPermitted, notWriter, noWriter, timeout, otherTab, interrupted, badRequest, ... */
export const rpc = Object.freeze({
  handle: (name, fn, opts) => syncLib().rpc.handle(name, fn, opts),
  ask: (name, data, opts) => syncLib().rpc.ask(name, data, opts),
  code: (e) => String(e?.message ?? e ?? "")
});

/* ------------------------------------------------------------------ S9 settings: one read, one watch */
const WORLD_HOOKS = Object.freeze(["createSetting", "updateSetting", "deleteSetting"]);
const split = (key) => { const s = String(key), i = s.indexOf("."); return [s.slice(0, i), s.slice(i + 1)]; };
/** settings.get("namespace.name", fallback): game.settings.get, or `fallback` when it throws (before init, not registered). A value
    that is undefined stays undefined (the copies returned the fallback only on a throw).
    migration: S9 settings.get also gives the fallback for undefined.
    settings.watch(keys, fn, {on}): fn(setting, ...hookArgs) on Foundry's Setting document hooks for one of `keys` (an array of full keys,
    or one prefix string ending in "*"). `on` = the hooks listened to: all three by default (a first change from the default CREATES the
    world Setting document and a reset deletes it), ["updateSetting"] where an area listened to that one only. Returns off().
    migration: S9 settings.watch(keys, fn) (also client settings and other tabs; fn(key, value, info)). */
export const settings = Object.freeze({
  get(key, fallback) { const [ns, name] = split(key); try { return game.settings.get(ns, name); } catch { return fallback; } },
  watch(keys, fn, { on = WORLD_HOOKS } = {}) {
    const one = typeof keys === "string";
    const prefix = one && keys.endsWith("*") ? keys.slice(0, -1) : null;
    const set = one ? null : new Set(keys);
    const hit = (k) => (prefix != null ? k.startsWith(prefix) : one ? k === keys : set.has(k));
    const handler = (s, ...rest) => { if (hit(String(s?.key ?? ""))) return fn(s, ...rest); };
    const ids = on.map((h) => [h, Hooks.on(h, handler)]);
    return () => { for (const [h, id] of ids.splice(0)) { try { Hooks.off(h, id); } catch { /* gone */ } } };
  },
  /** settings.memo(keys) -> read(key, fallback): settings.get of the full keys `keys` through a cache, for readers that run on every frame
      (stall audit 2026-12-03: game.settings.get finds a world Setting by a linear search over all of them and builds a new Setting document
      each time the value is the default; the token animations read three of them on every drawing). An entry is dropped when a Setting of
      its key is created, updated or deleted (watch) or a client setting of it changes (clientSettingChanged); read.drop() drops them all
      (a setting's own onChange runs BEFORE those hooks: an onChange that reads must drop first); read.off() stops watching. A read that
      throws (not registered yet) gives `fallback` and is not kept. The value is the one game.settings.get gave: the same object on every
      read until a change, never mutate it. */
  memo(keys) {
    const cache = new Map(), list = [...keys];
    const offWatch = settings.watch(list, (s) => cache.delete(String(s?.key ?? "")));
    const onClient = (key) => { cache.delete(String(key ?? "")); };
    const clientId = Hooks.on("clientSettingChanged", onClient);
    const read = (key, fallback) => {
      if (cache.has(key)) return cache.get(key);
      const [ns, name] = split(key);
      let v;
      try { v = game.settings.get(ns, name); } catch { return fallback; }
      if (list.includes(key)) cache.set(key, v);
      return v;
    };
    read.drop = () => cache.clear();
    read.off = () => { offWatch(); try { Hooks.off("clientSettingChanged", clientId); } catch { /* gone */ } cache.clear(); };
    return read;
  }
});
/** setting(name, fallback) = settings.get(`${MOD}.${name}`, fallback): this module's own settings. */
export const setting = (name, fallback) => settings.get(`${MOD}.${name}`, fallback);

/* ------------------------------------------------------------------ S4 bus: one listener on the module's socket */
const routes = new WeakMap();   // game.socket -> [handler] (node checks swap the whole `game` between seats: one route per socket object)
/** bus.on(handler): handler(msg, senderId) for every message on `module.<id>`, through ONE game.socket.on of the module. Each handler
    keeps its own kinds and its own trust in the sender, as before. Handlers run in the order they were added; a handler that throws
    stops the ones after it for that message, exactly as separate listeners did (the socket's emitter runs them in one loop). No socket
    (a node check without one): nothing is added, returns false.
    migration: S4 bus.on(type, fn, {from}) with the {t, page, boot, body} envelope (protocol change: ZM, with the relays, IPU-6). */
export const bus = Object.freeze({
  channel: `module.${MOD}`,
  on(handler) {
    const sock = globalThis.game?.socket;
    if (typeof sock?.on !== "function" || typeof handler !== "function") return false;
    let list = routes.get(sock);
    if (!list) {
      list = [];
      routes.set(sock, list);
      sock.on(`module.${MOD}`, (msg, senderId) => { for (const h of [...list]) h(msg, senderId); });
    }
    list.push(handler);
    return true;
  }
});

/* ------------------------------------------------------------------ S5 docWrite: the write queue and the deletion */
/** docWrite.queue(): a new queue of this client's jobs, one at a time, in two lanes: staff work (default) always before queued player
    work ({ low: true }), so a flooding player cannot delay the GM. q(fn, {low}) -> Promise of fn's result; an error never breaks the chain.
    (One queue per area: the session and the tactics stores each make their own.)
    migration: S5 docWrite.queue(doc) is per document and builds the change when its turn comes (R3-77); the lanes stay local.
    docWrite.hasDeletion(): this Foundry has the ForcedDeletion operator (v14).
    docWrite.deletion(): Foundry v14's ForcedDeletion operator (create()), null where it does not exist (v13).
    docWrite.del(parent, key): the update entry that removes `parent.key`: { "parent.key": ForcedDeletion } on v14, { "parent.-=key": null } on v13.
    migration: S5 del() / patch(). */
const forcedDeletion = () => globalThis.foundry?.data?.operators?.ForcedDeletion;
export const docWrite = Object.freeze({
  queue() {
    const lanes = { hi: [], lo: [] };
    let pumping = false;
    async function pump() {
      if (pumping) return;
      pumping = true;
      try {
        for (;;) {
          const job = lanes.hi.shift() ?? lanes.lo.shift();
          if (!job) break;
          try { job.res(await job.fn()); } catch (e) { job.rej(e); }
        }
      } finally { pumping = false; }
    }
    return (fn, { low = false } = {}) => new Promise((res, rej) => { (low ? lanes.lo : lanes.hi).push({ fn, res, rej }); pump(); });
  },
  hasDeletion() { return !!forcedDeletion(); },
  deletion() { const FD = forcedDeletion(); return FD ? (typeof FD.create === "function" ? FD.create() : new FD()) : null; },
  del(parent, key) { return forcedDeletion() ? { [`${parent}.${key}`]: docWrite.deletion() } : { [`${parent}.-=${key}`]: null }; }
});

/* ------------------------------------------------------------------ S7 lease */
/** lease(doc, path, opts): the library's S7 lease (claim / renew / release / check / held / fence) on a document path. doc: a Document, a UUID or
    any {read(), update(changes, options)} (node checks pass such a handle: the node io has no document lookup). IPU-5: the chargen per-hero lock. */
export const lease = (doc, path, opts) => syncLib().lease(doc, path, opts);

/* ------------------------------------------------------------------ S10 scope: an area's hooks, taken off together */
/** scope(name): sc.on(hook, fn) -> Foundry's hook id (Hooks.on, fn as given); sc.listen(target, event, fn, options); sc.add(offFn);
    sc.size (how many are on); sc.dispose() takes them all off (last in, first out; an error in one never stops the rest) and leaves
    the scope empty and usable again (an area's stop() then start()).
    migration: S10 scope (a disposed scope stays dead: make a new one per start; its on() wraps fn so a late call after dispose is dropped). */
export function scope(name = "scope") {
  const undo = [];
  return {
    name,
    get size() { return undo.length; },
    add(off) { if (typeof off === "function") undo.push(off); return off; },
    on(hook, fn) { const id = Hooks.on(hook, fn); undo.push(() => Hooks.off(hook, id)); return id; },
    listen(target, ev, fn, opts) { target.addEventListener(ev, fn, opts); undo.push(() => target.removeEventListener(ev, fn, opts)); },
    dispose() { for (const off of undo.splice(0).reverse()) { try { off(); } catch { /* the rest still goes */ } } }
  };
}

/** atPhase(phases) -> run(name, fn): fn now when Foundry already passed the phase `name` (the loader recorded it in `phases`), else on
    Hooks.once(name). The phase runner every area's start() carried (cleanup C6, IPU-18). */
export const atPhase = (phases = {}) => (name, fn) => { if (phases[name]) fn(); else Hooks.once(name, fn); };
