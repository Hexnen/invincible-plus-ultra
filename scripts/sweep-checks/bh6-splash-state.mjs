// node scripts/sweep-checks/bh6-splash-state.mjs  (bughunt 6, BH6-2: the splash's hero state is written as deltas through a per-actor queue)
// Before: the roller read flags['invincible-splash'].state, buildEvent changed it and the WHOLE object was written back. A second roll before the
// first write landed decided on (and wrote) the stale flag: the dry streak lost a roll and "FIRST SUCCESS!" showed twice.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildEvent, sanitizeState } from "../splash/logic.mjs";
import { stateWriter, stateDelta, deltaUpdate } from "../splash/state-write.mjs";

let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const FLAG = "invincible-splash";
const here = dirname(fileURLToPath(import.meta.url));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const rng = () => 0.42;
const miss = { n: 3, sixes: 0, pushed: false, newSixes: 0, rerolled: 0, action: "slugfest", attribute: "fighting", npc: false, pushable: false };
const hit = { ...miss, sixes: 1 };
/* an actor whose update lands (in its own flags) only after a round trip, as a Foundry document does */
const fakeActor = (state) => {
  const a = { uuid: "Actor.h1", flags: { [FLAG]: { state } }, writes: [] };
  a.update = async (upd) => {
    a.writes.push(upd);
    await tick(10);
    for (const [path, v] of Object.entries(upd)) {
      const parts = path.split(".").slice(2);      // flags.invincible-splash.<...>
      let o = a.flags[FLAG];
      for (const p of parts.slice(0, -1)) o = (o[p] = typeof o[p] === "object" && o[p] ? { ...o[p] } : {});
      o[parts.at(-1)] = v;
    }
  };
  return a;
};

// the old write (repro): whole object from a stale read
{
  const a = fakeActor({ dry: 0 });
  const roll = (rd) => { const st = sanitizeState(a.flags[FLAG].state); const ev = buildEvent(rd, { rng, st, dryN: 8, k0Offset: 0 }); a.update({ [`flags.${FLAG}.state`]: st }); return ev; };
  const oldUpdate = a.update;
  a.update = async (upd) => { a.writes.push(upd); await tick(10); Object.assign(a.flags[FLAG], { state: upd[`flags.${FLAG}.state`] }); };
  roll(miss); roll(miss); await tick(40);
  ck("repro: the old whole-object write loses a roll of the dry streak", a.flags[FLAG].state.dry === 1);
  a.update = oldUpdate;
}

// the queue: two quick misses count two, two quick hits give FIRST SUCCESS once
{
  const a = fakeActor({ dry: 0 });
  const W = stateWriter(FLAG, { warn: () => {} });
  const roll = (rd) => { const base = W.current(a), st = sanitizeState(base); const ev = buildEvent(rd, { rng, st, dryN: 8, k0Offset: 0 }); W.queue(a, base, st); return ev; };
  roll(miss); roll(miss); await tick(60);
  ck("two quick misses: dry 2", a.flags[FLAG].state.dry === 2);
  const e1 = roll(hit), e2 = roll(hit); await tick(60);
  ck("first quick hit is FIRST SUCCESS", e1.tag === "FIRST SUCCESS!");
  ck("second quick hit is not FIRST SUCCESS again", e2.tag !== "FIRST SUCCESS!");
  ck("firstWin stored", a.flags[FLAG].state.firstWin === true);
  ck("writes are paths, never the whole state", a.writes.every((u) => !(`flags.${FLAG}.state` in u)));
}

// another client's change between the read and the write survives (delta on the fresh state)
{
  const a = fakeActor({ dry: 3, firstWin: false });
  const W = stateWriter(FLAG, { warn: () => {} });
  const base = W.current(a), st = sanitizeState(base);
  buildEvent(miss, { rng, st, dryN: 8, k0Offset: 0 });
  a.flags[FLAG].state = { ...a.flags[FLAG].state, dry: 5, firstWin: true };      // the GM's roll landed meanwhile
  await W.queue(a, base, st);
  ck("remote dry kept and incremented", a.flags[FLAG].state.dry === 6);
  ck("remote firstWin kept", a.flags[FLAG].state.firstWin === true);
}

// pure delta
{
  const d = stateDelta({ dry: 2, bestP: { a: 0.3 }, last: {} }, { dry: 3, bestP: { a: 0.1 }, firstWin: true, last: { word: "X" } });
  const u = deltaUpdate({ dry: 7, bestP: { a: 0.05 }, last: {} }, d);
  ck("delta: inc on fresh", u.dry === 8);
  ck("delta: a better fresh best is kept", !("bestP.a" in u));
  ck("delta: first switched on", u.firstWin === true && u["last.word"] === "X");
}

// main.mjs uses the writer (no whole-object state write left)
{
  const src = readFileSync(join(here, "../splash/main.mjs"), "utf8");
  ck("main.mjs has no whole-object state write", !/\[`flags\.\$\{FLAG\}\.state`\]\s*:\s*st\b/.test(src));
  ck("main.mjs queues through stateWriter", /stateWriter\(FLAG/.test(src) && /States\.queue\(/.test(src) && /States\.current\(/.test(src));
}
console.log(`sweep bh6-splash-state: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
