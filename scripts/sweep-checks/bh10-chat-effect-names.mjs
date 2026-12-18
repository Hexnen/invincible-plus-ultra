// node scripts/sweep-checks/bh10-chat-effect-names.mjs -- a Polish client's roll card lists boosts / limits under their Polish names, also
// after module.js (whose chat hook runs first) has split "[Boost] Name" into two spans; the damage card's injury link likewise. Fake DOM.
import { readFileSync } from "node:fs";
let n = 0, f = 0;
const ck = (what, cond) => { n++; if (!cond) { f++; console.log(`FAIL ${what}`); } };
const hooks = {};
globalThis.Hooks = { on: (k, fn) => { hooks[k] = fn; }, once: () => {} };
globalThis.game = { system: { id: "invincible" }, ready: true, i18n: { lang: "pl", has: () => false, localize: (k) => k } };
globalThis.HTMLElement = class {};
const N = await import("../i18n/item-names.mjs");
const { NAMES_PL } = await import("../i18n/item-names-pl.mjs");
N.init();
const en = Object.keys(NAMES_PL.boost).find((k) => !/[()]/.test(k) && NAMES_PL.boost[k] !== k);
const item = { type: "boost", name: en, flags: { "invincible-plus-ultra": { chargenRun: "r" } } };
const pl = N.displayName(item);
ck("the fixture item has a Polish name", pl !== en);
const render = (strong) => {
  const el = { querySelectorAll: (sel) => (sel === "ul.effects > li strong" ? [strong] : []) };
  hooks.renderChatMessageHTML({ speakerActor: { items: [item] } }, [el]);
};
const plain = { textContent: `[Boost] ${en}`, querySelector: () => null };
render(plain);
ck("unsplit tag translated", plain.textContent === `[Boost] ${pl}`);
const name = { textContent: en };
const split = { textContent: `Boost${en}`, querySelector: (s) => (s === ".isp-ename" ? name : null) };
render(split);
ck("tag split by module.js translated in its name span", name.textContent === pl);
ck("module.js names that span .isp-ename", /className = "isp-ename"/.test(readFileSync(new URL("../module.js", import.meta.url), "utf8")));
ck("the damage card's injury link asks displayName", /displayName\(item\)/.test(readFileSync(new URL("../damage-undo.mjs", import.meta.url), "utf8")));
console.log(`sweep bh10-chat-effect-names: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
