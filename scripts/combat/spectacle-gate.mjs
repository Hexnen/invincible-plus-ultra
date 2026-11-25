/* The VS screen of Moinen's Talking Heads and this module's own start notices (its plan dev/vs-screen-plan.md §3.4, P3/P4): when a VS plays
   for a combat's start, the start banner is NOT shown (both say "the fight begins"), and "YOUR TURN" waits until the VS has ended. The data of
   the fight never waits. Loose and versioned: only when Talking Heads is active with apiVersion >= 2; otherwise everything runs as before.
     expected(combat)            -> null | { deadlineMs }   Talking Heads' synchronous "a VS will play here for this combat"
     waitStart(combat, deadline) -> Promise<"start" | "none">  its hook "moinensTalkingHeads.spectacle": phase "start" of this combat's VS,
                                     or "end" first (it will not play here) or the deadline (nobody wrote it: a writer that sleeps)
     afterSpectacle(combat, fn)  runs fn now when no show plays or is due here; else after the show's end (the "end" hook of THIS combat's VS
                                 or endsInMs + 300), then asks again (another show may be queued behind it), at most SAFETY ms later.
                                 Only this combat's VS moves it: an intro or another combat's show starting or ending does not (wave 1 S2).
     uiVolume(raw)               core's interface volume for a notice sound: a muted 0 stays 0 (no sound), only a bad value is 0.5.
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
  const busyNow = () => { try { return Number(a?.vs?.busyMs?.()) || 0; } catch { return 0; } };
  let startSeen = false;   // this combat's VS started, ended or its deadline passed: do not wait for its start again
  const planNow = () => { const busy = busyNow(), exp = startSeen ? null : expected(combat); return { busy, exp, plan: gatePlan(busy, exp) }; };
  const first = planNow();
  if (first.plan === "now") return void fn();
  let id = 0, wait = 0, over = false;
  const run = () => { if (over) return; over = true; clearTimeout(wait); clearTimeout(safety); if (id) Hooks.off(HOOK, id); try { fn(); } catch (e) { console.warn("invincible-plus-ultra | after spectacle", e); } };
  const arm = ({ busy, exp, plan }) => {
    clearTimeout(wait);
    if (plan === "now") return run();
    if (plan === "waitStart") startSeen = true;   // one wait for the start; after its deadline only "busy" counts
    wait = setTimeout(step, plan === "waitEnd" ? busy + PAD : exp.deadlineMs);
  };
  const step = () => { if (!over) arm(planNow()); };
  const safety = setTimeout(run, SAFETY);
  arm(first);
  id = Hooks.on(HOOK, (e) => {
    if (over || e?.kind !== "vs" || e.combatId !== combat?.id) return;   // an intro or another combat's show: the timers and busyMs decide
    startSeen = true;
    if (e.phase === "start") { clearTimeout(wait); wait = setTimeout(step, (Number(e.endsInMs) || 0) + PAD); }
    else if (e.phase === "end") step();                                  // asks busyMs again: a show queued behind it still holds the notice
  });
}

export function uiVolume(raw) {
  const v = typeof raw === "string" && raw.trim() === "" ? NaN : Number(raw ?? NaN);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
}
