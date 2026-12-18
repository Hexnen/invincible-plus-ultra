// node scripts/sweep-checks/bh10-compat-empty-world.mjs  (bughunt 10: an empty chat log or a world without actors is not "the game system changed")
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
globalThis.game = { system: { id: "invincible", version: "2.1.8", packs: [] }, actors: [], messages: { contents: [] }, packs: new Map(), users: [] };
globalThis.ui = {}; globalThis.CONFIG = {}; globalThis.fromUuid = async () => null;
console.warn = () => {};      // the stunts dialog of the system is not importable in node
const { compat, compatNotes } = await import("../tactics/system-adapter.mjs");
const { changed } = compatNotes(await compat());
ck("no chat message: the roll getters are not reported as changed", !changed.includes("roll result getters"));
ck("no superhero or npc: the actor data is not reported as changed", !changed.includes("actor data"));
// a system roll whose getters are gone is still reported
game.messages.contents = [{ rolls: [{ options: { game: "inv" }, terms: [] }] }];
ck("a roll without the getters is reported", compatNotes(await compat()).changed.includes("roll result getters"));
console.log(`bh10 compat empty world: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
