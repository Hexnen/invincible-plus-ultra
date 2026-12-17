// node scripts/sweep-checks/bh8-stats-inflight.mjs  (bughunt 8, BH8-1: what the statistics writer is saving RIGHT NOW stays visible to its own reads)
// flush() emptied the queue before the awaited document writes, so for the length of a save (two server round trips) a new fight had no record,
// an undo did not find the facts of the action it undid, and the next event rebuilt the fight record without what was in the save.
import { _nodeActing } from "../sync-local.mjs";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };

const gm = { id: "GM1", isGM: true, active: true, isActiveGM: true };
const MOD = "invincible-plus-ultra";
const root = { v: 1, head: 1, hw: 0, fights: {}, actors: {} };
const pages = new Map();
let gate = null;      // while set, a page update waits for it (the server's answer)
const setPath = (o, path, v) => { const ks = path.split("."); const last = ks.pop(); for (const k of ks) o = o[k] ??= {}; if (last.startsWith("-=")) delete o[last.slice(2)]; else o[last] = v; };
const journal = {
  flags: { [MOD]: { stats: root } },
  pages: { get: (id) => pages.get(id), [Symbol.iterator]: () => pages.values() },
  createEmbeddedDocuments: async (_t, list) => { for (const p of list) pages.set(p._id, { id: p._id, flags: JSON.parse(JSON.stringify(p.flags)) }); },
  updateEmbeddedDocuments: async (_t, ups) => { if (gate) await gate; for (const u of ups) { const { _id, ...rest } = u; for (const [k, v] of Object.entries(rest)) setPath(pages.get(_id), k, v); } },
  update: async (data) => { for (const [k, v] of Object.entries(data)) setPath(journal, k, v); }
};
globalThis.game = { user: gm, users: { activeGM: gm, get: () => gm, contents: [gm] }, journal: { get: () => journal } };
_nodeActing(true);

const S = await import("../stats/store.mjs");
let open;
const hold = () => { gate = new Promise((r) => { open = r; }); };
const release = async () => { open(); gate = null; await S.settle(); S.changed(); };
const tick = () => new Promise((r) => setTimeout(r, 5));
const fact = (id, x) => ({ id, k: "roll", m: "t", f: "c1", x, a: "a1", t: 1 });

hold();
S.fight("c1", { f: "c1", c: "combat", pc: { a1: 1 } });
S.put([fact("r1", "ev1")]);
S.actor("a1", { n: "Hero" });
S.settle(); await tick();
ck("the save is under way", !S.all().facts.length);
ck("a fight being saved has its record", S.fightRec("c1")?.pc?.a1 === 1);
ck("a fight being saved is listed", !!S.fightsAll().c1);
ck("an actor being saved is known", S.actorRec("a1")?.n === "Hero");
ck("a fact being saved is known", S.has("r1"));
ck("a fact being saved is counted", S.queued().some((x) => x.id === "r1"));
S.dropWhere({ x: "ev1" });      // the undo, clicked while the save is on its way
await release();
S.changed();
ck("an undo during a save removes the action", !S.all().facts.some((x) => x.id === "r1"));

// a fight dropped while its record is being saved stays dropped
hold();
S.fight("c2", { f: "c2", c: "combat" });
S.put([{ ...fact("r2", "ev2"), f: "c2" }]);
S.settle(); await tick();
S.dropFight("c2");
ck("a dropped fight is not listed while the old save runs", !S.fightsAll().c2 && !S.fightRec("c2"));
await release();
ck("and not after it", !S.all().fights.c2 && !S.all().facts.some((x) => x.f === "c2"));

// BH8W3: a fight DELETED by the save on its way stays deleted for the writer (the titles writer would otherwise save it again)
S.fight("c3", { f: "c3", c: "combat", t1: 1 });
S.put([{ ...fact("r3", "ev3"), f: "c3" }]);
await S.settle(); S.changed();
hold();
S.dropFight("c3");
S.settle(); await tick();
ck("the deletion is under way", !!S.all().fights.c3);
ck("a fight being deleted has no record", !S.fightRec("c3"));
ck("a fight being deleted is not listed", !S.fightsAll().c3);
await release();
ck("and it is gone", !S.all().fights.c3);

console.log(`sweep bh8-stats-inflight: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
