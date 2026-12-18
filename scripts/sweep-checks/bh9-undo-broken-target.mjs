// node scripts/sweep-checks/bh9-undo-broken-target.mjs  (bughunt 9: a hit on a target already at 0 Health is undoable too)
// The system writes Health 0 -> 0 (preUpdateActor fires, nothing changes) and still rolls a critical injury and posts "Damage Taken".
// The undo ledger only took a Health DROP, so that card had no Undo and the injury stayed.
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const MOD = "invincible-plus-ultra";
const hooks = new Map(), clicks = [];
globalThis.Hooks = { on: (k, fn) => { (hooks.get(k) ?? hooks.set(k, []).get(k)).push(fn); }, once: () => {} };
const call = (k, ...a) => (hooks.get(k) ?? []).forEach((fn) => fn(...a));
globalThis.document = { addEventListener: (t, fn) => { if (t === "click") clicks.push(fn); }, querySelectorAll: () => [] };
let ids = 0;
globalThis.foundry = { utils: { randomID: () => `u${++ids}`, getProperty: (o, p) => p.split(".").reduce((v, k) => v?.[k], o) } };
const messages = new Map();
const attack = { id: "atk", rolls: [{ attackDamage: 5, options: { actualDamage: true } }], flags: {},
  update: async (d) => { Object.assign(attack.flags, d.flags); } };
messages.set("atk", attack);
const mk = (id, hp, armor) => ({ id, uuid: `Actor.${id}`, name: id, documentName: "Actor", system: { derived: { health: { value: hp, max: 8 } }, bonuses: { armorProtection: armor } } });
let targets = [];
globalThis.canvas = { tokens: { get controlled() { return targets; } } };
globalThis.game = { user: { id: "GM1", isGM: true }, messages: { get: (id) => messages.get(id), [Symbol.iterator]: () => messages.values() },
  i18n: { lang: "en", localize: (k) => k, has: () => false, translations: {}, _fallback: {} } };

const U = await import("../damage-undo.mjs");
U.installDamageUndo();
const click = () => clicks.forEach((fn) => fn({ target: { closest: (s) => (s.includes("apply-damage") ? { closest: () => ({ dataset: { messageId: "atk" } }) } : null) } }));
const hit = async (actor, key) => {
  attack.flags = {};
  targets = [{ actor, document: { uuid: `Token.${actor.id}` } }];
  click();
  call("preUpdateActor", actor, { system: { derived: { health: { value: 0 } } } }, {});
  call("createItem", { id: `inj-${key}`, type: "criticalInjury", parent: actor }, {});
  call("createChatMessage", { id: `dm-${key}`, author: { id: "GM1" }, flavor: "Damage Taken", speakerActor: actor });
  await new Promise((r) => setTimeout(r, 700));
  return attack.flags[MOD]?.applied?.[0];
};

const e = await hit(mk("broken", 0), "a");
ck("broken target: an entry is recorded", !!e);
ck("broken target: its injury is in it", e?.injuryItemId === "inj-a");
ck("broken target: its card is in it", e?.damageMsgId === "dm-a");
ck("broken target: Health 0 -> 0", e?.healthFrom === 0 && e?.healthTo === 0);
const g = await hit(mk("armoured", 0, { a: 9 }), "b");
ck("armour takes it all: nothing recorded", !g);
console.log(`sweep bh9-undo: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
