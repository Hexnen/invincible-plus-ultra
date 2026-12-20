// node scripts/check-mcp.mjs -- the MCP bridge actions (mcp.mjs) over a fake api.tactics: the list, the checks before a declaration,
// the requests they send. The rules themselves are the engine's and are checked by tactics/check-*.mjs.
import { ok, eq, done } from "./tactics/testkit.mjs";

const sent = [];
const combatant = (id, name) => ({ id, name, actorId: `a-${id}`, tokenId: `t-${id}`, actor: {} });
const list = [combatant("H1", "Hero"), combatant("N1", "Goon")];
const combat = { id: "C", combatants: Object.assign(list.slice(), { contents: list, get: (id) => list.find((c) => c.id === id) }) };
const state = { round: 1, phase: "turns", mode: "tactical", init: { curMember: "H1" }, statuses: {},
  prompts: { p1: { id: "p1", kind: "reaction", to: "gm", about: "N1", options: [{ id: "block" }, { id: "pass" }] } },
  stack: [{ id: "i1", action: "slugfest", actor: "H1", rolls: { attack: { who: "H1", sixes: 1, pushable: true, messageId: "m1" } } }] };
const row = (id, more = {}) => ({ id, cost: "full", needsTarget: false, disabled: null, ...more });
let running = true, answer = () => ({ ok: true, changed: true, inst: "i2" });
const T = {
  active: () => running, running: () => true, state: () => state, combat: () => combat,
  bar: () => ({ onTurn: true, budget: {}, actions: [row("slugfest", { needsTarget: true }), row("shoot", { disabled: "noAction" })] }),
  order: () => [{ slot: "s1", card: 1, members: ["H1"], current: true }, { slot: "s2", card: 2, members: ["N1"] }],
  budget: () => ({ full: "open", quick: ["open", "open"], onTurn: true }),
  desk: () => ({ info: [], manual: [], waiting: [], journal: [{ id: "tx1", text: "x", undo: { alsoUndoes: 0 } }] }),
  adapter: { actorFacts: () => ({ health: 4, maxHealth: 6, resolve: 2, maxResolve: 3, npc: false }), kitOf: () => ({ weapons: [{ id: "w1", name: "Knife" }] }),
    pushRoll: async (id) => (sent.push({ push: id }), true), acceptRoll: async (id) => (sent.push({ accept: id }), true) },
  request: async (req) => { if (req.op === "preview") return { ok: true, preview: { per: { N1: { ok: true, dice: 6 } } } }; sent.push(req); return answer(req); },
  endTurn: async (cid) => (sent.push({ op: "endTurn", actor: cid }), answer()), holdOff: async (cid, slot) => (sent.push({ op: "holdOff", actor: cid, with: slot }), answer()),
};
const hooks = {};
globalThis.Hooks = { on: (name, fn) => { hooks[name] = fn; } };
globalThis.game = { user: { isGM: true }, i18n: { lang: "pl" }, users: new Map(), modules: new Map([["invincible-plus-ultra", { api: { tactics: T } }]]) };

const M = await import("./mcp.mjs");
M.start();
let registration;
hooks["moinensMcp.register"]({ register: (r) => { registration = r; } });
eq(registration.actions.map((a) => a.id), ["tactics.state", "tactics.options", "tactics.declare", "tactics.answer", "tactics.end_turn", "tactics.gm"], "the actions");
const A = Object.fromEntries(registration.actions.map((a) => [a.id, a]));
for (const id of ["tactics.state", "tactics.options"]) eq(A[id].effects, { visible: false, destructive: false }, `${id} only reads`);
for (const id of ["tactics.declare", "tactics.answer", "tactics.end_turn", "tactics.gm"]) ok(A[id].effects.visible === true && typeof A[id].plan === "function", `${id} is confirmed and has a plan`);
for (const a of registration.actions) ok(a.title.length <= 100 && a.description.length <= 1000 && JSON.stringify(a.input).length <= 6000, `${a.id}: inside the bridge's limits`);

const s = (await A["tactics.state"].run({})).data;
ok(s.running && s.round === 1 && s.turn.name === "Hero" && s.combatants[0].health === "4/6", "state: the fight");
eq(s.openPrompts[0].options.map((o) => o.id), ["block", "pass"], "state: the open prompt");
eq(s.journal[0].tx, "tx1", "state: the journal");

const plan = await A["tactics.declare"].plan({ combatant: "Hero", action: "slugfest", targets: ["Goon"] });
ok(/Hero/.test(plan.summary) && /Goon/.test(plan.summary) && /kości: 6/.test(plan.summary), `declare: the plan says who, whom and the dice (${plan.summary})`);
eq(sent.length, 0, "a plan writes nothing");
eq((await A["tactics.declare"].run({ combatant: "H1", action: "slugfest", targets: ["N1"] })).data.inst, "i2", "declare: the instance");
eq(sent.pop(), { op: "declare", actor: "H1", decl: { action: "slugfest", targets: ["N1"] } }, "declare: the request");
for (const [args, what] of [[{ combatant: "Hero", action: "slugfest" }, "no target"], [{ combatant: "Hero", action: "shoot" }, "greyed in the bar"], [{ combatant: "Hero", action: "fly" }, "unknown action"],
  [{ combatant: "Nobody", action: "slugfest" }, "unknown combatant"], [{ combatant: "Hero", action: "slugfest", targets: ["N1"], weapon: "zz" }, "unknown weapon"]]) {
  const r = await A["tactics.declare"].run(args);
  ok(r.ok === false && r.message && !sent.length, `declare refuses: ${what}`);
}
answer = () => ({ ok: false, error: { key: "ITAC.err.busy", code: "busy", params: {} } });
ok((await A["tactics.declare"].run({ combatant: "H1", action: "slugfest", targets: ["N1"] })).ok === false, "the engine's refusal is passed on");
sent.length = 0; answer = () => ({ ok: true, changed: true });

await A["tactics.answer"].run({ prompt: "p1", choice: "block" });
eq(sent.pop(), { op: "answer", prompt: "p1", value: "block" }, "answer: an option");
ok((await A["tactics.answer"].run({ prompt: "p1", choice: "dance" })).ok === false, "answer: an option the prompt does not have");
await A["tactics.answer"].run({ inst: "i1", roll: "attack", roll_choice: "accept" });
eq(sent.pop(), { accept: "m1" }, "answer: accept a roll");
await A["tactics.end_turn"].run({ combatant: "Hero" });
eq(sent.pop(), { op: "endTurn", actor: "H1" }, "end turn");
await A["tactics.end_turn"].run({ combatant: "Hero", how: "hold", with: "Goon" });
eq(sent.pop(), { op: "holdOff", actor: "H1", with: "s2" }, "hold off, the slot found by a member");
await A["tactics.gm"].run({ op: "veto", inst: "i1" });
eq(sent.pop(), { op: "abort", inst: "i1", refund: true }, "gm: veto");
await A["tactics.gm"].run({ op: "set_damage", inst: "i1", target: "Goon", amount: 2 });
eq(sent.pop(), { op: "setDamage", inst: "i1", target: "N1", amount: 2 }, "gm: damage");
await A["tactics.gm"].run({ op: "undo", tx: "tx1" });
eq(sent.pop(), { op: "undo", tx: "tx1" }, "gm: undo");
await A["tactics.gm"].run({ op: "undo", tx: "tx1", force: true, drift: "leave" });
eq(sent.pop(), { op: "undo", tx: "tx1", force: true, drift: "leave" }, "gm: a forced undo passes what to do with drift");
ok(!/later|późniejsze/.test((await A["tactics.gm"].plan({ op: "undo", tx: "tx1", force: true })).summary), "gm: a forced undo does not claim the later entries");
/* what the Gamemaster confirmed has to be what runs */
const undo = { op: "undo", tx: "tx1" };
await A["tactics.gm"].plan(undo);
const desk = T.desk;
T.desk = () => ({ info: [], manual: [], waiting: [], journal: [{ id: "tx1", text: "x", undo: { alsoUndoes: 1 } }] });
const stale = await A["tactics.gm"].run(undo);
ok(stale.ok === false && !sent.length, "a table that changed under the dialog: nothing is sent");
await A["tactics.gm"].plan(undo);
await A["tactics.gm"].run(undo);
eq(sent.pop(), { op: "undo", tx: "tx1" }, "confirmed anew, it runs");
T.desk = desk;
ok((await A["tactics.gm"].run({ op: "set_outcome", inst: "i1" })).ok === false, "gm: a missing field is named");

/* the round driver's lists (triggers, surprise) are not the action engine's arrays */
state.prompts.p2 = { id: "p2", kind: "triggerQueue", to: "gm", multi: 1, options: [{ id: "a" }, { id: "b" }] };
await A["tactics.answer"].run({ prompt: "p2", choices: ["b"] });
eq(sent.pop(), { op: "answer", prompt: "p2", value: { order: ["b"], skip: ["a"] } }, "answer: a trigger queue");
ok((await A["tactics.answer"].run({ prompt: "p2", choices: ["zz"] })).ok === false && !sent.length, "answer: an unknown trigger does not skip them all");
state.prompts.p3 = { id: "p3", kind: "stunts", to: "gm", multi: true, options: [{ id: "x" }] };
await A["tactics.answer"].run({ prompt: "p3", choices: ["x"] });
eq(sent.pop(), { op: "answer", prompt: "p3", value: ["x"] }, "answer: the action engine's multi choice");
delete state.prompts.p2; delete state.prompts.p3;
/* gear weapons and a vehicle's, as the dock offers them */
T.adapter.weaponList = () => [{ id: "g1", name: "Gun", damage: 2, range: [0, 2] }, { id: "o1", name: "Off", state: "off" }];
T.adapter.vehicleWeapons = () => [{ id: "veh~V~i", name: "Cannon", damage: 4 }];
state.statuses = { H1: [{ id: "inVehicle", data: { vehicle: "N1" } }] };
eq((await A["tactics.options"].run({ combatant: "H1" })).data.weapons.map((w) => w.id), ["g1", "veh~V~i"], "options: the weapons");
ok((await A["tactics.declare"].plan({ combatant: "H1", action: "slugfest", targets: ["N1"], weapon: "veh~V~i" })).summary, "declare: a vehicle weapon");
state.statuses = {}; delete T.adapter.weaponList; delete T.adapter.vehicleWeapons;

running = false;
eq((await A["tactics.state"].run({})).data, { running: false, enabled: true }, "no fight");
ok((await A["tactics.options"].run({ combatant: "H1" })).ok === false, "options without a fight");
done("mcp");
