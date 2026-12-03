/* scripts/util.mjs -- the module's small shared helpers (cleanup C5: IPU-19, IPU-17, IPU-16). Pure: no Foundry globals, safe in node checks.
   MOD       the module id, written in this one place (an area may still re-export it under its old name: MODULE_ID, MOD_ID).
   esc       HTML escape of & < > " ' (null and undefined give ""); the copy the areas used to carry each on its own, same output.
             Areas that escape through foundry.utils.escapeHTML, or escape fewer characters, keep their own on purpose (cleanup IPU-16, ZM).
   warnOnce  a reporter that writes its first error to the console and stays silent afterwards ("a failure here never affects ...").
   subscribers  an area's listener set (C6, IPU-13).
   slicer    a long loop's yield to the page (stall audit 2026-12-03): an idle callback once a slice of work has run for its budget.
   The helpers that touch Foundry (writer, settings, socket, queue, deletion, hooks, start phases, page id) are in sync-local.mjs. */
export const MOD = "invincible-plus-ultra";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** warnOnce(...prefix) -> (e) => console.warn(...prefix, e), the first time only (one reporter per area). */
export function warnOnce(...prefix) {
  let warned = false;
  return (e) => { if (!warned) { warned = true; console.warn(...prefix, e); } };
}

/** subscribers(label, {check, live}) -> {subscribe(fn) -> off, emit(...args), size}: an area's listeners (cleanup C6, IPU-13).
    A listener's error goes to the console as `${MOD} | ${label}` and never stops the others.
    check: subscribe() of a non-function adds nothing and returns a no-op off.  live: emit() walks the live set (a listener removed during
    an emit is not called); otherwise it walks a copy taken when the emit starts. Each area keeps the two options its own copy had. */
export function subscribers(label, { check = false, live = false } = {}) {
  const subs = new Set();
  return {
    subscribe(fn) { if (check && typeof fn !== "function") return () => {}; subs.add(fn); return () => subs.delete(fn); },
    emit(...args) { for (const fn of (live ? subs : [...subs])) { try { fn(...args); } catch (e) { console.warn(`${MOD} | ${label}`, e); } } },
    get size() { return subs.size; }
  };
}

/** slicer(budgetMs, timeoutMs) -> async turn(): resolves at once while the work since the last pause is under `budgetMs`, else after the
    page's next idle callback (at most `timeoutMs` later; a timer where there is no requestIdleCallback), so a loop that awaits turn()
    between its items never holds the main thread much longer than one item past the budget (stall audit 2026-12-03). */
export function slicer(budgetMs = 8, timeoutMs = 200) {
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  let t0 = now();
  return async () => {
    if (now() - t0 < budgetMs) return;
    await new Promise((res) => {
      const ric = globalThis.requestIdleCallback;
      if (typeof ric === "function") ric(() => res(), { timeout: timeoutMs }); else setTimeout(res, 0);
    });
    t0 = now();
  };
}
