// node scripts/sweep-checks/bh7-tactics-scene.mjs  (bughunt 7: tactical combat and the scene the GM has open)
// BH7-1: the map module reads and writes only the scene the executing GM has OPEN, and its zone keys ("z1", "z2") repeat from scene to
// scene. D39 (spec 7.3) says nothing positional is asked when the fight's scene is not the open one, but usable() only counted the open
// scene's zones, and a zone write (a round-point fire, an undo) went into whatever scene the GM was looking at.
// BH7-2: a summoned group got no `level`, and its token data was built against the GM's viewed scene: on a map with scene levels it
// arrived on the initial level instead of its owner's.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const dir = dirname(fileURLToPath(import.meta.url));

const applied = [];
const zonesApi = { keys: () => ["z1", "z2"], zoneOfToken: () => ({ zone: "z1", spot: "z1" }), range: () => ({ total: 0 }), canWrite: () => true,
  apply: async (op) => { applied.push(op); return { ok: true, changed: true, inverse: { op: "batch", ops: [] } }; } };
globalThis.game = { modules: { get: (id) => (id === "moinen-maps" ? { active: true, api: { zones: zonesApi } } : null) } };
globalThis.canvas = { scene: { id: "A" } };
const Zones = await import("../tactics/zones-adapter.mjs");
const fight = { scene: { id: "A" }, combatants: [{ sceneId: "A" }] };
const unlinked = { scene: null, combatants: [{ sceneId: "A" }] };
const inverse = { t: "zones", isInverse: true, op: { op: "batch", ops: [] } };

ck("the fight's scene open: the map is asked", Zones.usable(fight) === true);
ck("the fight's scene open: an undo is written", (await Zones.perform(inverse, fight)).ok === true && applied.length === 1);
canvas.scene = { id: "B" };
ck("another scene open: the map is not asked", Zones.usable(fight) === false);
ck("another scene open, combat without a scene link: the combatants' scene decides", Zones.usable(unlinked) === false);
const r = await Zones.perform(inverse, fight);
ck("another scene open: nothing is written", r.ok === false && r.reason === "otherScene" && applied.length === 1);
ck("a fight that names no scene keeps the map", Zones.usable({ scene: null, combatants: [] }) === true);
const engine = readFileSync(join(dir, "../tactics/engine.mjs"), "utf8");
ck("the executor names the fight to the map (facts and writes)", /Zones\.usable\(combat\)/.test(engine) && /Zones\.perform\(e, combat\)/.test(engine) && !/Zones\.usable\(\)/.test(engine));
const lang = readFileSync(join(dir, "../tactics/lang.mjs"), "utf8");
ck("the refusal is worded in both languages", (lang.match(/"ITAC\.reason\.otherScene":/g) ?? []).length === 2);

/* BH7-3 (live 2026-12-15): an undo with another scene open marked the map write "undone" although the map refused it, so it could
   never be taken back again. It is refused whole instead. */
const { opUndo } = await import("../tactics/engine-gm-pure.mjs");
const log = { list: [{ id: "x1", state: "closed", round: 1, ops: [{ t: "zones", op: { op: "zone", zone: "z1", patch: {} }, inverse: { op: "zone", zone: "z1", patch: {} } }] }, { id: "x2", state: "closed", round: 1, ops: [] }] };
const X = { log, state: { stack: [] }, host: { mapOpen: () => Zones.fightMapOpen(fight) }, failed: [] };
globalThis.game.scenes = new Map([["A", {}], ["B", {}]]);
const u = await opUndo(X, { tx: "x1" });
ck("another scene open: an undo that reaches a map write is refused", u.ok === false && u.error?.code === "illegal" && u.error.params.reason === "otherScene");
ck("and nothing is marked undone", X.log.list.every((x) => x.state === "closed"));
globalThis.game.scenes = new Map([["B", {}]]);
ck("the fight's scene deleted: the undo is not blocked for ever", Zones.fightMapOpen(fight) === true);
ck("the executor tells the engine whether the map is open", /mapOpen: \(\) => Zones\.fightMapOpen\(combat\)/.test(engine));

/* BH7-2 */
canvas.scene = { id: "B" };
const made = [];
let asked = null;
const coll = (list) => Object.assign(list, { get: (id) => list.find((x) => x.id === id) ?? null });
const scene = { id: "A", grid: { size: 100 }, tokens: coll([]), createEmbeddedDocuments: async (_t, list) => list.map((d) => ({ ...d, id: `tk${made.push(d)}` })), deleteEmbeddedDocuments: async () => {} };
const ownerToken = { x: 100, y: 100, elevation: 10, level: "upperLevel000001", width: 1, height: 1, hidden: false, disposition: 1, parent: scene };
const template = { id: "tpl", type: "minions", flags: { "invincible-plus-ultra": { tactics: { summonTemplate: true } } },
  getTokenDocument: async (data, options) => { asked = { data, options }; return { toObject: () => ({ ...data }) }; } };
game.actors = [template];
game.user = { id: "gm", isGM: true };
zonesApi.zoneOfToken = () => null;
const combatants = coll([{ id: "cbOwner", name: "Owner", token: ownerToken, actor: { ownership: {} } }]);
const combat = { id: "c1", scene: { id: "A" }, combatants, createEmbeddedDocuments: async (_t, list) => list.map((d) => ({ ...d, id: "cbNew" })) };
globalThis.ui = { notifications: { warn: () => {} } };
const Summons = await import("../tactics/summons.mjs");
const out = await Summons.perform(combat, { t: "summonCreate", owner: "cbOwner", members: 3 }, () => {});
ck("the group is summoned", out?.op?.t === "summon+" && made.length === 1);
ck("on the owner's scene level", made[0]?.level === "upperLevel000001");
ck("its token data is built for the fight's scene, not the viewed one", asked?.options?.parent === scene);

console.log(`sweep bh7-tactics-scene: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
