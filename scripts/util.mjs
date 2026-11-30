/* scripts/util.mjs -- the module's small shared helpers (cleanup C5: IPU-19, IPU-17, IPU-16). Pure: no Foundry globals, safe in node checks.
   MOD       the module id, written in this one place (an area may still re-export it under its old name: MODULE_ID, MOD_ID).
   esc       HTML escape of & < > " ' (null and undefined give ""); the copy the areas used to carry each on its own, same output.
             Areas that escape through foundry.utils.escapeHTML, or escape fewer characters, keep their own on purpose (cleanup IPU-16, ZM).
   warnOnce  a reporter that writes its first error to the console and stays silent afterwards ("a failure here never affects ..."). */
export const MOD = "invincible-plus-ultra";

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

/** warnOnce(...prefix) -> (e) => console.warn(...prefix, e), the first time only (one reporter per area). */
export function warnOnce(...prefix) {
  let warned = false;
  return (e) => { if (!warned) { warned = true; console.warn(...prefix, e); } };
}
