// node scripts/sweep-checks/hunt5.mjs -- bug hunt round 5 (2026-11-29): gaps in the tactics lead tab (a dead lead tab, a local click while
// another tab is mid-job), the old-id settings migration, and source checks of the Foundry-facing fixes (chargen undo, challenge camera,
// tracker steps, karma rows, log relay for staff, redact, chargen attribution, networked gore, slash random side).
import { readFileSync } from "node:fs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/* ---- tactics: the executing page. hunt-r5 closed gaps of the lead lease (a dead lead tab, a lease of a GM who is not the active GM any
   more, a local click while another tab is mid-job). Stage 3 of the sync migration (sync-primitives §12) replaced the lease: the executor
   is the active GM's ACTING page (moinen-sync S1 / S2); the same three cases on the new mechanism ---- */
const Store = await import("../tactics/store.mjs");
Store._setSettle(0);
const MOD = Store.MOD;
const { _nodeActing } = await import("../sync-local.mjs");
{
  /* a GM who is not the active GM any more executes nothing, whatever page it is */
  globalThis.game = { users: { activeGM: { id: "gmB" }, get: () => null }, user: { id: "gmA", isGM: true } };
  ok(!Store.iAmExecutor(), "a page of a GM who is not the active GM does not execute");
  game.user = { id: "gmB", isGM: true };
  ok(Store.iAmExecutor(), "the new active GM's (acting) page executes at once");
  /* a dead / frozen page: the library declares it gone and a sibling acts; the old page, if it wakes, fails its fence */
  _nodeActing(false);
  ok(!Store.iAmExecutor() && await Store.fence({}, 0) === "otherTab", "a page that is not the acting one neither executes nor writes");
  _nodeActing(null);
  /* a local click while a job of the old executor is still on its way: the new executor reads only after the takeover settle, and a job
     whose read state was overwritten meanwhile writes nothing */
  ok(await Store.fence({}, 3) === "moved", "a state written since the job read it is never overwritten whole");
  delete globalThis.game;
}
const eng = rd("tactics/engine.mjs");
ok(/await Store\.settled\(\);/.test(eng) && eng.indexOf("await Store.settled()") < eng.indexOf("Store.read(combat)"), "engine.run waits the takeover settle before reading the state");
ok(/Store\.duty\("tactics", \{ catchUp: /.test(eng), "the page that becomes the executor catches up (roster of every fight, the owed rolls)");
ok(/Hooks\.on\("preUpdateCombat", \(c, changes, options\) => \(Store\.mayWriteState\(changes, options\) \? undefined : false\)\)/.test(eng), "a state write of a page that stopped acting is refused (preUpdateCombat)");

/* ---- migrate-id: browser values of table (world) options only from the GM who migrates the world; the standalone splash skips, not blocks ---- */
{
  const run = async ({ worldDone, standalone, isGM = true, old = {} }) => {
    const stored = { migratedFromSheetPlus: false, migratedFromSheetPlusWorld: worldDone, experimental: false, inlineStunts: true };
    const reg = new Map([["migratedFromSheetPlus", { scope: "client", default: false, type: Boolean }], ["migratedFromSheetPlusWorld", { scope: "world", default: false, type: Boolean }],
      ["experimental", { scope: "world", default: false, type: Boolean }], ["inlineStunts", { scope: "world", default: true, type: Boolean }],
      ...["challengesEnabled", "challengesScale", "challengesCamera", "challengesCollapsed"].map((k) => [k, { scope: "world", default: null, type: String }])]);
    globalThis.window = { localStorage: { getItem: (k) => (k.startsWith("invincible-sheet-plus.") && k.slice(22) in old ? JSON.stringify(old[k.slice(22)]) : null) } };
    globalThis.game = { user: { isGM }, modules: new Map(standalone ? [["invincible-splash", { active: true }]] : []),
      settings: { settings: new Map([...reg].map(([k, v]) => [`invincible-plus-ultra.${k}`, v])), get: (_m, k) => stored[k], set: async (_m, k, v) => { stored[k] = v; return v; }, storage: { get: () => ({ getSetting: () => null }) } } };
    const M = await import(`../migrate-id.mjs?${Math.random()}`);
    await M.migrateFromSheetPlus();
    delete globalThis.game; delete globalThis.window;
    return stored;
  };
  let s = await run({ worldDone: true, standalone: false, old: { experimental: true } });
  ok(s.experimental === false, "a co-GM's stale browser value does not overwrite a table option the world already migrated");
  s = await run({ worldDone: false, standalone: false, old: { experimental: true } });
  ok(s.experimental === true, "the first GM's browser values are copied (the world is not migrated yet)");
  s = await run({ worldDone: true, standalone: true, old: {} });
  ok(s.migratedFromSheetPlus === true, "with the standalone splash active the unregistered splash keys are skipped: the browser flag is written");
}

/* ---- source checks of the Foundry-facing fixes ---- */
ok(/known\.has\(i\.id\)/.test(rd("chargen/apply.mjs")) && /Object\.keys\(snap\.after\.items/.test(rd("chargen/apply.mjs")), "chargen undo deletes only the run's own items (after.known + its created ids)");
const cam = rd("challenges/camera.mjs");
ok(/Hooks\.on\("preUpdateActor"/.test(cam) && /function mine\(userId, \.\.\.ids\)/.test(cam) && /cam\(Camera\.track\)/.test(rd("challenges/main.mjs")), "the challenge camera shoots only in the tab that sent the change");
ok(/pendingTrk\.get\(key\) \?\? \(Number\.isFinite\(live\) \? live : r\.value\)/.test(rd("base/tabs/gear.mjs")), "tracker +/- builds on the value already sent, else on the live document");
ok(/\(u\.status \|\| "active"\) === want/.test(rd("base/ops.mjs")), "a stackable upgrade joins a row only of the same status");
const rel = rd("log/relay.mjs");
ok(/ctx\.staff \? !\(E\.isKnownType\(k\) && E\.inScope\(k,/.test(rel), "relayed record: the whitelist is for players, staff record any known kind");
ok(/async redact\(sender, a, ctx\)/.test(rel) && /Relay\.request\("redact"/.test(rd("log/api.mjs")), "redact goes through the scribe from a GM client that is not the scribe");
ok(/k: "chargen\.apply", path: d\.runId, u, t, d,/.test(rd("log/scribe.mjs")), "chargen.apply is credited to the server's user id");
const gore = rd("gore/main.mjs");
ok(/if \(typeof o\.token === "string" && !seesTok\(canvas\?\.tokens\?\.get\?\.\(o\.token\)\)\) return null;/.test(gore) && /!staffSender\(senderId\)/.test(gore), "networked gore: only beside a token this seat sees, only from staff");
ok(/sharedSide\(\)/.test(rd("slash/main.mjs")), "slash Random: the same side on every seat");

console.log(`sweep hunt5: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
