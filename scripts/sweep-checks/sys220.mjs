// node scripts/sweep-checks/sys220.mjs  (SYS220: what the Invincible system 2.2.0 changed under the module)
// 1) The "Damage Taken" sentence gained "(attack damage: X | armor: Y)" and a no-damage card was added: the readers of the card still take the
//    damage and the injury from it, in the old and in the new wording (old cards stay in the worlds' chat logs).
//    3) (wave 2) the plus-ultra damage card shows "Attack damage X | Armor Y" (Armor "?" for a viewer who may not read the character), the new
//    "Attacked, but no damage taken" card is restyled, logged (damage.blocked) and counted (stats: a dmg fact with tk 0, nd 1, ar = attack damage).
// 2) The critical injuries' effects now use the keys "bonus.<attribute>", so system.bonuses carries their penalty per attribute: the tactics
//    engine applies a resolved injury itself (the worst penalty only [B2709]) and must not count its sheet effect a second time.
import { readFileSync } from "node:fs";
import { damageFacts, attackArmor } from "../log/capture-pure.mjs";
import { damageCardKind } from "../i18n/sys-labels.mjs";
import * as SP from "../stats/pure.mjs";
import * as SM from "../stats/model.mjs";
import * as EV from "../log/events.mjs";
import { EN as LEN, PL as LPL } from "../log/lang.mjs";
import { sentenceText } from "../log/ui/rows.mjs";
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
ck("A2 log/stats: new sentence", eq(damageFacts(NEW), { name: "Rex", amount: 3, injury: "", atk: 5, armor: 2 }));
ck("A3 log/stats: new sentence + injury", eq(damageFacts(NEW + CI), { name: "Rex", amount: 3, injury: "Bruised!", atk: 5, armor: 2 }));
ck("A4 log/stats: Polish sentence", eq(damageFacts(PL + CI), { name: "Rex", amount: 3, injury: "Bruised!", atk: 5, armor: 2 }));
ck("A5 token reaction: old", eq(damageLine(OLD), { taken: 3, broken: false }));
ck("A6 token reaction: new", eq(damageLine(NEW), { taken: 3, broken: false }));
ck("A7 token reaction: new + injury", eq(damageLine(NEW + CI), { taken: 3, broken: true }));

/* 3: the attack damage | Armor ending, the no-damage card (wave 2) */
const NONE = "<strong>Rex</strong> was attacked, but got no damage (attack damage: 2 | armor: 4).";              // posted bare (no <p>)
const NONE_PL = "<strong>Rex</strong>: atak bez obrażeń (obrażenia ataku: 2 | Pancerz: 4).";
ck("C1 ending: 2.1.8 sentence has none", attackArmor(OLD) === null);
ck("C2 ending: English hit", eq(attackArmor(NEW + CI), { atk: 5, armor: 2 }));
ck("C3 ending: Polish hit", eq(attackArmor(PL), { atk: 5, armor: 2 }));
ck("C4 ending: no-damage card EN + PL (bare)", eq(attackArmor(NONE), { atk: 2, armor: 4 }) && eq(attackArmor(NONE_PL), { atk: 2, armor: 4 }));
ck("C5 ending: a parenthesis in a name is no ending", attackArmor("<p><strong>Rex (clone)</strong> took <strong>3</strong> damage.</p>") === null);
ck("C6 no-damage facts: amount 0, the attack and the Armor", eq(damageFacts(NONE), { name: "Rex", amount: 0, injury: "", atk: 2, armor: 4 }));
ck("C7 card kinds by flavor, both languages", damageCardKind("Damage Taken") === "hit" && damageCardKind("Otrzymane obrażenia") === "hit"
  && damageCardKind("Attacked, but no damage taken") === "none" && damageCardKind("Atak bez obrażeń") === "none" && damageCardKind("Fighting") === null && damageCardKind("") === null);

/* stats: the loose facts of the cards */
const card = (o) => SP.factsOfDamageCard({ id: "m1", actorId: "T1", attackerId: "A1", time: 5, mode: "public", ...o });
const [h1] = card({ amount: 3, atk: 5, armor: 2, from: 8, to: 5 });
ck("D1 a 2.2.0 hit: taken 3, Armor stopped 2", h1.k === "dmg" && h1.tk === 3 && h1.ar === 2 && !h1.nd);
const [h0] = card({ amount: 3, from: 8, to: 5 });
ck("D2 a 2.1.8 hit: no Armor fact", h0.tk === 3 && !("ar" in h0) && !h0.nd);
const nd = card({ amount: 0, atk: 2, armor: 4, none: true });
ck("D3 a no-damage card: one dmg fact, tk 0, the whole attack stopped, nd", nd.length === 1 && nd[0].k === "dmg" && nd[0].tk === 0 && nd[0].ar === 2 && nd[0].nd === 1 && nd[0].id === "dc_m1" && nd[0].a === "A1");
const ta = SP.tally([...nd, { ...h1, id: "dc_m2" }]);
const lt = ta.get("T1")?.l, la = ta.get("A1")?.l;
ck("D4 tally: the target took 3, its Armor stopped 4, one hit with no damage", lt?.taken === 3 && lt?.armor === 4 && lt?.noDmg === 1);
ck("D5 tally: the attacker dealt 3 (the stopped hit adds nothing)", la?.dealt === 3 && !la?.noDmg);
const names = { t: (k) => k };
const dg = SM.groupsOf(SP.blank(), lt, names).find((g) => g.id === "damage");
const rowOf = (id) => dg?.rows.find((r) => r.id === id);
ck("D6 window: loose Armor is counted now, the no-damage row shows", rowOf("armor")?.cells[1] === "4" && rowOf("noDmg")?.cells[1] === "1");
ck("D7 stats lang: noDmg label + tip in both languages", /"IPU\.Stats\.m\.noDmg": "No damage"/.test(readFileSync(new URL("../stats/lang.mjs", import.meta.url), "utf8"))
  && /"IPU\.Stats\.m\.noDmg": "Bez obrażeń"/.test(readFileSync(new URL("../stats/lang.mjs", import.meta.url), "utf8")));

/* log: damage.blocked */
ck("E1 log: damage.blocked is a known hero damage type", EV.isKnownType("damage.blocked") && EV.typeDef("damage.blocked").cat === "damage");
ck("E2 log: its sentences exist in both languages", ["IPL.Sum.damage.blocked", "IPL.Sum.damage.blocked.att", "IPL.Type.damage.blocked"].every((k) => LEN[k] && LPL[k]));
const ctx = { scope: "hero", userName: () => "GM", actor: () => null, isGM: true, lookupMessage: () => false, notesOn: new Map() };
const ent = (d) => ({ id: "x", k: "damage.blocked", t: 1, u: "u1", d });
const s1 = sentenceText(ent({ msgId: "m", atk: 2, armor: 4 }), ctx), s2 = sentenceText(ent({ msgId: "m", atk: 2, armor: 4, attacker: { name: "Omni" } }), ctx);
ck("E3 log: the sentence names the attack damage and the Armor (and the attacker)", /2/.test(s1) && /4/.test(s1) && /Omni/.test(s2) && s1 !== s2);
ck("E4 log: damage.taken keeps the attack and Armor of a 2.2.0 card", /d\.atk = f\.atk; d\.armor = f\.armor/.test(readFileSync(new URL("../log/scribe.mjs", import.meta.url), "utf8")));

/* the card (DOM, checked live; here its wiring) */
const DU = readFileSync(new URL("../damage-undo.mjs", import.meta.url), "utf8");
ck("F1 card: both flavors are cards", /const kind = damageCardKind\(message\?\.flavor\)/.test(DU));
ck("F2 card: the Armor is '?' for a viewer who may not read", /readable \? String\(calc\.armor\) : "\?"/.test(DU));
ck("F3 card: the no-damage card captures the attacker, not a Health change", /kind === "hit" \? \(HEALTH_SEEN/.test(DU));
const CSS = readFileSync(new URL("../../styles/chat.css", import.meta.url), "utf8");
ck("F4 css: the calc panel and the no-damage form are styled", /\.isp-dmg \.isp-dmg-calc \{/.test(CSS) && /li\.chat-message\.message\.isp-dmg-none/.test(CSS));

/* the capture of the attacker for the no-damage card (the hooks of damage-undo.mjs with a small stand-in for Foundry) */
{
  const hooks = new Map(), clicks = [];
  const G = globalThis, keep = { Hooks: G.Hooks, document: G.document, game: G.game, foundry: G.foundry };
  G.Hooks = { on: (k, fn) => { (hooks.get(k) ?? hooks.set(k, []).get(k)).push(fn); }, once: () => {} };
  G.document = { addEventListener: (t, fn) => { if (t === "click") clicks.push(fn); }, querySelectorAll: () => [] };
  G.foundry = { utils: { getProperty: (o, p) => p.split(".").reduce((v, k) => v?.[k], o) } };
  const roll = { alias: "Omni", speakerActor: { name: "Omni", img: "o.webp", uuid: "Actor.omni" } };
  G.game = { user: { id: "GM1", isGM: true }, messages: { get: (id) => (id === "atk" ? roll : null) }, i18n: { lang: "en", localize: (k) => k, has: () => false, _fallback: {} } };
  const U = await import("../damage-undo.mjs");
  U.installDamageCard();
  const btn = { closest: (s) => (s.includes("data-message-id") ? { dataset: { messageId: "atk" } } : null) };
  clicks.forEach((fn) => fn({ target: { closest: (s) => (s.includes("apply-damage") ? btn : null) } }));
  const target = { id: "rex", uuid: "Actor.rex", system: { derived: { health: { value: 6, max: 8 } } } };
  /* a Health change of the same actor just before must not be taken by the no-damage card (it changed nothing) */
  (hooks.get("preUpdateActor") ?? []).forEach((fn) => fn(target, { "system.derived.health.value": 4 }, {}));
  let got = null;
  const msg = { flavor: "Attacked, but no damage taken", speakerActor: target, updateSource: (d) => { got = d; } };
  (hooks.get("preCreateChatMessage") ?? []).forEach((fn) => fn(msg));
  const dmg = got?.flags?.["invincible-plus-ultra"]?.dmg;
  ck("F5 no-damage card: the attacker is captured", dmg?.attacker?.name === "Omni" && dmg?.attacker?.id === "Actor.omni");
  ck("F6 no-damage card: no Health is attached to it", dmg && !("from" in dmg) && !("to" in dmg));
  Object.assign(G, keep);
}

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
