/* The VS screen of Moinen's Talking Heads and this module's own start notices (its plan dev/vs-screen-plan.md §3.4, P3/P4): when a VS plays
   for a combat's start, the start banner is NOT shown (both say "the fight begins"), and "YOUR TURN" waits until the VS has ended. The data of
   the fight never waits. Loose and versioned: only when Talking Heads is active with apiVersion >= 2; otherwise everything runs as before.
     expected(combat)            -> null | { deadlineMs }   Talking Heads' synchronous "a VS will play here for this combat" (deadline
                                     capped at SAFETY_MAX: a stale show from before a server restart once made it 9.9 h; TH live QA F1)
     waitStart(combat, deadline) -> Promise<"start" | "none">  its hook "moinensTalkingHeads.spectacle": phase "start" of this combat's VS,
                                     or "end" first (it will not play here) or the deadline (nobody wrote it: a writer that sleeps)
     afterSpectacle(combat, fn)  runs fn now when no show plays or is due here; else after the show's end (the "end" hook of THIS combat's VS
                                 or endsInMs + 300), then asks again (another show may be queued behind it), at most safetyMs() later:
                                 SAFETY, or longer when shows are queued ahead of the VS (wave 2 T2), re-armed at this VS's start.
                                 Only this combat's VS moves it: an intro or another combat's show starting or ending does not (wave 1 S2).
     uiVolume(raw)               core's interface volume for a notice sound: a muted 0 stays 0 (no sound), only a bad value is 0.5.
   Why not just ask "is a show running?": the start banner fires in the same updateCombat as Talking Heads' writer reacts, before anything
   is written, so the answer would always be "no". */
const TH = "moinens-talking-heads";
export const HOOK = "moinensTalkingHeads.spectacle";
export const SAFETY = 15000;
export const PAD = 300;
/** The longest VS (Talking Heads' LENGTH.vs.max: 10 s since TH 2026-11-25, was 4.5 s) and the hardest cap of any wait. The
 *  longest queue still ends inside SAFETY_MAX: QUEUE_MAX 5 live shows = four ahead of the VS, each at most 10 s (a VS; an
 *  intro is 8 s), the first after the longest lead (5 s): the VS starts by 45 s and ends by 55 s. */
export const VS_MAX = 10000;
export const SAFETY_MAX = 60000;
/** Pure: how long one wait may last at most. A queue of intros ahead of the VS can outlast a fixed 15 s (four intros of
 *  3 s and the VS behind them run to ~17 s), so: the shows here (busy) or the VS's start deadline (it already counts the
 *  queue), plus a whole VS and the pad; never less than SAFETY, never more than SAFETY_MAX (wave 2 T2). */
export const safetyMs = (busy, exp) => Math.min(SAFETY_MAX, Math.max(SAFETY, Math.max(Number(busy) || 0, Number(exp?.deadlineMs) || 0) + VS_MAX + PAD));

function th() {
  try { const m = game.modules.get(TH); const a = m?.active ? m.api : null; return a && Number(a.apiVersion) >= 2 && a.vs ? a : null; } catch { return null; }
}

export function expected(combat) {
  const a = th();
  if (!a || !combat) return null;
  // a deadline is never longer than SAFETY_MAX: Talking Heads once returned hours (its show times from before a server restart, its live
  // QA F1); the start banner would have waited that long for a VS that never comes
  try { const e = a.vs.expect?.(combat); return e && Number.isFinite(e.deadlineMs) ? { ...e, deadlineMs: Math.min(SAFETY_MAX, Math.max(0, e.deadlineMs)) } : null; } catch { return null; }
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
  let id = 0, wait = 0, over = false, safety = 0;
  const t0 = performance.now();
  // the safety timer: its first length from the queue at the turn change; re-armed (never shortened) at this VS's start
  let safetyAt = t0 + safetyMs(first.busy, first.exp);
  const armSafety = (at) => { safetyAt = Math.min(t0 + SAFETY_MAX, Math.max(safetyAt, at)); clearTimeout(safety); safety = setTimeout(run, Math.max(0, safetyAt - performance.now())); };
  const run = () => { if (over) return; over = true; clearTimeout(wait); clearTimeout(safety); if (id) Hooks.off(HOOK, id); try { fn(); } catch (e) { console.warn("invincible-plus-ultra | after spectacle", e); } };
  const arm = ({ busy, exp, plan }) => {
    clearTimeout(wait);
    if (plan === "now") return run();
    if (plan === "waitStart") startSeen = true;   // one wait for the start; after its deadline only "busy" counts
    wait = setTimeout(step, plan === "waitEnd" ? busy + PAD : exp.deadlineMs);
  };
  const step = () => { if (!over) arm(planNow()); };
  armSafety(safetyAt);
  arm(first);
  id = Hooks.on(HOOK, (e) => {
    if (over || e?.kind !== "vs" || e.combatId !== combat?.id) return;   // an intro or another combat's show: the timers and busyMs decide
    startSeen = true;
    if (e.phase === "start") { clearTimeout(wait); wait = setTimeout(step, (Number(e.endsInMs) || 0) + PAD); armSafety(performance.now() + (Number(e.endsInMs) || 0) + PAD + SAFETY / 5); }
    else if (e.phase === "end") step();                                  // asks busyMs again: a show queued behind it still holds the notice
  });
}

export function uiVolume(raw) {
  const v = typeof raw === "string" && raw.trim() === "" ? NaN : Number(raw ?? NaN);
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5;
}
