// node scripts/sweep-checks/splatter.mjs -- scripts/gore/splatter.mjs: RSA's health reads answer an Invincible actor's Health (people,
// and vehicles that leak oil; never challenges), only while RSA knows none itself (its adapter, the GM's mapping), once per page, never for another
// system; the original answers stay for everything else.
import process from "node:process";
import { bodyHealth, healthShare, install, NO_BLOOD, OIL, OIL_TYPES, splatHealth, splatterActive, withOil } from "../gore/splatter.mjs";

let n = 0, f = 0;
const ck = (name, ok) => { n++; if (!ok) { f++; console.log(`FAIL ${name}`); } };
const actor = (type, value, max) => ({ documentName: "Actor", type, system: { derived: { health: { value, max }, resolve: { value: 1, max: 4 } } } });

ck("a hero's Health", JSON.stringify(bodyHealth(actor("superhero", 3, 5))) === JSON.stringify({ current: 3, maximum: 5 }));
ck("share: 3/5", Math.abs(healthShare(actor("npc", 3, 5)) - 0.6) < 1e-9);
ck("share clamped 0..1", healthShare(actor("superhero", 9, 5)) === 1 && healthShare(actor("superhero", -1, 5)) === 0);
ck("minions bleed (10 = how many are left)", healthShare(actor("minions", 4, 10)) === 0.4);
ck("challenge and vehicle: no body", NO_BLOOD.every((t) => bodyHealth(actor(t, 1, 5)) === null));
ck("no max: null", healthShare(actor("superhero", 0, 0)) === null && healthShare({ type: "npc", system: {} }) === null && healthShare(null) === null);

const orig = { getPercent: () => "orig", getCurrent: () => "orig", getMaximum: () => "orig", getTotal: () => "orig", damage: () => "orig" };
let mapped = false, adapter = "none";
const api = { health: { ...orig }, config: { get: () => ({ paths: { health: mapped ? { current: { source: "path", path: "x" } } : {} } }), describeField: () => ({ kind: adapter }) } };
ck("another system: not installed", install(api, "dnd5e") === false && api.health.getPercent === orig.getPercent);
ck("installed once", install(api, "invincible") === true && install(api, "invincible") === false);
const hero = actor("superhero", 2, 4);
ck("percent / current / maximum / total", api.health.getPercent(hero, { temporary: false }) === 0.5 && api.health.getCurrent(hero) === 2 && api.health.getMaximum(hero) === 4 && api.health.getTotal(hero) === 2);
ck("writes untouched", api.health.damage(hero, 1) === "orig");
ck("a challenge: null (no blood)", api.health.getPercent(actor("challenge", 1, 6)) === null);
ck("a vehicle: its hull for Splatter (oil), still no body for the sheet", api.health.getPercent(actor("vehicle", 3, 6)) === 0.5 && api.health.getMaximum(actor("vehicle", 3, 6)) === 6 && healthShare(actor("vehicle", 3, 6)) === null);
ck("not an actor: the original", api.health.getPercent({ documentName: "Item" }) === "orig");
mapped = true;
ck("the GM mapped health in RSA: RSA answers", api.health.getPercent(hero) === "orig");
mapped = false; adapter = "path";
ck("RSA got an adapter for the system: RSA answers", api.health.getPercent(hero) === "orig");
adapter = "none";
ck("splatHealth: vehicle yes, challenge no", JSON.stringify(splatHealth(actor("vehicle", 1, 4))) === JSON.stringify({ current: 1, maximum: 4 }) && splatHealth(actor("challenge", 1, 4)) === null);
ck("oil: a #rrggbbaa colour Splatter parses, near-black", /^#[0-9a-f]{8}$/.test(OIL) && [1, 3, 5].every((i) => parseInt(OIL.slice(i, i + 2), 16) < 0x30) && OIL_TYPES.includes("vehicle"));
ck("withOil adds the missing row, keeps the others", JSON.stringify(withOil({ beast: "#a51414d8" })) === JSON.stringify({ beast: "#a51414d8", vehicle: OIL }) && withOil(null)?.vehicle === OIL);
ck("withOil never touches a row the GM has (any colour)", withOil({ vehicle: "#ff0000ff" }) === null);
ck("splatterActive: no game, false", splatterActive() === false);
ck("no RSA: nothing", install(null, "invincible") === false && install({}, "invincible") === false);

console.log(`sweep splatter: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
