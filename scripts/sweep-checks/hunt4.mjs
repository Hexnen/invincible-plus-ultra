// node scripts/sweep-checks/hunt4.mjs -- bug hunt round 4 (2026-11-29): the lead tab of the tactical executor, the relayed chat summary claim,
// the statistics writer losing a race, and source checks of the Foundry-facing fixes (splash seats, damage undo, dice marks, gore, chargen clock).
import { readFileSync } from "node:fs";
import { readSource } from "../check-src.mjs";      // IPU-0: the text of a code area, whole after a file split
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readSource(new URL(`../${f}`, import.meta.url));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/* ---- tactics: one lead tab per combat (store.mjs claim / takeLead / isLead) ---- */
const Store = await import("../tactics/store.mjs");
Store._setSettle(0);
const MOD = Store.MOD;
const mkCombat = (id) => { const c = { id, flags: { [MOD]: { tactics: {} } }, writes: 0 };
  c.update = async (data) => { c.writes++; for (const [k, v] of Object.entries(data)) { const path = k.split("."); let o = c; for (const p of path.slice(0, -1)) o = o[p] ??= {}; o[path.at(-1)] = v; } return c; };
  return c; };
{
  const c = mkCombat("c1");
  ok(await Store.claim(c, "q:a") === true && c.writes === 1, "no lease yet: this tab contends, writes itself and wins");
  ok(await Store.claim(c, "r:other-key") === true && c.writes === 1, "own live lease: a job with ANOTHER key runs here with no write (one tab runs every job)");
  ok(Store.isLead(c), "the lead tab watches the rolls of that combat");
  const tab = c.flags[MOD].tactics.lead.split("|")[0];
  await c.update({ [`flags.${MOD}.tactics.lead`]: `zzother|${Date.now()}` });
  ok(await Store.claim(c, "q:b") === false, "another tab's live lease: this tab yields every job");
  ok(!Store.isLead(c), "a tab that does not lead does not resend owed rolls (watchRolls)");
  await Store.takeLead(c);
  ok(c.flags[MOD].tactics.lead.startsWith(`${tab}|`) && await Store.claim(c, "q:c") === true, "a local click makes this tab the lead; its next claimed job runs here");
  const c2 = mkCombat("c2");
  ok(Store.isLead(c2), "a combat no tab leads yet: the watch runs (every older fight before its first job)");
}
const eng = rd("tactics/engine.mjs");
ok(/if \(!state\?\.stack\?\.length \|\| !Store\.isLead\(combat\)\) continue;/.test(eng), "watchRolls runs only in the lead tab");
ok(/lead: meta\.via !== "relay" && r\.op !== "preview"/.test(eng), "a local (not preview) request makes its tab the lead");
ok(/tactics\.lead`\]: ""/.test(rd("tactics/store.mjs")), "a stop clears the lease with the state");

/* ---- session: a relayed "post to chat" is posted by one tab (postFx claim keyed by the request id) ---- */
const P = await import("../session/pure.mjs");
{
  const gm = { user: { id: "gmuser", staff: true }, owns: () => true, now: 1000 };
  let s = P.reduce(null, { type: "start", heroes: [{ id: "h1", name: "A" }] }, gm).session;
  s = { ...s, state: "awarded", award: { n: 1, state: "done", at: 1, by: "gmuser", rows: [{ h: "h1", gain: 1, loss: 0, before: 0, after: 1, st: 1 }] } };
  const a = P.reduce(s, { type: "postFx", tab: "tA", req: "p1:abc", rid: "ps:tA:1" }, gm);
  ok(a.ok && a.changed && a.session.award.post?.tab === "tA", "the first tab's postFx claim is recorded");
  const b = P.reduce(a.session, { type: "postFx", tab: "tB", req: "p1:abc", rid: "ps:tB:1" }, gm);
  ok(b.ok && !b.changed && b.session.award.post.tab === "tA", "a second tab's claim for the same request changes nothing (it does not post)");
  const c = P.reduce(a.session, { type: "postFx", tab: "tB", req: "p1:xyz", rid: "ps:tB:2" }, gm);
  ok(c.ok && c.changed && c.session.award.post.tab === "tB", "a new request is claimed again");
  ok(P.parse(JSON.stringify(a.session))?.award?.post?.tab === "tA", "the claim survives the stored round trip (cleanAward keeps it)");
  ok(P.reduce(s, { type: "postFx", tab: "tA", req: "p1:abc" }, { user: { id: "p1", staff: false }, owns: () => true, now: 1 }).ok === false, "a player cannot claim");
}
ok(/case "postSummary": return meta\.via === "relay" \? await Award\.postSummaryOnce\(sender, rid\)/.test(rd("session/gm.mjs")), "a relayed postSummary goes through the claim");

/* ---- stats: a page create that lost the race to another tab, and a batch that failed, are not lost ---- */
{
  const pages = new Map();
  let failCreate = 0, updates = [];
  const j = { id: "IPUStatsJournal1", flags: { [MOD]: { stats: { v: 1, head: 1, hw: 0, fights: {}, actors: {} } } }, pages,
    createEmbeddedDocuments: async (k, list) => { if (failCreate) { failCreate--; if (failCreate === 0) for (const p of list) pages.set(p._id, { id: p._id, flags: p.flags }); throw new Error("duplicate id"); } for (const p of list) pages.set(p._id, { id: p._id, flags: p.flags }); },
    updateEmbeddedDocuments: async (k, list) => { updates.push(list); },
    update: async () => {} };
  pages[Symbol.iterator] = function* () { yield* Map.prototype.values.call(this); };
  globalThis.game = { user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" } }, journal: { get: () => j } };
  const S = await import("../stats/store.mjs");
  failCreate = 1;                                                    // the other tab's page lands as this tab's create is refused
  S.put([{ id: "f1", k: "roll" }]); await S.settle();
  ok(updates.length === 1 && updates[0][0][`flags.${MOD}.stats.f.f1`], "a page another tab created first: the facts still go in");
  failCreate = 99; pages.clear(); updates = [];
  S.put([{ id: "f2", k: "roll" }]); await S.settle().catch(() => {});
  ok(S.queued().some((x) => x.id === "f2"), "a batch whose write failed is queued again, not dropped");
  failCreate = 0; await S.settle(); S.put([]); await tick(900); await S.settle();
  ok(updates.some((l) => l[0][`flags.${MOD}.stats.f.f2`]), "the re-queued batch is saved by the next flush");
}

/* ---- source checks of the Foundry-facing fixes ---- */
const sp = rd("splash/main.mjs");
ok(/u\.id === author \? !\(message\.blind && !u\.isGM\) : \(!w\.length \|\| w\.includes\(u\.id\)\)/.test(sp), "splash seatsFor follows isContentVisible (no blind author, no GM outside a whisper)");
ok(/p2 = plays && !hidden && sameScene\(message\) && phaseTwo\(message\)/.test(sp) && (sp.match(/outTwo\(message\); return dbg/g) ?? []).length === 3, "a seat says p2 only when it will meet; one that bails out says out at the second meeting");
const md = rd("module.js");
ok(/function ledgerHealth\(entry\)/.test(md) && /entry: ledgerHealth\(entry\)/.test(md) && /const entry = ledgerHealth\(found\);/.test(md), "damage undo takes the Health pair only when the GM's Damage Taken card agrees");
const de = rd("diceeffects/main.mjs");
ok(/tagOf\(mesh\)\?\.pushed \?\? armedPushed/.test(de) && /d\.options\.ipuArm = e\.tag/.test(de), "dice marks read each mesh's own roll (a merged DSN throw)");
const go = rd("gore/main.mjs");
ok(/Hooks\.on\("deleteChatMessage", onDeleteMessage\)/.test(go) && /c\.stat === "resolve" && !c\.tac\) c\.push = true/.test(go), "gore: a push / accepted stress marks the waiting Resolve change (no cracks)");
const ch = rd("chargen/apply.mjs");
ok(!/Date\.now\(\) - \(cur\.at/.test(ch) && /clock\(\) - \(cur\.at/.test(ch) && /const age = clock\(\)/.test(ch), "chargen lock and undo age use the server clock");
ok(/if \(getp\(actor\._source, `\$\{flagPath\}\.chargenBackup`\)\) \{ const \[dk, dv\] = dropKey\(flagPath, "chargenBackup"\)/.test(ch), "a failed run drops its own backup before the older one is restored");
ok(/tactics\.sum\.\$\{game\.user\?\.id/.test(rd("tactics/ui/feedback.mjs")), "the fight summary's storage is per user");
ok(/over\.map\(\(i\) => esc\(i\.name\)\)/.test(rd("challenges/hud.mjs")), "the +N chip tooltip escapes names");
ok(/ref\.token\?\.baseActor \?\? game\.actors\.get\(ref\.id\)/.test(rd("base/store.mjs")), "base resolve: a synthetic actor's world actor via its token");
ok(/Hooks\.on\("createUser", reAccess\)/.test(rd("log/main.mjs")), "log read access follows new users and role changes");
ok(/Hooks\.on\("deleteCombatant", \(cb, _o, userId\)/.test(rd("tactics/main.mjs")), "a combatant a player removed is written down by the executor");

console.log(`sweep hunt4: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
