// node scripts/sweep-checks/sheet-sounds.mjs -- the sheet sounds (scripts/sheet-sounds.mjs; the owner, 2026-12-07): the Invincible preset for
// SoundPads' interface sounds (api.ui). Checks the pure press classifier (tab / delete / button / nothing, one sound per press), the preset's
// files exist in the installed packs when they are installed, and the soft integration (no static import of SoundPads, the option is the
// table's).
import { readFileSync, existsSync } from "node:fs";
import process from "node:process";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

const S = await import("../sheet-sounds.mjs");

/* ---- a tiny DOM: closest() over a parent chain with the few selector forms the classifier uses ---- */
function node(tag, { attrs = {}, cls = [], parent = null, disabled = false } = {}) {
  const el = { tagName: tag.toUpperCase(), attrs, cls: new Set(cls), parent, disabled };
  el.dataset = Object.fromEntries(Object.entries(attrs).filter(([k]) => k.startsWith("data-")).map(([k, v]) => [k.slice(5).replace(/-(\w)/g, (_, c) => c.toUpperCase()), v]));
  el.classList = { contains: (c) => el.cls.has(c) };
  el.getAttribute = (k) => attrs[k] ?? null;
  el.matches = (sel) => sel.split(",").map((s) => s.trim()).some((s) => matchOne(el, s));
  el.closest = (sel) => { for (let e = el; e; e = e.parent) if (e.matches(sel)) return e; return null; };
  el.contains = (o) => { for (let e = o; e; e = e.parent) if (e === el) return true; return false; };
  return el;
}
function matchOne(el, s) {
  // "nav.tabs [data-tab]" / "nav.sheet-tabs [data-tab]": descendant form
  const parts = s.split(/\s+/);
  if (parts.length === 2) { if (!simple(el, parts[1])) return false; for (let e = el.parent; e; e = e.parent) if (simple(e, parts[0])) return true; return false; }
  return simple(el, s);
}
function simple(el, s) {
  const m = /^([a-z-]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)((?::not\(\[[^\]]+\]\))*)$/.exec(s);
  if (!m) return false;
  if (m[1] && el.tagName !== m[1].toUpperCase()) return false;
  for (const c of m[2].split(".").filter(Boolean)) if (!el.cls.has(c)) return false;
  for (const a of m[3].match(/\[[^\]]+\]/g) ?? []) {
    const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(a);
    if (!(k in el.attrs)) return false;
    if (v !== undefined && el.attrs[k] !== v) return false;
  }
  for (const a of m[4].match(/\[[^\]]+\]/g) ?? []) {
    const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(a);
    if (k in el.attrs && (v === undefined || el.attrs[k] === v)) return false;
  }
  return true;
}

const root = node("div", { cls: ["application", "invincible", "actor"] });
const nav = node("nav", { cls: ["tabs", "sheet-tabs"], parent: root });
const tabOff = node("a", { attrs: { "data-action": "tab", "data-tab": "features" }, parent: nav });
const tabOn = node("a", { attrs: { "data-action": "tab", "data-tab": "personal" }, cls: ["active"], parent: nav });
const tabIcon = node("i", { parent: tabOff });
const rowItem = node("li", { attrs: { "data-document-class": "Item", "data-item-id": "x" }, parent: root });
const del = node("a", { attrs: { "data-action": "deleteDoc" }, parent: rowItem });
const delIcon = node("i", { parent: del });
const rowFx = node("li", { attrs: { "data-document-class": "ActiveEffect" }, parent: root });
const delFx = node("a", { attrs: { "data-action": "deleteDoc" }, parent: rowFx });
const roll = node("a", { attrs: { "data-action": "roll" }, cls: ["rollable"], parent: rowItem });
const btn = node("button", { attrs: { type: "button" }, parent: root });
const btnOff = node("button", { attrs: { type: "button" }, parent: root, disabled: true });
const close = node("button", { attrs: { "data-action": "close" }, parent: root });
const text = node("input", { attrs: { type: "text", name: "name" }, parent: root });
const num = node("input", { attrs: { type: "number" }, parent: root });
const check = node("input", { attrs: { type: "checkbox" }, parent: root });
const sel = node("select", { parent: root });
const plain = node("div", { parent: root });
const outside = node("button", {});

ok(S.classify(tabOff, root) === "tab" && S.classify(tabIcon, root) === "tab", "a tab (or its icon) is a page flip");
ok(S.classify(tabOn, root) === null, "the tab already open: nothing");
ok(S.classify(del, root) === "delete" && S.classify(delIcon, root) === "delete", "deleting an Item: silent at the press (the deletion sounds)");
ok(S.classify(delFx, root) === "delete", "deleting an effect: silent at the press too (the effect's deletion sounds, the owner 2026-12-07)");
ok(S.classify(roll, root) === "button" && S.classify(btn, root) === "button" && S.classify(check, root) === "button", "a roll link, a button, a checkbox: the button sound");
ok(S.classify(btnOff, root) === null, "a disabled button: nothing");
ok(S.classify(close, root) === null, "the window's close button: nothing");
ok([text, num, sel, plain].every((e) => S.classify(e, root) === null), "text and number fields, selects and plain areas: nothing");
ok(S.classify(outside, root) === null, "a control outside the sheet: nothing");

/* ---- an item sheet (every sheet of the system sounds): a boost of a power is an Item, its delete waits for the deletion ---- */
const iroot = node("div", { cls: ["application", "invincible", "item"] });
const boostRow = node("li", { attrs: { "data-uuid": "Actor.a.Item.b" }, parent: iroot });
const delBoost = node("a", { attrs: { "data-action": "deleteBoost", "data-uuid": "Actor.a.Item.b" }, parent: boostRow });
const delAuto = node("a", { attrs: { "data-action": "deleteAutomation" }, parent: iroot });
const itab = node("a", { attrs: { "data-action": "tab", "data-tab": "effects" }, parent: node("nav", { cls: ["sheet-tabs", "tabs"], parent: iroot }) });
ok(S.classify(delBoost, iroot) === "delete", "deleting a boost on a power's sheet: silent at the press (the Item's deletion sounds)");
ok(S.classify(node("a", { attrs: { "data-action": "deleteEffect" }, parent: iroot }), iroot) === "delete", "deleting an effect on an item sheet: silent at the press");
ok(S.classify(delAuto, iroot) === "button" && S.classify(itab, iroot) === "tab", "an item sheet's other buttons and its tabs sound like the actor sheet's");
ok(/\.application\.invincible\.actor/.test(S.SHEET_SEL) && /\.application\.invincible\.item/.test(S.SHEET_SEL), "the sheets: every actor sheet and the item sheet of the system");

ok(S.ownerKey({ documentName: "Actor", uuid: "Actor.a" }) === "Actor.a" && S.ownerKey({ documentName: "Item", uuid: "Actor.a.Item.b", actor: { uuid: "Actor.a" } }) === "Actor.a"
  && S.ownerKey({ documentName: "Item", uuid: "Item.w", actor: null }) === "Item.w" && S.ownerKey(null) === null, "a sheet's owner key: the actor, an owned item's actor, a world item itself");
const srcHooks = rd("sheet-sounds.mjs");
ok(/Hooks\.on\("preDeleteItem"/.test(srcHooks) && /Hooks\.on\("preDeleteActiveEffect"/.test(srcHooks) && /Hooks\.on\("preCreateItem"/.test(srcHooks), "the deletion of an item or an effect and the creation of a dropped item sound (pre* hooks: only the acting seat)");

/* ---- the preset ---- */
ok(["tab", "equip", "unequip", "button"].every((k) => S.CUES[k]?.module && S.CUES[k].files.length), "four cues, each with a pack module and files");
ok(S.CUES.tab.module === "sounds" && S.CUES.tab.files.length === 6 && S.CUES.tab.files.every((f) => /page-flip-0\d\.ogg$/.test(f)), "tab: Zoty's page flip, its six variants");
ok(/equip_armour_1\.ogg$/.test(S.CUES.equip.files[0]) && /unequip_3\.ogg$/.test(S.CUES.unequip.files[0]) && /hit_pierce_1\.ogg$/.test(S.CUES.button.files[0]), "equip armour 1, unequip 3, hit pierce 1");
ok(Object.values(S.CUES).every((c) => (c.level === undefined || (c.level <= -30 && c.level >= -42)) && (c.gain === undefined || (c.gain > 0 && c.gain <= 1))), "quiet levels / gains (interface clicks are frequent)");
ok(S.CUES.tab.gain === 0.75 && S.CUES.unequip.gain === 0.75 && S.CUES.tab.level === undefined && S.CUES.unequip.level === undefined, "tab and delete: a fixed 0.75 (-2.5 dB, the owner 2026-12-07)");
ok(S.CUES.button.level === -34 && S.CUES.equip.level === -31, "button -34 (raised 3 dB, the owner 2026-12-07) and drop -31 unchanged");
for (const [k, c] of Object.entries(S.CUES)) {
  const dir = new URL(`../../../${c.module}/`, import.meta.url);
  if (!existsSync(dir)) continue;      // the pack is not installed here: the cue is silent at run time, nothing to check
  ok(c.files.every((f) => existsSync(new URL(f, dir))), `${k}: every file exists in the installed pack ${c.module}`);
}

ok(/label: tr\("cue"\)\[k\]/.test(rd("sheet-sounds.mjs")) && ["tab", "equip", "unequip", "button"].every((k) => new RegExp(`${k}: "[^"]+", `).test(rd("sheet-sounds.mjs")) || new RegExp(`${k}: "[^"]+" }`).test(rd("sheet-sounds.mjs"))), "every cue gets a name in both languages (SoundPads' per-cue volume sliders)");

/* ---- soft integration, the table's option ---- */
const src = rd("sheet-sounds.mjs");
ok(!/^\s*import[^;]*tabletop-audio-soundpads/m.test(src), "no static import of SoundPads");
ok(/scope: "world", config: false, type: Boolean, default: true/.test(src), "the option is the table's (world, in the table window), on by default");
const D = await import("../table/defs.mjs");
ok(D.ROWS.some((r) => r.key === S.KEY && r.own), "the table window has its row");

console.log(`sweep sheet-sounds: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
