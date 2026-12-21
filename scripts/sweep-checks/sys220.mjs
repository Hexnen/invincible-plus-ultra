// node scripts/sweep-checks/sys220.mjs  (SYS220: what the Invincible system 2.2.0 changed under the module)
// 1) The "Damage Taken" sentence gained "(attack damage: X | armor: Y)" and a no-damage card was added: the readers of the card still take the
//    damage and the injury from it, in the old and in the new wording (old cards stay in the worlds' chat logs).
// 2) The critical injuries' effects now use the keys "bonus.<attribute>", so system.bonuses carries their penalty per attribute: the tactics
//    engine applies a resolved injury itself (the worst penalty only [B2709]) and must not count its sheet effect a second time.
import { damageFacts } from "../log/capture-pure.mjs";
import { damageLine } from "../tokenreact/pure.mjs";
import { sheetBonuses } from "../tactics/system-adapter.mjs";

globalThis.fromUuid ??= async () => null;      // the injury table is not in node: an unresolved injury stays unresolved
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const OLD = "<p><strong>Rex</strong> took <strong>3</strong> damage.</p>";
const NEW = "<p><strong>Rex</strong> took <strong>3</strong> damage (attack damage: 5 | armor: 2).</p>";
const CI = "<p>They also took <strong>Bruised!</strong> critical injury.</p>";
const PL = "<p><strong>Rex</strong>: otrzymane obrażenia: <strong>3</strong> (obrażenia ataku: 5 | pancerz: 2).</p>";

/* 1: the card's readers */
ck("A1 log/stats: old sentence", eq(damageFacts(OLD), { name: "Rex", amount: 3, injury: "" }));
ck("A2 log/stats: new sentence", eq(damageFacts(NEW), { name: "Rex", amount: 3, injury: "" }));
ck("A3 log/stats: new sentence + injury", eq(damageFacts(NEW + CI), { name: "Rex", amount: 3, injury: "Bruised!" }));
ck("A4 log/stats: Polish sentence", eq(damageFacts(PL + CI), { name: "Rex", amount: 3, injury: "Bruised!" }));
ck("A5 token reaction: old", eq(damageLine(OLD), { taken: 3, broken: false }));
ck("A6 token reaction: new", eq(damageLine(NEW), { taken: 3, broken: false }));
ck("A7 token reaction: new + injury", eq(damageLine(NEW + CI), { taken: 3, broken: true }));

/* 2: sheet bonuses next to the engine's own injury penalty */
const actor = (items, bonuses) => ({ type: "npc", items, system: { bonuses } });
const inj = (name, crit) => ({ type: "criticalInjury", name, flags: crit == null ? {} : { "invincible-plus-ultra": { tactics: { crit } } } });
const KIT = { sheetSkip: [] };
const b = { fighting: { "Bruised!": -2, "Martial Training": 1 }, agility: { "Bruised!": -2 }, strength: { "Bruised!": -2 } };
ck("B1 a resolved injury's effect is left to the engine", eq(sheetBonuses(actor([inj("Bruised!", 4)], b), KIT), { fighting: 1 }));
ck("B2 an injury the table does not resolve keeps its sheet effect", eq(sheetBonuses(actor([inj("Bruised!", null)], b), KIT), { fighting: -1, agility: -2, strength: -2 }));
ck("B3 no injuries: every effect counts", eq(sheetBonuses(actor([], { fighting: { Gear: 1 } }), KIT), { fighting: 1 }));
ck("B4 the old 2.1.8 keys never reached the attributes", eq(sheetBonuses(actor([], { "system.attributes.fighting.value": { "Bruised!": -2 } }), KIT), {}));

console.log(`sweep sys220: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
