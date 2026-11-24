/* The VS screen of Moinen's Talking Heads and this module's own start notices (its plan dev/vs-screen-plan.md §3.4, P3/P4): when a VS plays
   for a combat's start, the start banner is NOT shown (both say "the fight begins"), and "YOUR TURN" waits until the VS has ended. The data of
   the fight never waits. Loose and versioned: only when Talking Heads is active with apiVersion >= 2; otherwise everything runs as before.
     expected(combat)            -> null | { deadlineMs }   Talking Heads' synchronous "a VS will play here for this combat"
     waitStart(combat, deadline) -> Promise<"start" | "none">  its hook "moinensTalkingHeads.spectacle": phase "start" of this combat's VS,
                                     or "end" first (it will not play here) or the deadline (nobody wrote it: a writer that sleeps)
     afterSpectacle(combat, fn)  runs fn now when no show plays or is due here; else after the show's end (the "end" hook or endsInMs + 300),
                                 at most SAFETY ms later.
   Why not just ask "is a show running?": the start banner fires in the same updateCombat as Talking Heads' writer reacts, before anything
   is written, so the answer would always be "no". */
const TH = "moinens-talking-heads";
export const HOOK = "moinensTalkingHeads.spectacle";
export const SAFETY = 15000;
export const PAD = 300;

function th() {
  try { const m = game.modules.get(TH); const a = m?.active ? m.api : null; return a && Number(a.apiVersion) >= 2 && a.vs ? a : null; } catch { return null; }
}

export function expected(combat) {
  const a = th();
  if (!a || !combat) return null;
  try { const e = a.vs.expect?.(combat); return e && Number.isFinite(e.deadlineMs) ? e : null; } catch { return null; }
}

/** Pure: what to do for a notice now. busy = ms the show here still runs (or waits); exp = expected(combat). */
export const gatePlan = (busy, exp) => (Number(busy) > 0 ? "waitEnd" : exp ? "waitStart" : "now");

export function waitStart(combat, deadlineMs) {
  return new Promise((resolve) => {
    let id = 0, timer = 0, over = false;
    const fin = (r) => { if (over) return; over = true; clearTimeout(timer); if (id) Hooks.off(HOOK, id); resolve(r); };
    id = Hooks.on(HOOK, (e) => { if (e?.kind !== "vs" || e.combatId !== combat?.id) return; if (e.phase === "start") fin("start"); else if (e.phase === "end") fin("none"); });
    timer = setTimeout(() => fin("none"), Math.max(0, Number(deadlineMs) || 0));
  });
}

export function afterSpectacle(combat, fn) {
  const a = th();
  let busy = 0;
  try { busy = Number(a?.vs?.busyMs?.()) || 0; } catch { busy = 0; }
  const exp = expected(combat);
  const plan = gatePlan(busy, exp);
  if (plan === "now") return void fn();
  let id = 0, wait = 0, over = false, started = plan === "waitEnd";
  const go = () => { if (over) return; over = true; clearTimeout(wait); clearTimeout(safety); if (id) Hooks.off(HOOK, id); try { fn(); } catch (e) { console.warn("invincible-plus-ultra | after spectacle", e); } };
  const safety = setTimeout(go, SAFETY);
  wait = setTimeout(go, plan === "waitEnd" ? busy + PAD : exp.deadlineMs);
  id = Hooks.on(HOOK, (e) => {
    if (e?.phase === "start") { started = true; clearTimeout(wait); wait = setTimeout(go, (Number(e.endsInMs) || 0) + PAD); }
    else if (e?.phase === "end" && (started || e.combatId === combat?.id)) go();
  });
}
