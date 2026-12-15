// node scripts/sweep-checks/hunt4.mjs -- bug hunt round 4 (2026-11-29): the lead tab of the tactical executor, the relayed chat summary claim,
// the statistics writer losing a race, and source checks of the Foundry-facing fixes (splash seats, damage undo, dice marks, gore, chargen clock).
import { readFileSync } from "node:fs";
import { readSource } from "../check-src.mjs";      // IPU-0: the text of a code area, whole after a file split
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readSource(new URL(`../${f}`, import.meta.url));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/* ---- tactics: one executing page (hunt-r4 had one lead tab per combat: store.mjs claim / takeLead / isLead). Stage 3 of the sync migration
   (Data/dev-shared/sync-primitives.md §12): the lead lease is gone, the executor is the active GM's ACTING page (moinen-sync S1); the intent
   (one GM tab runs every job and watches the rolls, a stop leaves nothing behind) is checked on the new mechanism ---- */
const Store = await import("../tactics/store.mjs");
Store._setSettle(0);
const MOD = Store.MOD;
const { _nodeActing } = await import("../sync-local.mjs");
{
  globalThis.game = { user: { id: "gmA", isGM: true }, users: { activeGM: { id: "gmA" }, get: () => null } };
  ok(Store.iAmExecutor() === true, "the active GM's acting page executes (and watches the rolls)");
  _nodeActing(false);
  ok(Store.iAmExecutor() === false, "another page of the same GM does not execute and does not resend owed rolls");
  ok(await Store.fence({}, 0) === "otherTab", "a page that stopped acting mid-job writes nothing");
  _nodeActing(null);
  delete globalThis.game;
}
const eng = rd("tactics/engine.mjs");
ok(/export function watchRolls\(now = Date\.now\(\)\) \{\s*try \{\s*if \(!Store\.iAmExecutor\(\)\) return \[\];/.test(eng) && !/isLead|ownsLead|claimForWatch/.test(eng), "watchRolls runs only on the executing page (no lead lease)");
ok(/const stop = out\.changed \? await Store\.fence\(combat, state\?\.rev\) : null;/.test(eng) && eng.indexOf("Store.fence(combat") < eng.indexOf("await Store.write(combat"), "every job passes the fence right before its one state write");
ok(/tactics\.lead`\]: ""/.test(rd("tactics/store.mjs")), "a stop clears the pre-stage-3 lease key with the state");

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
ok(/p2 = plays && !hidden && sameScene\(message\) && phaseTwo\(message\)/.test(sp) && (sp.match(/outTwo\(message\); return dbg/g) ?? []).length === 4, "a seat says p2 only when it will meet; one that bails out says out at the second meeting");   // 4 since BH6-4 (scene changed during the wait)
const md = rd("module.js");
ok(/function ledgerHealth\(entry\)/.test(md) && /entry: ledgerHealth\(entry\)/.test(md) && /const entry = ledgerHealth\(found\);/.test(md), "damage undo takes the Health pair only when the GM's Damage Taken card agrees");
const de = rd("diceeffects/main.mjs");
ok(/tagOf\(mesh\)\?\.pushed \?\? armedPushed/.test(de) && /d\.options\.ipuArm = e\.tag/.test(de), "dice marks read each mesh's own roll (a merged DSN throw)");
const go = rd("gore/main.mjs");
/* the push marking kept a chosen stress from cracking the glass; the cracks went (owner decision 1, 2026-12-06), so gore no longer
   watches Resolve or the chat cards at all */
ok(!/onDeleteMessage|markPush|lastPush|ChatMessage"/.test(go) && !/resolve\?\.value/.test(go) && /if \(!d \|\| !\("health" in d\)\) return;/.test(go), "gore: watches Health only (no Resolve, no push marking: the cracks are gone)");
const ch = rd("chargen/apply.mjs");
// IPU-5 (2026-12-02): the lock is the moinen-sync S7 lease (server epoch time, D51) instead of {runId, userId, at} aged by world uptime
ok(!/Date\.now\(\) - \(cur\.at/.test(ch) && /lease\(\{ read: \(\) => actor\._source/.test(ch) && /ttl: LOCK_TTL/.test(ch) && /const age = clock\(\)/.test(ch), "chargen lock is the S7 lease; undo age uses the server clock");
ok(/if \(getp\(actor\._source, `\$\{flagPath\}\.chargenBackup`\)\) \{ const \[dk, dv\] = dropKey\(flagPath, "chargenBackup"\)/.test(ch), "a failed run drops its own backup before the older one is restored");
ok(/tactics\.sum\.\$\{game\.user\?\.id/.test(rd("tactics/ui/feedback.mjs")), "the fight summary's storage is per user");
ok(/over\.map\(\(i\) => esc\(i\.name\)\)/.test(rd("challenges/hud.mjs")), "the +N chip tooltip escapes names");
ok(/ref\.token\?\.baseActor \?\? game\.actors\.get\(ref\.id\)/.test(rd("base/store.mjs")), "base resolve: a synthetic actor's world actor via its token");
ok(/Hooks\.on\("createUser", reAccess\)/.test(rd("log/main.mjs")), "log read access follows new users and role changes");
ok(/Hooks\.on\("deleteCombatant", \(cb, _o, userId\)/.test(rd("tactics/main.mjs")), "a combatant a player removed is written down by the executor");

console.log(`sweep hunt4: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
