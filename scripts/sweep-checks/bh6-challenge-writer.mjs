// node scripts/sweep-checks/bh6-challenge-writer.mjs  (bughunt 6, BH6-1: the challenge time clock runs on the writer PAGE, not on every tab of the active GM)
// Two pages of the same active GM (PC + tablet) both received updateCombat and both charged the challenge's Time Limit: with the second page's
// queued tick running after the first page's update had landed there, one turn cost 2 points. Only the acting page (sync-local role.isWriter) charges.
import { _nodeActing } from "../sync-local.mjs";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };

const fire = [];
globalThis.Hooks = { on: (h, fn) => fire.push([h, fn]), off() {} };
const gm = { id: "GM1", isGM: true, active: true, isActiveGM: true };
globalThis.game = { user: gm, users: { activeGM: gm, get: (id) => (id === gm.id ? gm : null), contents: [gm] }, settings: { get: () => true, settings: new Map(), register() {} }, modules: new Map() };
const flags = new Map();
const actor = { type: "challenge", system: { derived: { resolve: { value: 5, max: 5 } } }, flags: { "invincible-plus-ultra": {} }, getFlag: () => "rounds",
  update: async (u) => { actor.system.derived.resolve.value = u["system.derived.resolve.value"]; } };
const tok = { tokenId: "t1", initiative: 10, token: { actor }, isDefeated: false };
const other = { tokenId: "t0", initiative: 20, token: { actor: { type: "character" } }, isDefeated: false };
const combat = { id: "c1", round: 1, turn: 1, previous: { round: 1, turn: 0 }, turns: [other, tok], combatants: { find: (fn) => [other, tok].find(fn) }, started: true, flags: {},
  getFlag: (m, k) => flags.get(k), setFlag: async (m, k, v) => { flags.set(k, JSON.parse(JSON.stringify(v))); } };
const settle = () => new Promise((r) => setTimeout(r, 20));

const mod = await import("../challenges/combat.mjs");
mod.start();
const upd = fire.find((x) => x[0] === "updateCombat")[1];

// a non-acting sibling page of the active GM: no charge, no flag write
_nodeActing(false);
upd(combat, { turn: 1 }, {}); await settle();
ck("sibling page does not charge", actor.system.derived.resolve.value === 5);
ck("sibling page writes no charge flag", !flags.has("challengeCharges"));

// the acting page charges once
_nodeActing(true);
upd(combat, { turn: 1 }, {}); await settle();
ck("acting page charges", actor.system.derived.resolve.value === 4);
ck("acting page persists the key", (flags.get("challengeCharges") ?? []).length === 1);

// a GM who is not the active GM charges nothing either
_nodeActing(null);
Object.assign(combat, { round: 2, turn: 1, previous: { round: 2, turn: 0 } });
globalThis.game.users.activeGM = { id: "GM0", isGM: true, active: true };
gm.isActiveGM = false;
upd(combat, { turn: 1 }, {}); await settle();
ck("not the active GM: no charge", actor.system.derived.resolve.value === 4);

console.log(`sweep bh6-challenge-writer: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
