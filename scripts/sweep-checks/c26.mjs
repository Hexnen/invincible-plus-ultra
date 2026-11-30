import { readFileSync } from "node:fs";
import { fence, mayWriteState, MOD } from "../tactics/store.mjs";
import { _nodeActing } from "../sync-local.mjs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
// S080 -> hunt-r4 -> stage 3 of the sync migration (sync-primitives §12): ONE page executes. The lead lease (leaseStep, LEASE_MS) is gone: the
// executor is the active GM's acting page (moinen-sync S1), and right before its one state write a job passes the fence (store.fence)
const write = { flags: { [MOD]: { tactics: { state: "{}" } } } }, other = { flags: { [MOD]: { pos: 1 } } };
ok(await fence({}, 0) === null, "the acting page, state unchanged since the read: it writes");
ok(await fence({}, 5) === "moved", "the state was written since the job read it: no whole-state overwrite");
ok(mayWriteState(write, { ipuTactics: true }) === true, "the acting page's state write passes the preUpdateCombat guard");
_nodeActing(false);      // a sibling page of the same GM (not the acting one)
ok(await fence({}, 0) === "otherTab", "a page that no longer acts (frozen, cut off, a sibling took over) writes nothing");
ok(mayWriteState(write, { ipuTactics: true }) === false, "a state write of a page that no longer acts is refused by the guard");
ok(mayWriteState(other, { ipuTactics: true }) === true && mayWriteState(write, {}) === true, "the guard touches only the engine's state writes");
_nodeActing(null);
// S083 (source text: needs Foundry globals)
const src = readFileSync(new URL("../tactics/summons.mjs", import.meta.url), "utf8");
ok(/for \(const sc of game\.scenes \?\? \[\]\) if \(!scenes\.has\(sc\) && sc\.tokens\.some\(\(td\) => copyOf\(td\)\?\.combat === combat\.id\)\) scenes\.add\(sc\)/.test(src), "S083 syncCopies visits scenes holding this combat's copies");
console.log(`sweep c26: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
