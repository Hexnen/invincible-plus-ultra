// node scripts/sweep-checks/injury-keys.mjs  (INJKEYS: the critical injuries' effect keys of Invincible 2.2.0, scripts/injury-keys.mjs)
// A  the key map (every old shape -> bonus.<attribute>; nothing else), versions, the changes' place in v13 / v14 effect sources
// B  a fake world run of the migrator: the gates (system version, the option, the active GM's acting page), exactly the injury effects
//    rewritten (world items, actors' items and own effects, unlinked token deltas, unlocked world packs), foreign effects and new keys
//    untouched, a locked pack skipped and named, one batched update per parent, one notification, a second run changes nothing
// C  the creation guard (an injury item created with the old keys), D the wiring (loader, table window row)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as K from "../injury-keys.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const info0 = console.info, warn0 = console.warn, infos = [];
console.info = (...a) => infos.push(a.join(" "));

/* A */
const ATTRS = ["fighting", "agility", "strength", "reason", "intuition", "presence"];
for (const a of ATTRS) ck(`A1 ${a}`, K.newKey(`bonus.system.attributes.${a}.value`) === `bonus.${a}`);
for (const k of ["bonus.fighting", "system.attributes.fighting.value", "bonus.system.attributes.fighting.max", "bonus.armorProtection", "bonus.system.derived.slugfest.bonus", "", null, undefined, "xbonus.system.attributes.fighting.value"])
  ck(`A2 not an old key: ${k}`, K.newKey(k) === null);
ck("A3 versions", K.versionAtLeast("2.2.0", "2.2.0") && K.versionAtLeast("2.2.1", "2.2.0") && K.versionAtLeast("2.10.0", "2.2.0") && K.versionAtLeast("3.0", "2.2.0")
  && !K.versionAtLeast("2.1.8", "2.2.0") && !K.versionAtLeast("2.1.99", "2.2.0") && !K.versionAtLeast("", "2.2.0"));
ck("A4 system gate", K.systemWants({ id: "invincible", version: "2.2.0" }) && !K.systemWants({ id: "invincible", version: "2.1.8" }) && !K.systemWants({ id: "dnd5e", version: "5.0.0" }) && !K.systemWants(null));
ck("A5 changes in v14 (system.changes) and v13 (changes)", K.changesPath({ system: { changes: [] } }) === "system.changes" && K.changesPath({ changes: [] }) === "changes" && K.changesPath({}) === null);
{
  const ch = [{ key: "bonus.system.attributes.fighting.value", value: -2, type: "add", phase: "initial", priority: null }, { key: "bonus.attack", value: 1, type: "add" }];
  const r = K.fixChanges(ch);
  ck("A6 only the old key changes, the rest of each change is kept", r.n === 1 && eq(r.changes, [{ key: "bonus.fighting", value: -2, type: "add", phase: "initial", priority: null }, ch[1]]) && ch[0].key === "bonus.system.attributes.fighting.value");
  ck("A7 nothing old: null", K.fixChanges([{ key: "bonus.fighting", value: -2 }]) === null && K.fixChanges(null) === null);
}

/* B: a fake world */
const OLD = (a, v = -2) => ({ key: `bonus.system.attributes.${a}.value`, value: v, priority: null, type: "add", phase: "initial" });
const NEW = (a, v = -2) => ({ key: `bonus.${a}`, value: v, priority: null, type: "add", phase: "initial" });
let calls = [];
let idn = 0;
const eff = (changes, extra = {}) => ({ _source: { _id: `E${++idn}`, name: "eff", img: "icons/x.svg", origin: null, system: { changes }, disabled: false, flags: { other: { keep: 1 } }, ...extra } });
const v13eff = (changes, extra = {}) => ({ _source: { _id: `E${++idn}`, name: "eff13", img: "icons/x.svg", changes, ...extra } });
class Doc {
  constructor(name, type, effects = [], items = []) { this.name = name; this.type = type; this.effects = effects; this.items = items; this.uuid = name; this._source = { _id: name }; this.id = name; }
  async updateEmbeddedDocuments(kind, ups, opts) {
    calls.push({ parent: this.name, kind, n: ups.length, opts });
    for (const u of ups) {
      const e = this.effects.find((x) => x._source._id === u._id);
      for (const [p, v] of Object.entries(u)) { if (p === "_id") continue; if (p === "changes") e._source.changes = v; else e._source.system.changes = v; }
    }
    return ups;
  }
}
const INJ_ICON = K.INJURY_ICON;
function world() {
  idn = 0;
  const bruised = new Doc("Item:Bruised", "criticalInjury", [eff([OLD("fighting"), OLD("agility"), OLD("strength")])]);
  const crushed = new Doc("Item:Crushed", "criticalInjury", [eff([NEW("fighting")])]);                    // already new: untouched
  const gear = new Doc("Item:Gear", "gear", [eff([OLD("fighting", 1)])]);                                  // another module's effect: untouched
  const gearIcon = new Doc("Item:Odd", "gear", [eff([OLD("reason")], { img: INJ_ICON })]);                // an injury effect on an odd item: fixed
  const v13 = new Doc("Item:V13", "criticalInjury", [v13eff([OLD("presence")])]);
  const actInj = new Doc("Actor:Rex/Item:Hurt", "criticalInjury", [eff([OLD("intuition", -3)])]);
  const actOwnInj = eff([OLD("fighting")], { origin: "Actor.rex.Item.hurt" });                            // actor's own effect from an injury
  const actOwnForeign = eff([OLD("strength", 2)], { origin: "Actor.rex.Item.belt" });                     // actor's own effect from gear
  const rex = new Doc("Actor:Rex", "hero", [actOwnInj, actOwnForeign], [actInj, new Doc("Actor:Rex/Item:Belt", "gear", [eff([OLD("agility", 1)])])]);
  const npcBase = new Doc("Actor:Npc", "npc", [], [new Doc("Actor:Npc/Item:Base", "criticalInjury", [eff([NEW("strength")])])]);
  /* an unlinked token: its synthetic actor has one inherited item (base, not in the delta) and one of its own (in the delta) */
  const inherited = new Doc("Token:T1/Item:Inherited", "criticalInjury", [eff([OLD("agility")])]); inherited._source = { _id: "inh" };
  const deltaInj = new Doc("Token:T1/Item:Delta", "criticalInjury", [eff([OLD("strength")])]); deltaInj._source = { _id: "dlt" };
  const synth = new Doc("Token:T1/Actor", "npc", [], [inherited, deltaInj]);
  const linked = new Doc("Token:T2/Actor", "hero", [], [new Doc("Token:T2/Item", "criticalInjury", [eff([OLD("fighting")])])]);
  const scenes = [{ tokens: [{ actorLink: false, actor: synth, delta: { _source: { items: [{ _id: "dlt" }], effects: [] } } }, { actorLink: true, actor: linked, delta: null }] }];
  const pack = (id, packageType, locked, docs, documentName = "Item") => ({ collection: id, metadata: { packageType, id }, documentName, locked, getDocuments: async () => docs });
  const unlockedDoc = new Doc("Pack:world.inj/Item:A", "criticalInjury", [eff([OLD("fighting")])]);
  const lockedDoc = new Doc("Pack:world.old/Item:B", "criticalInjury", [eff([OLD("fighting")])]);
  const sysDoc = new Doc("Pack:invincible.x/Item:C", "criticalInjury", [eff([OLD("fighting")])]);
  const packActor = new Doc("Pack:world.chars/Actor:D", "hero", [], [new Doc("Pack:world.chars/Actor:D/Item:I", "criticalInjury", [eff([OLD("reason")])])]);
  const packs = [pack("world.inj", "world", false, [unlockedDoc]), pack("world.old", "world", true, [lockedDoc]), pack("invincible.x", "system", false, [sysDoc]),
    pack("world.chars", "world", false, [packActor], "Actor"), pack("world.scenes", "world", false, [{}], "Scene")];
  const resolve = (o) => (o === "Actor.rex.Item.hurt" ? { type: "criticalInjury" } : o === "Actor.rex.Item.belt" ? { type: "gear" } : null);
  return { game: { system: { id: "invincible", version: "2.2.0" }, items: [bruised, crushed, gear, gearIcon, v13], actors: [rex, npcBase], scenes, packs },
    resolve, d: { bruised, crushed, gear, gearIcon, v13, actInj, actOwnInj, actOwnForeign, rex, npcBase, inherited, deltaInj, linked, unlockedDoc, lockedDoc, sysDoc, packActor } };
}
const keysOf = (e) => (e._source.system?.changes ?? e._source.changes).map((c) => c.key);
let notes = [];
const env = (W, over = {}) => ({ game: W.game, ui: { notifications: { info: (m) => notes.push(m) } }, enabled: () => true, isWriter: () => true, confirm: async () => true, resolve: W.resolve, ...over });

{
  const W = world(); calls = []; notes = [];
  W.game.system.version = "2.1.8";
  const r = await K.migrate(env(W));
  ck("B1 system 2.1.8: nothing runs, nothing written, nobody told", r.ran === false && r.why === "system" && calls.length === 0 && notes.length === 0 && keysOf(W.d.bruised.effects[0])[0].startsWith("bonus.system."));
}
{
  const W = world(); calls = []; notes = [];
  const r = await K.migrate(env(W, { enabled: () => false }));
  ck("B2 option off: nothing runs", r.ran === false && r.why === "off" && calls.length === 0 && notes.length === 0);
}
{
  const W = world(); calls = []; notes = [];
  const r = await K.migrate(env(W, { isWriter: () => false }));
  ck("B3 not the active GM's acting page (a player, a second GM, a sibling tab): nothing runs", r.ran === false && r.why === "writer" && calls.length === 0 && notes.length === 0);
}
{
  const W = world(); calls = []; notes = [];
  const r = await K.migrate(env(W, { confirm: async () => false }));
  ck("B4 lost the writer before the write (the fence): nothing written", r.ran === false && calls.length === 0 && notes.length === 0);
}
{
  const W = world(), D = W.d; calls = []; notes = []; infos.length = 0;
  const before = JSON.stringify(D.bruised.effects[0]._source);
  const r = await K.migrate(env(W));
  ck("B5 world injury item fixed (all three keys)", eq(keysOf(D.bruised.effects[0]), ["bonus.fighting", "bonus.agility", "bonus.strength"]));
  const after = JSON.parse(JSON.stringify(D.bruised.effects[0]._source)), was = JSON.parse(before);
  was.system.changes = was.system.changes.map((c) => ({ ...c, key: K.newKey(c.key) }));
  ck("B6 everything else of the effect is kept (values, type, phase, flags, name, img)", eq(after, was));
  ck("B7 already-new keys untouched (no update sent)", eq(keysOf(D.crushed.effects[0]), ["bonus.fighting"]) && !calls.some((c) => c.parent === "Item:Crushed"));
  ck("B8 another module's effect with the old shape on a gear item untouched", keysOf(D.gear.effects[0])[0] === "bonus.system.attributes.fighting.value" && !calls.some((c) => c.parent === "Item:Gear"));
  ck("B9 an injury effect (icon) on another item type fixed", eq(keysOf(D.gearIcon.effects[0]), ["bonus.reason"]));
  ck("B10 v13 source (changes on the effect) fixed in place", eq(keysOf(D.v13.effects[0]), ["bonus.presence"]));
  ck("B11 actor's embedded injury fixed", eq(keysOf(D.actInj.effects[0]), ["bonus.intuition"]));
  ck("B12 actor's own effect from an injury fixed, from gear untouched", eq(keysOf(D.actOwnInj), ["bonus.fighting"]) && keysOf(D.actOwnForeign)[0] === "bonus.system.attributes.strength.value");
  ck("B13 actor's gear effect untouched", !calls.some((c) => c.parent === "Actor:Rex/Item:Belt"));
  ck("B14 unlinked token: its delta's injury fixed, the inherited one left to the base actor", eq(keysOf(D.deltaInj.effects[0]), ["bonus.strength"]) && keysOf(D.inherited.effects[0])[0].startsWith("bonus.system."));
  ck("B15 a linked token is the world actor (not walked twice through the scene)", !calls.some((c) => c.parent.startsWith("Token:T2")));
  ck("B16 unlocked world packs fixed (items and actors' items)", eq(keysOf(D.unlockedDoc.effects[0]), ["bonus.fighting"]) && eq(keysOf(D.packActor.items[0].effects[0]), ["bonus.reason"]));
  ck("B17 locked world pack skipped and named; the system's pack never touched", keysOf(D.lockedDoc.effects[0])[0].startsWith("bonus.system.") && eq(r.tally.locked, ["world.old"]) && keysOf(D.sysDoc.effects[0])[0].startsWith("bonus.system.")
    && infos.some((l) => /locked/.test(l) && /world\.old/.test(l)));
  const parents = calls.map((c) => c.parent);
  ck("B18 one batched update per parent document, ActiveEffect only, tagged", new Set(parents).size === parents.length && calls.every((c) => c.kind === "ActiveEffect" && c.opts?.["invincible-plus-ultra"]?.injuryKeys === true)
    && calls.find((c) => c.parent === "Item:Bruised").n === 1 && calls.find((c) => c.parent === "Actor:Rex").n === 1);
  ck(`B19 the count: 8 effects in 8 documents (${r.written}, ${r.tally.docs})`, r.written === 8 && r.tally.docs === 8 && r.tally.keys === 10 && r.tally.foreign === 3);
  ck("B20 one notification with the count, one console line with the counts", notes.length === 1 && /\b8\b/.test(notes[0]) && infos.filter((l) => /rewritten/.test(l)).length === 1);
  calls = []; notes = []; infos.length = 0;
  const r2 = await K.migrate(env(W));
  ck("B21 second run: nothing to do, nothing written, silent (the locked pack line aside)", r2.ran === true && r2.written === 0 && calls.length === 0 && notes.length === 0 && !infos.some((l) => /rewritten/.test(l)));
}
{
  const W = world(); calls = []; notes = [];
  W.game.items = []; W.game.actors = []; W.game.scenes = []; W.game.packs = [];
  const r = await K.migrate(env(W));
  ck("B22 an empty world: silent", r.ran && r.written === 0 && notes.length === 0 && calls.length === 0);
}
{
  const W = world(); calls = []; notes = [];
  W.d.bruised.updateEmbeddedDocuments = async () => { throw new Error("denied"); };
  console.warn = () => {};
  const r = await K.migrate(env(W));
  console.warn = warn0;
  ck("B23 one parent refusing the write does not stop the others, and is not counted", r.written === 7 && keysOf(W.d.actInj.effects[0])[0] === "bonus.intuition");
}

/* C: the creation guard */
{
  const src = { type: "criticalInjury", effects: [{ _id: "x", img: "a", system: { changes: [OLD("fighting"), NEW("agility")] }, flags: { k: 1 } }] };
  const r = K.fixItemSource(src);
  ck("C1 an injury item created with old keys gets the new ones (the rest kept, the source not mutated)", r?.n === 1 && eq(r.effects[0].system.changes.map((c) => c.key), ["bonus.fighting", "bonus.agility"]) && r.effects[0].flags.k === 1
    && src.effects[0].system.changes[0].key.startsWith("bonus.system."));
  ck("C2 not an injury, or nothing old: null", K.fixItemSource({ type: "gear", effects: src.effects }) === null && K.fixItemSource({ type: "criticalInjury", effects: [{ system: { changes: [NEW("fighting")] } }] }) === null);
  ck("C3 planEffect: foreign old keys are reported, never planned", eq(K.planEffect({ _id: "e", system: { changes: [OLD("fighting")] } }, { parentType: "gear" }), { foreign: 1 }));
}

/* D: wiring */
{
  const L = await import("../loader.mjs");
  ck("D1 the loader starts it once with the phases", L.AREAS.filter((a) => a.path === "./injury-keys.mjs" && a.phases).length === 1);
  const T = await import("../table/defs.mjs");
  ck("D2 the table window has its row (own words, Interface > Sheets)", T.rowById("interface.injuryKeys")?.key === K.KEY && T.rowById("interface.injuryKeys")?.own === true);
  const src = readFileSync(join(root, "injury-keys.mjs"), "utf8");
  ck("D3 world option, on by default, hidden from Foundry's own list", /scope: "world", config: false, type: Boolean, default: true/.test(src));
  ck("D4 the writer comes from sync-local (active GM's acting page), no moinens-mcp, no local paths", /role\.duty\("activeGM"/.test(src) && !/moinens-mcp|[A-Z]:[\\/]|localhost/i.test(src.replace(/\/\*[\s\S]*?\*\//g, "")));
}

console.info = info0;
console.log(`sweep injury-keys: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
