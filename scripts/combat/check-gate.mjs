// node scripts/combat/check-gate.mjs -- spectacle-gate.mjs afterSpectacle / waitStart against mocked Hooks, game and a virtual clock:
// "YOUR TURN" waits only for THIS combat's VS (an intro or another combat's show does not release it), asks again after the VS ends
// (a show queued behind it), never waits past safetyMs (wave 2 T2: queue-aware); uiVolume keeps a muted interface silent. Wave 1 review S2 / S6, wave 2 T2 / T4.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };

/* virtual clock */
let now = 0, tid = 0;
const timers = new Map();
globalThis.setTimeout = (fn, ms = 0) => { const id = ++tid; timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn }); return id; };
globalThis.clearTimeout = (id) => { timers.delete(id); };
const advance = (ms) => {
  const end = now + ms;
  for (;;) {
    let next = null;
    for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
    if (!next) break;
    timers.delete(next[0]); now = next[1].at; next[1].fn();
  }
  now = end;
};
Object.defineProperty(globalThis.performance, "now", { value: () => now, configurable: true, writable: true });

/* Hooks + Talking Heads api */
const hooks = new Map(); let hid = 0;
globalThis.Hooks = { on(name, fn) { const id = ++hid; hooks.set(id, { name, fn }); return id; }, off(name, id) { hooks.delete(id); },
  callAll(name, e) { for (const h of [...hooks.values()]) if (h.name === name) h.fn(e); } };
let busyUntil = 0, exp = null;
globalThis.game = { modules: { get: () => ({ active: true, api: { apiVersion: 2, vs: { expect: () => exp, busyMs: () => Math.max(0, busyUntil - now) } } }) } };

const G = await import("./spectacle-gate.mjs");
const C1 = { id: "C1" };
const fire = (e) => Hooks.callAll(G.HOOK, e);
const reset = () => { timers.clear(); hooks.clear(); now = 0; busyUntil = 0; exp = null; };

// 1. the review's case: the VS of C1 plays here (busy 4000); 300 ms in, another scene's intro says "end" at once
reset(); busyUntil = 4000;
let shown = null;
G.afterSpectacle(C1, () => { shown = now; });
advance(300); fire({ phase: "end", kind: "intro", id: "x", combatId: null, endsInMs: 0 });
ck("S2: a foreign intro's end does not release YOUR TURN", shown === null);
advance(3700); fire({ phase: "end", kind: "vs", id: "v", combatId: C1.id });
ck("S2: released at this VS's end", shown === 4000);
ck("S2: hook removed after release", hooks.size === 0);

// 2. waitStart: an intro plays first, the VS is queued behind it (starts at 3000, runs to 7000)
reset(); exp = { deadlineMs: 6200 };
shown = null;
G.afterSpectacle(C1, () => { shown = now; });
fire({ phase: "start", kind: "intro", id: "i", combatId: null, endsInMs: 3000 });
advance(3000); fire({ phase: "end", kind: "intro", id: "i", combatId: null });
ck("S2: an intro's start/end does not release a VS wait", shown === null);
busyUntil = 7000; exp = null;
fire({ phase: "start", kind: "vs", id: "v", combatId: C1.id, endsInMs: 4000 });
advance(3999);
ck("S2: still waiting while the VS runs", shown === null);
busyUntil = 0; advance(1); fire({ phase: "end", kind: "vs", id: "v", combatId: C1.id });
ck("S2: released when the VS ends", shown === 7000);

// 3. another combat's VS start/end is ignored
reset(); busyUntil = 2000; shown = null;
G.afterSpectacle(C1, () => { shown = now; });
fire({ phase: "start", kind: "vs", id: "w", combatId: "C2", endsInMs: 100 });
fire({ phase: "end", kind: "vs", id: "w", combatId: "C2" });
ck("S2: another combat's VS does not release it", shown === null);
advance(2000 + G.PAD);
ck("S2: released by the busy timer + pad", shown === 2000 + G.PAD);

// 4. after this VS's end another show is still queued here: wait for it too
reset(); busyUntil = 4000; shown = null;
G.afterSpectacle(C1, () => { shown = now; });
advance(4000); busyUntil = 7000; fire({ phase: "end", kind: "vs", id: "v", combatId: C1.id });
ck("S2: re-checks busyMs after the VS's end", shown === null);
advance(3000 + G.PAD);
ck("S2: released after the queued show", shown === 7000 + G.PAD);

// 5. a VS expected but never written: the deadline, then now
reset(); exp = { deadlineMs: 3200 }; shown = null;
G.afterSpectacle(C1, () => { shown = now; });
advance(3200);
ck("deadline passes with nothing busy -> released (no second wait for the start)", shown === 3200);

// 6. SAFETY_MAX caps every wait (a busy that never ends)
reset(); busyUntil = 1e9; shown = null;
G.afterSpectacle(C1, () => { shown = now; });
advance(G.SAFETY_MAX);
ck("SAFETY_MAX caps a busy that never ends", shown === G.SAFETY_MAX);

// 6b. wave 2 T2: four intros of 3 s queued, then Begin Combat (lead 1200): the VS runs ~13.2-17.2 s; the hooks get lost
// (a seat that misses them): YOUR TURN must not pop at 15 s over the VS
reset(); busyUntil = 12000; exp = { deadlineMs: 1200 + 2000 + 12000 }; shown = null;
ck("T2: safetyMs grows with the queue", G.safetyMs(12000, exp) === 15200 + G.VS_MAX + G.PAD && G.safetyMs(0, null) === G.SAFETY && G.safetyMs(1e9, null) === G.SAFETY_MAX);
G.afterSpectacle(C1, () => { shown = now; });
busyUntil = 1e9;                                           // the shows keep "running" here (no end hook, a busy that lies)
advance(15000);
ck("T2: no release at the old 15 s SAFETY while the queue + VS run", shown === null);
advance(G.safetyMs(12000, exp) - 15000);
ck("T2: released at the queue-aware cap", shown === G.safetyMs(12000, exp));

// 6b2. Talking Heads 2026-11-25: shows are longer (VS up to 10 s = VS_MAX, intro up to 8 s). Two intros of 8 s ahead (lead
// 1200: they end at 17.2 s), the VS behind them runs 17.2-27.2 s: the cap must outlast it (the old VS_MAX 4500 released at 25.2 s)
reset(); busyUntil = 17200; exp = { deadlineMs: 1200 + 2000 + 17200 }; shown = null;
ck("longer shows: safetyMs covers a 10 s VS behind two 8 s intros", G.VS_MAX === 10000 && G.safetyMs(17200, exp) >= 17200 + G.VS_MAX + G.PAD);
G.afterSpectacle(C1, () => { shown = now; });
busyUntil = 1e9;
advance(17200 + G.VS_MAX + G.PAD);
ck("longer shows: no release while the 10 s VS still runs", shown === null);
// the longest queue: QUEUE_MAX 5 live = four 10 s shows ahead after the longest lead (5 s): the VS runs 45-55 s, inside SAFETY_MAX
reset(); busyUntil = 45000; exp = G.expected(C1) ?? { deadlineMs: Math.min(G.SAFETY_MAX, 5000 + 2000 + 45000) }; shown = null;
ck("longest queue: the cap (SAFETY_MAX) is past the VS's end", G.safetyMs(45000, exp) === G.SAFETY_MAX && 45000 + G.VS_MAX + G.PAD <= G.SAFETY_MAX);
G.afterSpectacle(C1, () => { shown = now; });
busyUntil = 1e9;
advance(45000); fire({ phase: "start", kind: "vs", id: "vq", combatId: C1.id, endsInMs: G.VS_MAX });
advance(G.VS_MAX + G.PAD);
ck("longest queue: not released before the VS ends", shown === null);
advance(G.SAFETY_MAX);
ck("longest queue: released by SAFETY_MAX at the latest", shown !== null && shown <= G.SAFETY_MAX);

// 6c. this VS's start re-arms the cap past its end (a long queue started it late), never shortens it
reset(); busyUntil = 4000; exp = null; shown = null;
G.afterSpectacle(C1, () => { shown = now; });                // first cap: SAFETY (15 s)
busyUntil = 1e9;                                           // then the shows here keep "running" (a busy that lies)
advance(14000); fire({ phase: "start", kind: "vs", id: "v", combatId: C1.id, endsInMs: 4500 });
advance(4500 + G.PAD);
ck("T2: the cap re-armed at the VS start does not cut the VS", shown === null);
advance(G.SAFETY / 5);
ck("T2: released at the re-armed cap", shown === 14000 + 4500 + G.PAD + G.SAFETY / 5);

// 7. nothing busy, nothing expected -> synchronous
reset(); shown = null;
G.afterSpectacle(C1, () => { shown = "sync"; });
ck("nothing playing or due -> fn runs at once", shown === "sync" && hooks.size === 0);

// 8. waitStart still filters: an intro's end does not resolve "none"
reset();
let r = null;
G.waitStart(C1, 3200).then((v) => { r = v; });
fire({ phase: "end", kind: "intro", id: "i", combatId: null });
await Promise.resolve();
ck("waitStart ignores an intro's end", r === null);
fire({ phase: "start", kind: "vs", id: "v", combatId: C1.id, endsInMs: 4000 });
await Promise.resolve();
ck("waitStart resolves on this VS's start", r === "start");

// 9. Talking Heads live QA F1: a stale deadline (9.9 h, show times from before a server restart) is capped at SAFETY_MAX; the start
// banner's waitStart and YOUR TURN never wait longer
reset(); exp = { deadlineMs: 35613609 };
ck("F1: expected() caps an absurd deadline", G.expected(C1).deadlineMs === G.SAFETY_MAX);
exp = { deadlineMs: 3200 };
ck("F1: a normal deadline passes unchanged", G.expected(C1).deadlineMs === 3200);
exp = { deadlineMs: 35613609 }; shown = null;
G.afterSpectacle(C1, () => { shown = now; });
advance(G.SAFETY_MAX);
ck("F1: YOUR TURN released by SAFETY_MAX at the latest", shown !== null && shown <= G.SAFETY_MAX);
reset(); r = null; exp = { deadlineMs: 35613609 };
G.waitStart(C1, G.expected(C1).deadlineMs).then((v) => { r = v; });
advance(G.SAFETY_MAX); await Promise.resolve();
ck("F1: the start banner's wait ends at SAFETY_MAX (\"none\" -> the banner shows)", r === "none");

// S6: volume
ck("S6: muted 0 stays 0", G.uiVolume(0) === 0 && G.uiVolume("0") === 0);
ck("S6: a set volume passes", G.uiVolume(0.4) === 0.4 && G.uiVolume(3) === 1);
ck("S6: missing / bad -> 0.5", G.uiVolume(undefined) === 0.5 && G.uiVolume(null) === 0.5 && G.uiVolume("x") === 0.5 && G.uiVolume("") === 0.5);
const turn = readFileSync(fileURLToPath(new URL("../turn/main.mjs", import.meta.url)), "utf8");
ck("S6: YOUR TURN's sound uses uiVolume and skips a muted 0", /const volume = uiVolume\(game\.settings\.get\("core", "globalInterfaceVolume"\)\);\s*\n\s*if \(volume > 0\) foundry\.audio\.AudioHelper\.play/.test(turn));
ck("T4: YOUR TURN plays at volume 1 on the interface channel (its gain is the interface volume: no squaring)", /AudioHelper\.play\(\{ src: "sounds\/notify\.wav", volume: 1, channel: "interface"/.test(turn) && !/notify\.wav", volume,/.test(turn));
ck("S6: no `|| 0.5` volume left in the turn notice", !/globalInterfaceVolume"\)\) \|\| 0\.5/.test(turn));

console.log(`check-gate: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
