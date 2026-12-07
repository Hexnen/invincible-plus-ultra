// sweep effects-tab: the pure parts of scripts/effects-tab.mjs (the legacy duration attribute of "New Effect", the group a drop lands in,
// the update that moves an effect into a group) + the system template still carrying the attribute the fix rewrites.
import { readFileSync, existsSync } from "node:fs";
import process from "node:process";
import { legacyDurationAttrs, groupUpdate, groupAt, TEMP_DURATION } from "../effects-tab.mjs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL", m); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 1. legacy attribute -> v14 shape
ok(eq(legacyDurationAttrs({ "data-duration.rounds": "1" }), { set: { "data-duration.value": "1", "data-duration.units": "rounds" }, remove: ["data-duration.rounds"] }), "rounds=1 -> value 1 units rounds");
ok(eq(legacyDurationAttrs({ "data-duration.turns": "3" })?.set, { "data-duration.value": "3", "data-duration.units": "turns" }), "turns");
ok(legacyDurationAttrs({ "data-duration.rounds": "1", "data-duration.value": "2" }) === null, "already v14: untouched");
ok(legacyDurationAttrs({ "data-disabled": "true" }) === null, "no duration attribute: nothing");
ok(legacyDurationAttrs({ "data-duration.rounds": "x" }) === null && legacyDurationAttrs({ "data-duration.rounds": "" }) === null, "junk: nothing");
ok(legacyDurationAttrs(null) === null, "null safe");

// 2. group updates
const exp = { expiry: "turnStart", start: { time: 5 } };
ok(eq(groupUpdate({ disabled: false, temporary: false }, "inactive"), { disabled: true }), "passive -> inactive");
ok(eq(groupUpdate({ disabled: false, temporary: true }, "inactive"), { disabled: true }), "temporary -> inactive keeps its duration");
ok(groupUpdate({ disabled: true, temporary: false }, "inactive") === null, "inactive -> inactive: nothing");
ok(eq(groupUpdate({ disabled: true, temporary: false }, "passive"), { disabled: false }), "inactive -> passive");
ok(eq(groupUpdate({ disabled: true, temporary: true }, "passive"), { disabled: false, duration: { value: null, units: "seconds", expiry: null } }), "inactive timed -> passive clears duration");
ok(eq(groupUpdate({ disabled: false, temporary: true }, "passive"), { duration: { value: null, units: "seconds", expiry: null } }), "temporary -> passive");
ok(eq(groupUpdate({ disabled: false, temporary: false }, "temporary", exp), { duration: { ...TEMP_DURATION, expiry: "turnStart" }, start: { time: 5 } }), "passive -> temporary: 1 round, started now");
ok(eq(groupUpdate({ disabled: true, temporary: true }, "temporary", exp), { disabled: false }), "inactive timed -> temporary: only enabled");
ok(groupUpdate({ disabled: false, temporary: true }, "temporary", exp) === null, "temporary -> temporary: nothing");
ok(groupUpdate({}, "bogus") === null, "unknown group: nothing");
ok(!("start" in groupUpdate({ disabled: false, temporary: false }, "temporary", { expiry: null, start: null })), "no start (item effect): none set");

// 3. groupAt on a fake DOM
const el = (cls, data = {}, prev = null) => ({
  cls, dataset: data, previousElementSibling: prev, parent: null,
  matches(sel) { return sel === ".effects-header[data-effect-type]" ? cls === "effects-header" && !!data.effectType : false; },
  closest(sel) { let e = this; while (e) { if (sel === ".effects-header[data-effect-type]" && e.cls === "effects-header" && e.dataset.effectType) return e; if (sel === "ol.effect-list" && e.cls === "effect-list") return e; e = e.parent; } return null; }
});
const head = el("effects-header", { effectType: "inactive" });
const list = el("effect-list", {}, head);
const row = el("effect", { effectId: "a" }); row.parent = list;
const ctl = el("x"); ctl.parent = row;
ok(groupAt(head) === "inactive", "header");
ok(groupAt(ctl) === "inactive" && groupAt(list) === "inactive", "row / empty list -> its header's group");
ok(groupAt(el("other")) === null && groupAt(null) === null, "elsewhere: null");
ok(groupAt(el("effects-header", { effectType: "weird" })) === null, "unknown type: null");

// 4. the system templates (character AND item sheet) still have the structure groupAt reads and the attribute the fix rewrites
//    (when the attribute goes, fix 1 is a no-op and may be removed)
for (const kind of ["actor", "item"]) {
  const tpl = new URL(`../../../../systems/invincible/templates/${kind}/effects.hbs`, import.meta.url);
  if (!existsSync(tpl)) continue;
  const s = readFileSync(tpl, "utf8");
  ok(/<section[^>]*class='tab effects/.test(s), `system ${kind} template: section.tab.effects`);
  ok(/data-effect-type='\{\{section\.type\}\}'/.test(s), `system ${kind} template: headers carry data-effect-type`);
  ok(/ol class='effect-list'/.test(s), `system ${kind} template: the group's list is ol.effect-list`);
  ok(/data-effect-id='\{\{effect\.id\}\}'/.test(s), `system ${kind} template: rows carry data-effect-id`);
  if (!/data-duration\.rounds/.test(s)) console.log(`note: the system ${kind} template no longer has data-duration.rounds (fix 1 is idle there)`);
}
// 5. wiring: installed once, and the drag between groups is not limited to actor sheets (every sheet with an Effects tab)
const mod = readFileSync(new URL("../module.js", import.meta.url), "utf8");
ok(/import \{ installEffectsTab \} from "\.\/effects-tab\.mjs"/.test(mod) && /\ninstallEffectsTab\(\);/.test(mod), "module.js installs the effects tab");
const src = readFileSync(new URL("../effects-tab.mjs", import.meta.url), "utf8");
const install = src.slice(src.indexOf("export function installEffectsTab"));
ok(/patchDrop\(app\);/.test(install) && /bindHighlight\(element, app\);/.test(install) && !/classList\.contains\("actor"\)/.test(install), "drag between groups on every Invincible sheet with an Effects tab, not only actors");
ok(/const fromHere = FROM_HERE\.has\(event\)/.test(src) && /if \(dragFrom === element\) FROM_HERE\.add\(ev\)/.test(src), "only an effect dragged from this same sheet changes group (marked at the drop, read after the system's await)");
ok(/lendItemId\(row, app\?\.document\)/.test(src) && /row\.dataset\.itemId = parentId/.test(src) && /delete row\.dataset\.itemId/.test(src), "an item's effect on the character sheet gets data-item-id for its dragstart only");
const actorTpl = new URL("../../../../systems/invincible/templates/actor/effects.hbs", import.meta.url);
if (existsSync(actorTpl) && /data-item-id/.test(readFileSync(actorTpl, "utf8"))) console.log("note: the system actor effects template now has data-item-id (lendItemId is idle)");

console.log(`sweep effects-tab: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
