// node scripts/sweep-checks/hunt5.mjs -- bug hunt round 5 (2026-11-29): gaps in the tactics lead tab (a dead lead tab, a local click while
// another tab is mid-job), the old-id settings migration, and source checks of the Foundry-facing fixes (chargen undo, challenge camera,
// tracker steps, karma rows, log relay for staff, redact, chargen attribution, networked gore, slash random side).
import { readFileSync } from "node:fs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/* ---- tactics: the lead tab (store.mjs) ---- */
const Store = await import("../tactics/store.mjs");
Store._setSettle(0);
const MOD = Store.MOD;
const mkCombat = (id, lead = "") => { const c = { id, flags: { [MOD]: { tactics: { lead } } }, writes: 0 };
  c.update = async (data) => { c.writes++; for (const [k, v] of Object.entries(data)) { const path = k.split("."); let o = c; for (const p of path.slice(0, -1)) o = o[p] ??= {}; o[path.at(-1)] = v; } return c; };
  return c; };
{
  /* a lease a crashed tab left behind before this tab loaded: aged from its own stamp, not "fresh at first sight" */
  const now = Date.now();
  const c = mkCombat("h5a", `deadtab|${now - Store.LEASE_MS - 5000}`);
  ok(Store.leadOf(c, now).age > Store.LEASE_MS, "a lease met at load is aged from its stamp");
  ok(Store.isLead(c), "a dead tab's expired lease does not switch the roll watch off");
  ok(!Store.ownsLead(c), "... but this tab does not own it (the watch claims first, so one tab resends)");
  ok(await Store.claim(c, "q:x") === true && Store.ownsLead(c), "a claim takes over the dead tab's lease at once");
  ok(c.flags[MOD].tactics.lead.split("|").length === 3, "the lease names the user who holds it");
}
{
  /* a value that ARRIVED live counts from its arrival (another machine's clock is not trusted then) */
  const c = mkCombat("h5b");
  Store.leadOf(c);
  c.flags[MOD].tactics.lead = `othertab|${Date.now() - 10 * Store.LEASE_MS}`;
  Store.noteLead(c);
  ok(!Store.isLead(c) && await Store.claim(c, "q:y") === false, "a live lease update from another tab: this tab yields");
  /* the tab said bye on the tabs channel: its lease is void */
  Store._tabsMessage({ t: "bye", tab: "othertab" });
  ok(Store.isLead(c) && await Store.claim(c, "q:z") === true, "a tab that said bye holds nothing: this tab claims");
}
{
  /* a lease of a user who is not the active GM any more is void */
  globalThis.game = { users: { activeGM: { id: "gmB" } }, user: { id: "gmB" } };
  const c = mkCombat("h5c");
  Store.leadOf(c);
  c.flags[MOD].tactics.lead = `tabOfA|${Date.now()}|gmA`;
  Store.noteLead(c);
  ok(Store.isLead(c), "the lease of a GM who is not the active GM is void");
  ok(await Store.claim(c, "q:w") === true && c.flags[MOD].tactics.lead.endsWith("|gmB"), "the new active GM's tab claims at once");
  delete globalThis.game;
}
{
  /* a local click while another tab of this browser runs a job on the combat: takeLead waits for it */
  const c = mkCombat("h5d");
  Store.leadOf(c);
  c.flags[MOD].tactics.lead = `busytab|${Date.now()}`;
  Store.noteLead(c);
  Store._tabsMessage({ t: "busy", tab: "busytab", c: "h5d" });
  ok(Store.busyElsewhere("h5d"), "the other tab's job is known");
  let done = false;
  const p = Store.takeLead(c).then(() => { done = true; });
  await new Promise((r) => setTimeout(r, 120));
  ok(!done && Store.ownsLead(c), "the click wrote the lead but waits while the old lead tab is mid-job");
  Store._tabsMessage({ t: "idle", tab: "busytab", c: "h5d" });
  await p;
  ok(done && !Store.busyElsewhere("h5d"), "once that tab is idle the click runs");
  const c2 = mkCombat("h5e");
  const t0 = Date.now(); await Store.takeLead(c2);
  ok(Date.now() - t0 < 100 && Store.ownsLead(c2), "no other lead: no wait");
}
const eng = rd("tactics/engine.mjs");
ok(/if \(!claimKey && lead\) await Store\.takeLead\(combat\);/.test(eng), "engine.run awaits takeLead before reading the state");
ok(/Store\.jobStart\(combat\.id\)/.test(eng) && /finally \{ if \(busy !== null\) Store\.jobEnd\(busy\); \}/.test(eng), "engine.run tells the other tabs it is mid-job");
ok(/if \(!Store\.ownsLead\(combat\)\) \{ Store\.claimForWatch\(combat\); continue; \}/.test(eng), "the watch of a combat nobody leads live claims first");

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
