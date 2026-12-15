/* BH6-2 (bughunt 6): the hero's splash state (flags['invincible-splash'].state: dry streak, personal bests, first successes, last words)
   without lost updates. Pure apart from the actor handed in (sweep-checks/bh6-splash-state.mjs drives it with a fake actor).

   Before: the roller's preCreateChatMessage read the state from the actor's flag, let buildEvent change it and wrote the WHOLE object back.
   A second roll of the same hero before the first write came back from the server read the old flag again: the dry streak counted one
   roll instead of two, and "FIRST SUCCESS!" (or FIRST DOUBLE / PUSH PAYS OFF) could show twice. A GM and a player (two owners) rolling
   for the same hero overwrote each other's change the same way. The standalone invincible-splash fixed this as SPL-3 (2026-11-30); the
   merged copy here kept the whole-object write.

   Now (as SPL-3): per actor, a queue of this page's writes and a projection of the state after the writes still in flight. The next roll
   decides on the projection; every write turns the roll into a delta of operations (dry: +1 / reset / keep; best: the minimum; firsts:
   only switched on; last words: overwrite), applies it to the actor's FRESH state when its turn comes, and writes only the changed paths. */
import { sanitizeState } from "./logic.mjs";

export function stateDelta(base, st) {
  const d = { dry: "keep", bestP: {}, set: {}, last: {} };
  if (st.dry === 0 && base.dry !== 0) d.dry = "reset";
  else if (st.dry === base.dry + 1) d.dry = "inc";
  for (const [k, p] of Object.entries(st.bestP ?? {})) if (Number.isFinite(p) && p !== base.bestP?.[k]) d.bestP[k] = p;
  for (const k of ["firstWin", "firstDouble", "firstPushWin"]) if (st[k] && !base[k]) d.set[k] = true;
  for (const [k, v] of Object.entries(st.last ?? {})) if (v !== undefined && v !== base.last?.[k]) d.last[k] = v;
  return d;
}

/** the delta on a fresh state: { relative path -> value } (empty = nothing to write) */
export function deltaUpdate(fresh, d) {
  const out = {};
  if (d.dry === "inc") out.dry = fresh.dry + 1;
  else if (d.dry === "reset" && fresh.dry !== 0) out.dry = 0;
  for (const [k, p] of Object.entries(d.bestP)) {
    const cur = fresh.bestP?.[k];
    if (!(Number.isFinite(cur) && cur <= p)) out[`bestP.${k}`] = p;
  }
  for (const k of Object.keys(d.set)) if (!fresh[k]) out[k] = true;
  for (const [k, v] of Object.entries(d.last)) if (fresh.last?.[k] !== v) out[`last.${k}`] = v;
  return out;
}

/** the delta on a state in memory (this page's projection before the write comes back) */
export function applyDelta(fresh, d) {
  const o = sanitizeState(fresh);
  for (const [path, v] of Object.entries(deltaUpdate(o, d))) {
    const [a, b] = path.split(/\.(.*)/s);
    if (b !== undefined) o[a] = { ...o[a], [b]: v };
    else o[a] = v;
  }
  return o;
}

/** stateWriter(flag, { warn }) -> { current(actor), queue(actor, base, st), settle(actor) }
    current: the state the next roll decides on (the projection while writes are in flight, else the actor's flag), sanitized.
    queue: write what one roll changed (base = current() before the roll, st = after buildEvent); -> Promise of the write.
    settle: waits for the writes in flight and forgets the projection (before a reset of the state). */
export function stateWriter(flag, { warn = (...a) => console.warn(...a) } = {}) {
  const writes = new Map();   // actor.uuid -> { queue, pending, projected }
  const stored = (actor) => actor?.flags?.[flag]?.state;
  return {
    current(actor) {
      const w = writes.get(actor.uuid);
      return sanitizeState(w?.pending ? w.projected : stored(actor));
    },
    queue(actor, base, st) {
      const delta = stateDelta(base, st);
      let w = writes.get(actor.uuid);
      if (!w) writes.set(actor.uuid, (w = { queue: Promise.resolve(), pending: 0, projected: null }));
      w.projected = applyDelta(w.pending ? w.projected : stored(actor), delta);
      w.pending++;
      const run = async () => {
        const rel = deltaUpdate(sanitizeState(stored(actor)), delta);
        if (!Object.keys(rel).length) return;
        const upd = {};
        for (const [k, v] of Object.entries(rel)) upd[`flags.${flag}.state.${k}`] = v;
        await actor.update(upd);
      };
      w.queue = w.queue.then(run).catch((e) => warn("state save failed", e)).finally(() => {
        if (--w.pending <= 0 && writes.get(actor.uuid) === w) writes.delete(actor.uuid);
      });
      return w.queue;
    },
    async settle(actor) {
      const w = writes.get(actor.uuid);
      if (!w) return;
      await w.queue;
      if (writes.get(actor.uuid) === w) writes.delete(actor.uuid);
    }
  };
}
