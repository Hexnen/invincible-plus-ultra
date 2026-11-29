import { readFileSync } from "node:fs";
import { leaseStep, LEASE_MS, LEASE_MARGIN_MS } from "../tactics/store.mjs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
// S080 -> hunt-r4: one lead tab per combat (a claim per job let two tabs run two jobs at once and one key's claim overwrite another's)
ok(leaseStep({ tab: "other", age: 1000 }, "me") === "yield", "a live lease of another tab: this tab yields every job");
ok(leaseStep({ tab: "other", age: LEASE_MS + 1 }, "me") === "contend", "a lease of a dead / idle tab does not block");
ok(leaseStep({ tab: "me", age: 1000 }, "me") === "run", "own live lease: this tab runs the job, whatever its key");
ok(leaseStep({ tab: "me", age: LEASE_MS - LEASE_MARGIN_MS }, "me") === "contend", "own lease near its end: contend again (the margin keeps two tabs from both running)");
ok(leaseStep({ tab: "", age: 0 }, "me") === "contend", "no lease yet: contend");
ok(LEASE_MS - LEASE_MARGIN_MS < LEASE_MS, "an owner stops trusting its lease before another tab sees it stale");
// S083 (source text: needs Foundry globals)
const src = readFileSync(new URL("../tactics/summons.mjs", import.meta.url), "utf8");
ok(/for \(const sc of game\.scenes \?\? \[\]\) if \(!scenes\.has\(sc\) && sc\.tokens\.some\(\(td\) => copyOf\(td\)\?\.combat === combat\.id\)\) scenes\.add\(sc\)/.test(src), "S083 syncCopies visits scenes holding this combat's copies");
console.log(`sweep c26: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
