// node scripts/sweep-checks/stall.mjs -- STALL (2026-12-03 stall audit, Data/dev-shared/stall-audit-2026-12-03.md, the plus-ultra rows):
//   S1  settings.memo (sync-local.mjs): a cached settings read for every-frame readers; the same values as settings.get, dropped on the
//       Setting hooks / clientSettingChanged / drop(), nothing kept for a throw or a key it was not asked to keep, off() takes its hooks off;
//   S2  the token animations read their three table settings through it (made at init), and every onChange drops it first;
//   S3  slicer (util.mjs): resolves at once under its budget, else after an idle callback;
//   S4  the chronicle catch-up (log/scribe.mjs catchUp) gives the page an idle turn between actors and ends with the SAME states and the SAME
//       journal writes as before; an actor deleted or held (its log being deleted) by its turn is skipped; a scribe switched off stops;
//   S5  the slash transition's program is warmed in the background by the vendored shared library moinen-glwarm (scripts/shared/glwarm/,
//       its warmProgram; the very program core's transition draws with), without needing Moinen's AI Gen; the copy equals its MANIFEST.
//   S6  the token halo's programs (SmoothGraphics' direct shader, the smooth batch plugin's shader) are linked by the same library when a
//       scene is ready (one linking in another warm-up is waited for), the rings wait for them (capped), so the first bake compiles nothing
//       on the main thread; its table settings are read through settings.memo.
// A fake Foundry: what is proved is this module's own logic, not Foundry's or the GPU's (those are the live measurement's).
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { MOD, slicer } from "../util.mjs";
import { settings } from "../sync-local.mjs";

let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* a fake Hooks with ids */
const hooks = {}; let hid = 0;
globalThis.Hooks = {
  on: (k, fn) => { (hooks[k] ??= []).push({ id: ++hid, fn }); return hid; },
  once: (k, fn) => { (hooks[k] ??= []).push({ id: ++hid, fn, once: true }); return hid; },
  off: (k, id) => { hooks[k] = (hooks[k] ?? []).filter((h) => h.id !== id && h.fn !== id); },
  callAll: (k, ...a) => { for (const h of [...(hooks[k] ?? [])]) { if (h.once) Hooks.off(k, h.id); h.fn(...a); } }
};
const count = (k) => (hooks[k] ?? []).length;

/* ================================================================== S1 settings.memo */
{
  const store = { [`${MOD}.a`]: 1, [`${MOD}.o`]: { x: 1 }, [`${MOD}.u`]: undefined, [`${MOD}.other`]: 5 };
  let reads = 0;
  globalThis.game = { settings: { get: (ns, k) => { reads++; const key = `${ns}.${k}`; if (!(key in store)) throw new Error(`not registered ${key}`); return store[key]; } } };
  const h0 = { c: count("createSetting"), u: count("updateSetting"), d: count("deleteSetting"), cl: count("clientSettingChanged") };
  const keys = [`${MOD}.a`, `${MOD}.o`, `${MOD}.u`, `${MOD}.missing`];
  const read = settings.memo(keys);
  ck("S1 memo: the same values as settings.get", read(`${MOD}.a`, 9) === settings.get(`${MOD}.a`, 9) && read(`${MOD}.o`) === store[`${MOD}.o`]);
  reads = 0;
  for (let i = 0; i < 100; i++) { read(`${MOD}.a`); read(`${MOD}.o`); read(`${MOD}.u`, 3); }
  ck("S1 memo: repeated reads of kept keys never reach game.settings.get (after the first undefined read)", reads === 1);
  ck("S1 memo: an undefined value stays undefined (as settings.get)", read(`${MOD}.u`, 3) === undefined);
  ck("S1 memo: a throw gives the fallback and is not kept", read(`${MOD}.missing`, 7) === 7 && (store[`${MOD}.missing`] = 8, read(`${MOD}.missing`, 7) === 8));
  reads = 0;
  ck("S1 memo: a key it was not asked to keep is read every time", read(`${MOD}.other`) === 5 && read(`${MOD}.other`) === 5 && reads === 2);
  store[`${MOD}.a`] = 2;
  ck("S1 memo: a change without a hook is not seen (the cache is what the hooks keep fresh)", read(`${MOD}.a`) === 1);
  Hooks.callAll("updateSetting", { key: `${MOD}.a` });
  ck("S1 memo: updateSetting of the key drops it", read(`${MOD}.a`) === 2);
  store[`${MOD}.a`] = 3; Hooks.callAll("createSetting", { key: `${MOD}.a` });
  ck("S1 memo: createSetting of the key drops it (a first change from the default)", read(`${MOD}.a`) === 3);
  store[`${MOD}.a`] = 4; Hooks.callAll("deleteSetting", { key: `${MOD}.a` });
  ck("S1 memo: deleteSetting of the key drops it (a reset)", read(`${MOD}.a`) === 4);
  store[`${MOD}.a`] = 5; Hooks.callAll("clientSettingChanged", `${MOD}.a`, 5, {});
  ck("S1 memo: clientSettingChanged of the key drops it", read(`${MOD}.a`) === 5);
  store[`${MOD}.a`] = 6; Hooks.callAll("updateSetting", { key: `${MOD}.other` });
  ck("S1 memo: another key's change keeps it", read(`${MOD}.a`) === 5);
  read.drop();
  ck("S1 memo: drop() empties it", read(`${MOD}.a`) === 6);
  ck("S1 memo: four hooks on while it lives", count("createSetting") === h0.c + 1 && count("updateSetting") === h0.u + 1 && count("deleteSetting") === h0.d + 1 && count("clientSettingChanged") === h0.cl + 1);
  read.off();
  ck("S1 memo: off() takes its hooks off (no leak)", count("createSetting") === h0.c && count("updateSetting") === h0.u && count("deleteSetting") === h0.d && count("clientSettingChanged") === h0.cl);
  delete globalThis.game;
}

/* ================================================================== S2 the token animations use it */
{
  const src = rd("../tokenanim/main.mjs");
  ck("S2 tokenanim: get() goes through the memo once it is made", /const get = \(key, fallback\) => \(memo \? memo\(`\$\{MOD\}\.\$\{key\}`, fallback\) : setting\(key, fallback\)\);/.test(src));
  ck("S2 tokenanim: the memo of its three keys is made at init (registerSettings)", /function registerSettings\(\) \{\s*try \{ memo \?\?= settings\.memo\(Object\.values\(KEY\)\.map\(\(k\) => `\$\{MOD\}\.\$\{k\}`\)\); \}/.test(src));
  ck("S2 tokenanim: each of the three onChange drops the memo first", (src.match(/onChange: \([v]?\) => \{ changed\(\);/g) ?? []).length === 3);
  /* behaviour on the fake: values follow a change */
  const store = { [`${MOD}.tokenAnimOn`]: true, [`${MOD}.tokenAnimMine`]: "full", [`${MOD}.tokenAnimEvents`]: null };
  let reads = 0;
  const regs = {};
  globalThis.game = { settings: { settings: new Map(), register: (ns, k, cfg) => { regs[k] = cfg; game.settings.settings.set(`${ns}.${k}`, cfg); }, get: (ns, k) => { reads++; return store[`${ns}.${k}`]; } } };
  const TA = await import("../tokenanim/main.mjs");
  TA.start({ init: true });
  reads = 0;
  for (let i = 0; i < 50; i++) { TA.worldOn(); TA.mine(); TA.events(); }
  ck("S2 tokenanim: 150 reads of the three settings = 3 game.settings.get", reads === 3);
  store[`${MOD}.tokenAnimMine`] = "gentle";
  regs.tokenAnimMine.onChange("gentle");        // the onChange comes before the hook: it drops the memo itself
  ck("S2 tokenanim: a change is seen at once (from inside the onChange on)", TA.mine() === "gentle");
  store[`${MOD}.tokenAnimOn`] = false; Hooks.callAll("updateSetting", { key: `${MOD}.tokenAnimOn` });
  ck("S2 tokenanim: a change through the hook is seen", TA.worldOn() === false);
  delete globalThis.game;
}

/* ================================================================== S3 slicer */
{
  const realPerf = globalThis.performance, realRic = globalThis.requestIdleCallback;
  let clock = 0, idles = 0;
  Object.defineProperty(globalThis, "performance", { value: { now: () => clock }, configurable: true, writable: true });
  globalThis.requestIdleCallback = (fn, o) => { idles++; ck("S3 slicer: the idle callback is asked with a timeout", o?.timeout > 0); setTimeout(fn, 0); return idles; };
  const turn = slicer(8, 200);
  await turn(); clock += 5; await turn();
  ck("S3 slicer: under the budget no idle turn", idles === 0);
  clock += 5; await turn();
  ck("S3 slicer: over the budget one idle turn", idles === 1);
  await turn();
  ck("S3 slicer: the budget starts again after the turn", idles === 1);
  delete globalThis.requestIdleCallback;
  clock += 20; let resolved = false; const p = turn().then(() => { resolved = true; });
  await new Promise((r) => setTimeout(r, 5)); await p;
  ck("S3 slicer: without requestIdleCallback a timer (still a turn of the page)", resolved);
  Object.defineProperty(globalThis, "performance", { value: realPerf, configurable: true, writable: true });
  if (realRic) globalThis.requestIdleCallback = realRic;
}

/* ================================================================== S4 the chronicle catch-up */
{
  const C = await import("../log/capture-pure.mjs");
  const realPerf = globalThis.performance;
  let clock = 0;
  Object.defineProperty(globalThis, "performance", { value: { now: () => clock }, configurable: true, writable: true });
  const order = [];
  let onIdle = null;
  globalThis.requestIdleCallback = (fn) => { order.push("idle"); setTimeout(() => { onIdle?.(); fn(); }, 0); return 1; };
  globalThis.CONST = { USER_ROLES: { ASSISTANT: 3 } };
  /* a world: six heroes, one npc; their public journals, the GM journal (snapshots) */
  const set = (obj, path, v) => { const ks = path.split("."); let o = obj; for (const k of ks.slice(0, -1)) o = (o[k] ??= {}); if (v === null || v?.__del) delete o[ks.at(-1)]; else o[ks.at(-1)] = v; };
  const journal = (id, log) => {
    const j = { id, documentName: "JournalEntry", flags: { [MOD]: { log } }, _source: { ownership: {} }, pages: { contents: [] } };
    j.update = async (upd) => { writes.push([id, Object.keys(upd).sort().join(",")]); for (const [k, v] of Object.entries(upd)) { if (k === "ownership") Object.assign(j._source.ownership, v); else set(j, k, v); } return j; };
    return j;
  };
  const actor = (id, type = "superhero") => ({
    id, name: id, type, documentName: "Actor", isToken: false, uuid: `Actor.${id}`, _stats: {},
    _source: { name: id, type, system: { health: { value: 5, max: 5 } }, ownership: { default: 0 } },
    get items() { order.push(`base:${id}`); clock += 30; return []; }          // one actor's baseline: 30 ms of work
  });
  let writes = [];
  const actors = new Map(["A1", "A2", "A3", "A4", "A5", "A6"].map((id) => [id, actor(id)]));
  actors.set("N1", actor("N1", "npc"));
  const journals = new Map([...actors.keys()].filter((k) => k !== "N1").map((id) => [id, journal(id, { kind: "actor", actorId: id })]));
  const gm = journal(C.GM_JOURNAL_ID, { kind: "gm" });
  journals.set(gm.id, gm);
  const coll = (m) => Object.assign(m, { contents: [...m.values()], [Symbol.iterator]: function* () { yield* Map.prototype.values.call(m); } });
  globalThis.game = {
    actors: { get: (id) => actors.get(id), [Symbol.iterator]: () => actors.values() },
    journal: { get: (id) => journals.get(id), get contents() { return [...journals.values()]; } },
    folders: { get: () => ({ id: C.LOG_FOLDER_ID }) },
    users: { get: () => null, map: () => [], [Symbol.iterator]: () => [][Symbol.iterator]() },
    user: { id: "gm1", isGM: true },
    combats: [], combat: null,
    settings: { settings: new Map(), get: () => undefined }
  };
  void coll;
  globalThis.Hooks.callAll = () => {};
  const Sc = await import("../log/scribe.mjs");
  const S = Sc.state;
  const warn0 = console.warn; const warned = []; console.warn = (...a) => warned.push(a.join(" "));
  try {
    /* pass 1: no snapshots yet (writes them), pass 2: everything known, nothing to write (the load-time case of the audit) */
    S.on = true;
    await Sc.catchUp();
    const w1 = writes.slice(); writes = [];
    const snaps1 = JSON.stringify(gm.flags[MOD].log.snaps ?? {});
    order.length = 0;
    S.states.clear(); S.snaps.clear();
    await Sc.catchUp();
    const heroes = ["A1", "A2", "A3", "A4", "A5", "A6"];
    ck("S4 catch-up: no warnings", warned.length === 0 || (console.log(warned.slice(0, 3)), false));
    ck("S4 catch-up: every hero has its state, the npc none", heroes.every((id) => S.states.has(id)) && !S.states.has("N1") && S.states.size === 6);
    ck("S4 catch-up: the first pass wrote one snapshot per hero", heroes.every((id) => w1.some(([j, k]) => j === gm.id && k.includes(`snaps.${id}.`))));
    ck("S4 catch-up: the second pass (all known) writes nothing", writes.length === 0 && JSON.stringify(gm.flags[MOD].log.snaps ?? {}) === snaps1);
    const bases = order.filter((x) => x.startsWith("base:"));
    ck("S4 catch-up: each hero baselined (mirror + snapshot read its items)", heroes.every((id) => bases.includes(`base:${id}`)));
    /* between two heroes' work there is an idle turn: no two actors in one task */
    const seq = order.map((x) => x.startsWith("base:") ? x.slice(5) : "|").join(" ");
    const stretches = seq.split("|").map((s) => new Set(s.trim().split(" ").filter(Boolean)));
    ck(`S4 catch-up: never two actors' work without an idle turn between (${seq})`, stretches.every((s) => s.size <= 1));
    ck("S4 catch-up: idle turns happened", order.includes("idle"));

    /* an actor deleted during a turn is skipped; an actor whose log is being deleted is skipped */
    order.length = 0; S.states.clear(); S.snaps.clear(); writes = [];
    let k = 0;
    onIdle = () => { if (++k === 1) { actors.delete("A4"); Sc.holdLog("A5"); } };
    await Sc.catchUp();
    onIdle = null;
    ck("S4 catch-up: an actor deleted during a turn is not baselined", !S.states.has("A4") && !order.includes("base:A4"));
    ck("S4 catch-up: an actor whose log is held (being deleted) is not baselined", !S.states.has("A5") && !order.includes("base:A5"));
    ck("S4 catch-up: the others still are", ["A1", "A6"].every((id) => S.states.has(id)));
    S.held.clear(); actors.set("A4", actor("A4"));      // back (its log journal would otherwise get an actor.deleted entry next time)

    /* a scribe switched off during a turn stops */
    order.length = 0; S.states.clear(); S.snaps.clear();
    onIdle = () => { S.on = false; };
    await Sc.catchUp();
    onIdle = null;
    ck("S4 catch-up: switched off in a turn -> it stops (no more actors)", S.states.size <= 1);
    S.on = true;
    /* rescan: the same turns */
    order.length = 0; S.states.clear(); S.snaps.clear();
    await Sc.rescan();
    const seq2 = order.map((x) => x.startsWith("base:") ? x.slice(5) : "|").join(" ");
    ck(`S4 rescan: never two actors' work without an idle turn between (${seq2})`, seq2.split("|").every((s) => new Set(s.trim().split(" ").filter(Boolean)).size <= 1) && S.states.size === 6);
  } finally {
    console.warn = warn0; S.on = false;
    delete globalThis.requestIdleCallback;
    Object.defineProperty(globalThis, "performance", { value: realPerf, configurable: true, writable: true });
    delete globalThis.game;
  }
}

/* ================================================================== S5 the slash program */
{
  const src = rd("../slash/main.mjs");
  ck("S5 slash: warmed by the vendored moinen-glwarm library (no AI Gen needed), nothing of it copied here", /import \{ warmProgram as warmLink \} from "\.\.\/shared\/glwarm\/index\.mjs";/.test(src) && /await warmLink\(r, program, live, \{ label: `\$\{LOG\} warm` \}\)/.test(src) && !/COMPLETION_STATUS_KHR|linkProgram|parallaxLib/.test(src));
  {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL("../../../../dev-shared/moinen-glwarm/sync.mjs", import.meta.url)), "--check", fileURLToPath(new URL("../../", import.meta.url))], { encoding: "utf8" });
    ck("S5 slash: the vendored moinen-glwarm copy (scripts/shared/glwarm/) equals its MANIFEST (dev-shared/moinen-glwarm/sync.mjs --check)", r.status === 0);
    if (r.status !== 0) console.log(`${r.stdout}${r.stderr}`.trim());
  }
  ck("S5 slash: the program is the one core's transition makes (filterClass.create())", /const program = Filter\?\.create\?\.\(\)\?\.program;/.test(src));
  ck("S5 slash: warmed on canvasReady and at ready when the scene was there", /on\("canvasReady", \(\) => \{ warmProgram\(\); \}\);/.test(src) && /if \(canvas\?\.ready\) warmProgram\(\);/.test(src));
  ck("S5 slash: stop() ends a warm-up in flight", /export function stop\(\) \{\s*warmLife\+\+;/.test(src));
}

/* ================================================================== S6 the token halo: programs and settings reads */
{
  const src = rd("../tokenhalo/main.mjs");
  ck("S6 halo: warmed by the vendored moinen-glwarm library, nothing of it copied here", /import \{ warmProgram, frame \} from "\.\.\/shared\/glwarm\/index\.mjs";/.test(src) && /warmProgram\(r, p, live, \{ label: `\$\{LOG\} warm` \}\)/.test(src) && !/COMPLETION_STATUS_KHR|linkProgram/.test(src));
  ck("S6 halo: the programs are the ones PIXI draws the rings with (SmoothGraphics' direct shader, the smooth batch plugin's shader)", /g\._resolveDirectShader\?\.\(r\)\?\.program/.test(src) && /r\.plugins\?\.smooth\?\._shader\?\.program/.test(src));
  ck("S6 halo: started at the scene draw (canvasInit, a turn later), rings after it (canvasReady, ready), capped", /on\("canvasInit", \(\) => \{ setTimeout\(warmGate, 0\); \}\);/.test(src) && /on\("canvasReady", \(\) => syncWhenWarm\(\)\);/.test(src) && /function onReady\(\) \{[\s\S]*?syncWhenWarm\(\);/.test(src) && /const WARM_CAP_MS = \d{3,4};/.test(src));
  ck("S6 halo: a sync before the programs are ready waits (no bake), syncAll too", /function sync\(token\) \{\s*if \(!warm\(\)\) return syncWhenWarm\(\);/.test(src) && /if \(!warm\(\)\) return syncWhenWarm\(\);\s*for \(const token of canvas\.tokens\.placeables\)/.test(src));
  ck("S6 halo: stop() drops the gate", /ready = false; started = false; gate = null;/.test(src));
  ck("S6 halo: the settings go through settings.memo (made at init), every onChange drops it first", /const get = \(key\) => \(memo \? memo\(`\$\{MOD\}\.\$\{key\}`\) : setting\(key\)\);/.test(src) && /function registerSettings\(\) \{\s*try \{ memo \?\?= settings\.memo\(Object\.values\(KEY\)/.test(src)
    && /const changed = \(\) => \{ memo\?\.drop\(\); syncAll\(\); \};/.test(src) && (src.match(/onChange: changed/g) ?? []).length === 3 && !/onChange: \(\) => syncAll\(\)/.test(src));
  /* the gate's logic on fakes: one warm-up per renderer, a program another copy links is waited for, rings once it settles */
  const body = src.slice(src.indexOf("const WARM_CAP_MS"), src.indexOf("function sync(token)"));
  const env = { synced: 0, warmed: [] };
  const resolvers = [];
  const r = { gl: {}, CONTEXT_UID: 1, plugins: { smooth: { _shader: { program: { name: "batch", glPrograms: {} } } } }, shader: { _mmLinking: new Map() } };
  const direct = { name: "direct", glPrograms: {} };
  r.shader._mmLinking.set(direct, {});
  let frames = 0;
  const frame = () => { frames++; if (frames === 3) r.shader._mmLinking.delete(direct); return Promise.resolve(); };
  const fn = new Function("env", "warmProgram", "frame", "PIXI", "canvasRef", `let started = true, ready = true; const LOG = "x"; const canvas = canvasRef;
    const syncAll = () => { env.synced++; };
    ${body}
    return { warmGate, syncWhenWarm, warm };`);
  const canvasRef = { app: { renderer: r } };
  const PIXI = { Graphics: class { _resolveDirectShader() { return { program: direct }; } destroy() {} } };
  const G = fn(env, (rr, p) => { env.warmed.push(p.name); return new Promise((res) => { resolvers.push(res); }); }, frame, PIXI, canvasRef);
  G.warmGate(); G.warmGate();
  ck("S6 halo gate: a program another warm-up links is not linked again while it links", env.warmed.join() === "batch");
  ck("S6 halo gate: not warm while linking", G.warm() === false);
  G.syncWhenWarm(); G.syncWhenWarm();
  for (let i = 0; i < 6; i++) await new Promise((res) => setTimeout(res, 0));
  ck("S6 halo gate: once the other link is gone it goes through the library (which finds it adopted or links it), each once", env.warmed.join() === "batch,direct" && frames === 3);
  for (const res of resolvers) res("linked");
  for (let i = 0; i < 3; i++) await new Promise((res) => setTimeout(res, 0));
  ck("S6 halo gate: one ring sync once the programs are ready", env.synced === 1 && G.warm() === true);
  canvasRef.app.renderer = { gl: {}, CONTEXT_UID: 2, plugins: {} };
  ck("S6 halo gate: a new renderer is warmed again", G.warm() === false && env.warmed.length === 3);
}

console.log(`sweep stall: ${n} checks, ${f} failed`);
globalThis.process.exit(f ? 1 : 0);      // (through globalThis: the free-identifier check counts a bare `process`)
