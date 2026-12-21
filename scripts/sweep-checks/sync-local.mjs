// node scripts/sweep-checks/sync-local.mjs -- cleanup C6 (2026-11-30): the module's single points (scripts/sync-local.mjs, the C6 part of
// scripts/util.mjs, scripts/loader.mjs) do what the copies they replaced did. A fake Foundry: what is proved is the helpers' own logic,
// not Foundry's (hooks, sockets and settings stay unverified until a live session).
import { MOD, subscribers } from "../util.mjs";
import { page, role, settings, setting, bus, docWrite, scope, atPhase } from "../sync-local.mjs";
import { AREAS, loadAreas } from "../loader.mjs";

let n = 0, f = 0;
const ck = (what, cond) => { n++; if (!cond) { f++; console.log(`FAIL ${what}`); } };
const eqj = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* a fake Hooks with ids and once */
const hooks = {}; let hid = 0;
globalThis.Hooks = {
  on: (k, fn) => { (hooks[k] ??= []).push({ id: ++hid, fn }); return hid; },
  once: (k, fn) => { (hooks[k] ??= []).push({ id: ++hid, fn, once: true }); return hid; },
  off: (k, id) => { hooks[k] = (hooks[k] ?? []).filter((h) => h.id !== id && h.fn !== id); },
  callAll: (k, ...a) => { for (const h of [...(hooks[k] ?? [])]) { if (h.once) Hooks.off(k, h.id); h.fn(...a); } }
};
const count = (k) => (hooks[k] ?? []).length;

/* S1 page */
ck("page.id is one 16-character id (stage 3: the moinen-sync page's randomID), stable, frozen", /^[0-9A-Za-z]{16}$/.test(page.id) && page.id === page.id && Object.isFrozen(page));

/* S2 role */
ck("role.isWriter: no game -> false", role.isWriter() === false);
globalThis.CONST = { USER_ROLES: { ASSISTANT: 3 } };
const gm1 = { id: "g1", isGM: true }, gm2 = { id: "g2", isGM: true }, pl = { id: "p1", isGM: false, hasRole: (r) => r <= 1 }, asst = { id: "a1", isGM: false, hasRole: (r) => r <= 3 };
globalThis.game = { user: gm1, users: { activeGM: gm1 } };
ck("role.isWriter: the active GM's client", role.isWriter() === true);
game.users.activeGM = gm2;
ck("role.isWriter: another GM is active -> false", role.isWriter() === false);
game.user = pl; game.users.activeGM = null;
ck("role.isWriter: a player, no GM -> false", role.isWriter() === false);
game.users = undefined;
ck("role.isWriter: game.users missing -> false, no throw", role.isWriter() === false);
ck("role.isStaff: GM, assistant yes; player, nothing no", role.isStaff(gm1) && role.isStaff(asst) && !role.isStaff(pl) && !role.isStaff(null) && !role.isStaff(undefined) && !role.isStaff({ isGM: false }));

/* S9 settings */
const store = { [`${MOD}.a`]: 1, [`${MOD}.u`]: undefined, "core.photosensitiveMode": true };
game.settings = { get: (ns, k) => { const key = `${ns}.${k}`; if (!(key in store)) throw new Error(`not registered ${key}`); return store[key]; } };
ck("settings.get: the stored value", settings.get(`${MOD}.a`, 9) === 1 && settings.get("core.photosensitiveMode", false) === true);
ck("settings.get: a throw gives the fallback", settings.get(`${MOD}.missing`, 7) === 7 && settings.get(`${MOD}.missing`) === undefined);
ck("settings.get: an undefined value stays undefined (as the copies did)", settings.get(`${MOD}.u`, 5) === undefined);
ck("setting(name, fallback): this module's own", setting("a", 0) === 1 && setting("missing", "x") === "x");
delete game.settings;
ck("settings.get: no game.settings at all -> fallback", settings.get(`${MOD}.a`, 3) === 3);
{
  const seen = [];
  const off1 = settings.watch(`${MOD}.log*`, (s) => seen.push(`p:${s.key}`), { on: ["updateSetting"] });
  const off2 = settings.watch([`${MOD}.x`, `${MOD}.y`], (s, ch) => seen.push(`a:${s.key}:${ch}`));
  const off3 = settings.watch(`${MOD}.z`, (s) => seen.push(`s:${s.key}`));
  ck("settings.watch: default = create, update and delete; one hook per name", count("createSetting") === 2 && count("updateSetting") === 3 && count("deleteSetting") === 2);
  Hooks.callAll("updateSetting", { key: `${MOD}.logRead` }, "c1"); Hooks.callAll("createSetting", { key: `${MOD}.logRead` }, "c2");
  Hooks.callAll("createSetting", { key: `${MOD}.x` }, "c3"); Hooks.callAll("deleteSetting", { key: `${MOD}.y` }, "c4"); Hooks.callAll("updateSetting", { key: `${MOD}.w` }, "c5");
  Hooks.callAll("updateSetting", { key: `${MOD}.z` }); Hooks.callAll("updateSetting", { key: `${MOD}.zz` }); Hooks.callAll("updateSetting", null);
  ck("settings.watch: prefix, list and one key; the hook's own arguments passed on; others ignored", eqj(seen, ["p:invincible-plus-ultra.logRead", "a:invincible-plus-ultra.x:c3", "a:invincible-plus-ultra.y:c4", "s:invincible-plus-ultra.z"]));
  off1(); off2(); off3(); off1();
  ck("settings.watch: off() takes every hook off (twice is harmless)", count("createSetting") + count("updateSetting") + count("deleteSetting") === 0);
}

/* S4 bus */
{
  ck("bus.on: no socket -> false, nothing added", bus.on(() => {}) === false && bus.channel === `module.${MOD}`);
  const listeners = [];
  const sock = { on: (ch, fn) => listeners.push({ ch, fn }) };
  game.socket = sock;
  const got = [];
  ck("bus.on: a handler is added", bus.on((m, s) => got.push(`1:${m.k}:${s}`)) === true);
  bus.on((m, s) => got.push(`2:${m.k}:${s}`));
  ck("bus.on: ONE socket listener for the module, on its channel", listeners.length === 1 && listeners[0].ch === `module.${MOD}`);
  listeners[0].fn({ k: "a" }, "u1");
  ck("bus.on: every handler hears every message, in the order added, with the server's sender id", eqj(got, ["1:a:u1", "2:a:u1"]));
  const other = []; const sock2 = { on: (ch, fn) => other.push(fn) };
  game.socket = sock2; const got2 = []; bus.on((m) => got2.push(m.k));
  other[0]({ k: "b" }, "u2");
  ck("bus.on: another socket object (a node seat) gets its own listener and its own handlers", other.length === 1 && eqj(got2, ["b"]) && got.length === 2);
  game.socket = sock; got.length = 0;
  bus.on(() => { throw new Error("boom"); }); bus.on((m) => got.push(`4:${m.k}`));
  let threw = false; try { listeners[0].fn({ k: "c" }, "u1"); } catch { threw = true; }
  ck("bus.on: a throwing handler stops the later ones for that message, as separate listeners on one emitter did", threw && eqj(got, ["1:c:u1", "2:c:u1"]));
  delete game.socket;
}

/* S5 docWrite */
{
  const q = docWrite.queue(), order = [];
  let release; const gate = new Promise((r) => { release = r; });
  const a = q(async () => { await gate; order.push("hi1"); return 1; });
  const b = q(async () => { order.push("lo1"); return 2; }, { low: true });
  const c = q(async () => { order.push("hi2"); throw new Error("x"); });
  const d = q(async () => { order.push("hi3"); return 4; });
  release();
  const res = await Promise.allSettled([a, b, c, d]);
  ck("docWrite.queue: one at a time, staff lane first, an error rejects only its own job", eqj(order, ["hi1", "hi2", "hi3", "lo1"]) && res[0].value === 1 && res[1].value === 2 && res[2].status === "rejected" && res[3].value === 4);
  const q2 = docWrite.queue();
  ck("docWrite.queue: each call is a queue of its own", q2 !== q && await q2(() => "own") === "own");
  ck("docWrite: no ForcedDeletion (v13 / node): the legacy key", docWrite.hasDeletion() === false && docWrite.deletion() === null && eqj(docWrite.del("flags.m", "k"), { "flags.m.-=k": null }));
  class FD { static create() { return new FD(); } }
  globalThis.foundry = { data: { operators: { ForcedDeletion: FD } } };
  const d1 = docWrite.del("flags.m", "k");
  ck("docWrite: v14: the operator under the plain key", docWrite.hasDeletion() === true && docWrite.deletion() instanceof FD && Object.keys(d1).join() === "flags.m.k" && d1["flags.m.k"] instanceof FD);
  class FD2 {}
  foundry.data.operators.ForcedDeletion = FD2;
  ck("docWrite: an operator class without create() is constructed", docWrite.deletion() instanceof FD2);
  delete globalThis.foundry;
}

/* S10 scope */
{
  const sc = scope("t"), offs = [];
  const id = sc.on("hk", () => {});
  sc.add(() => offs.push("a")); sc.add(() => { throw new Error("x"); }); sc.add(() => offs.push("c")); sc.add("not a function");
  const el = { l: [], addEventListener(ev, fn, o) { this.l.push([ev, fn, o]); }, removeEventListener(ev, fn, o) { this.l = this.l.filter((x) => x[1] !== fn); } };
  sc.listen(el, "resize", () => {}, true);
  ck("scope: on() gives the hook id; size counts what is on", typeof id === "number" && count("hk") === 1 && sc.size === 5 && el.l.length === 1);
  sc.dispose();
  ck("scope: dispose takes all off, last in first out, past an error", count("hk") === 0 && el.l.length === 0 && eqj(offs, ["c", "a"]) && sc.size === 0);
  sc.on("hk", () => {});
  ck("scope: usable again after dispose (stop() then start())", count("hk") === 1 && sc.size === 1);
  sc.dispose();
}

/* atPhase */
{
  const ran = [];
  const run = atPhase({ init: true, ready: false });
  run("init", () => ran.push("init")); run("ready", () => ran.push("ready"));
  ck("atPhase: a passed phase runs at once, the other waits for its hook", eqj(ran, ["init"]) && count("ready") === 1);
  Hooks.callAll("ready");
  ck("atPhase: ... once", eqj(ran, ["init", "ready"]) && count("ready") === 0);
}

/* subscribers (util.mjs) */
{
  const warn = console.warn; const warned = []; console.warn = (...a) => warned.push(a[0]);
  const s = subscribers("t failed", { check: true }), got = [];
  ck("subscribers check: a non-function adds nothing", typeof s.subscribe(null) === "function" && s.size === 0);
  let off2;
  s.subscribe((x) => { got.push(`1:${x}`); off2(); }); off2 = s.subscribe((x) => got.push(`2:${x}`)); s.subscribe(() => { throw new Error("x"); });
  s.emit("a");
  ck("subscribers (copy): a listener removed during an emit is still called that time; an error is one warning and the rest go on", eqj(got, ["1:a", "2:a"]) && warned.includes(`${MOD} | t failed`));
  const l = subscribers("live", { live: true }), got2 = []; let offB;
  l.subscribe(() => { got2.push("A"); offB(); }); offB = l.subscribe(() => got2.push("B"));
  l.emit();
  const u = subscribers("u"); u.subscribe(42);
  ck("subscribers live: a listener removed during an emit is not called; without check a non-function is kept (and warns when called)", eqj(got2, ["A"]) && u.size === 1);
  console.warn = warn;
}

/* loader.mjs */
{
  const want = ["./i18n/system-texts.mjs", "./i18n/item-names.mjs", "./splash/main.mjs", "./challenges/main.mjs", "./hotpan-quiet.mjs", "./combat/main.mjs", "./kit.mjs", "./rolldialog.mjs", "./fontoption.mjs", "./tokenhalo/main.mjs", "./tokenreact/main.mjs", "./tokenanim/main.mjs", "./gore/main.mjs", "./gore/splatter.mjs", "./sheet-splatter.mjs", "./sheet-sounds.mjs", "./table/main.mjs", "./party/main.mjs", "./turn/main.mjs", "./diceeffects/main.mjs", "./slash/main.mjs", "./chargen/tables.mjs", "./chargen/apply.mjs", "./chargen/main.mjs", "./base/main.mjs", "./log/main.mjs", "./session/main.mjs", "./tactics/main.mjs", "./stats/main.mjs", "./injury-keys.mjs", "./mcp.mjs"];
  ck("loader: the areas in module.js's old order", eqj(AREAS.map((a) => a.path), want));
  const plain = AREAS.filter((a) => !a.phases).map((a) => `${a.path}:${a.call}`);
  ck("loader: init for the two language areas, start() without phases for the kit, the roll dialog and the two chargen data files", eqj(plain, ["./i18n/system-texts.mjs:init", "./i18n/item-names.mjs:init", "./kit.mjs:start", "./rolldialog.mjs:start", "./chargen/tables.mjs:start", "./chargen/apply.mjs:start", "./mcp.mjs:start"]));
  const { existsSync } = await import("node:fs");
  ck("loader: every area's file exists", AREAS.every((a) => existsSync(new URL(`../${a.path.slice(2)}`, import.meta.url))));
  const asked = [], calls = [], warned = [];
  const warn = console.warn; console.warn = (...a) => warned.push(a[0]);
  const phases = { init: true, setup: false, ready: false };
  loadAreas(phases, { load: (p) => { asked.push(p); if (p === "./kit.mjs") return Promise.reject(new Error("load")); return Promise.resolve({ start: (ph) => { calls.push([p, ph]); if (p === "./gore/main.mjs") throw new Error("start"); }, init: () => calls.push([p, "init"]) }); } });
  phases.setup = true;
  ck("loader: every import starts at once, in order", eqj(asked, want));
  await new Promise((r) => setTimeout(r, 0));
  console.warn = warn;
  const splash = calls.find((c) => c[0] === "./splash/main.mjs")?.[1];
  ck("loader: a phases area gets a copy of the phases taken when its import is done", eqj(splash, { init: true, setup: true, ready: false }) && splash !== phases);
  ck("loader: a plain area is called with nothing", calls.find((c) => c[0] === "./rolldialog.mjs")?.[1] === undefined && calls.find((c) => c[0] === "./i18n/system-texts.mjs")?.[1] === "init");
  ck("loader: a failed import or start is one warning each, the others still run", eqj(warned, [`${MOD} | shared kit not loaded (tooltips keep Foundry's default look, everything else is unaffected)`, `${MOD} | blood not loaded (everything else is unaffected)`]) && calls.length === want.length - 1);
}

console.log(`sweep sync-local: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
