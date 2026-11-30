/* scripts/sync-local.mjs -- cleanup C6 (2026-11-30): the module's ONE place for "am I the writer", "read a setting", "hear the socket",
   "queue a write", "delete a key", "keep my hooks", "run at a start phase" and "this page's id". Every area asks here instead of carrying its own copy.

   The names and shapes follow the moinen-sync primitives (Data/dev-shared/sync-primitives.md §4: S1 page, S2 role, S4 bus, S5 docWrite,
   S9 settings, S10 scope), so the migration (stage M2) swaps THIS file for the vendored library and the callers stay. What each export does
   TODAY is exactly what the copies it replaced did: no protocol change, no new behaviour. The differences to the library are listed per
   export ("migration:"); they are behaviour changes (ZM) and belong to the migration, not to the cleanup.

   Reads Foundry's globals only when called (never at import), so node checks load it with or without a fake `game`. */
import { MOD } from "./util.mjs";

/* ------------------------------------------------------------------ S1 page: this page's id */
/** page.id: one random id per page load (8 base-36 characters), the id every area used to draw for itself (base relay request ids,
    the tactics lead lease, the session award claims, the camera's operation tag, the scribe's tab election).
    migration: page.id of S1 (randomID(16)); page.acting() replaces the two BroadcastChannel elections and tabLock (IPU-4, ZM). */
export const page = Object.freeze({ id: Math.random().toString(36).slice(2, 10) });

/* ------------------------------------------------------------------ S2 role: the writer and the staff */
/** role.isWriter(): this client is the active GM (Foundry's game.users.activeGM), on EVERY tab of that GM, as all seven copies did.
    false when there is no game yet.
    migration: role.isMine("activeGM") of S2 (one acting page of the active GM, IPU-1 step 2: ZM, stats/base/session write from one tab).
    role.isStaff(user): a GM or an assistant GM (false for no user). */
export const role = Object.freeze({
  isWriter() { try { return !!game.user?.isGM && game.users.activeGM?.id === game.user.id; } catch { return false; } },
  isStaff(u) { return !!u && (u.isGM === true || u.hasRole?.(CONST.USER_ROLES.ASSISTANT) === true); }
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
