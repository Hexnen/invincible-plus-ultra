import { readFileSync } from "node:fs";
import { stateFromActor } from "../chargen/import.mjs";
import { normBase } from "../chargen/catalog.mjs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readFileSync(new URL(`../chargen/${f}`, import.meta.url), "utf8");

// S016: stateFromActor splits "Name (note)" of a power (foundry global stubbed)
globalThis.foundry = { utils: { getProperty: (o, p) => p.split(".").reduce((a, k) => a?.[k], o) } };
const item = (id, type, name, system = {}) => ({ id, type, name, system });
const actor = { _source: {}, items: [item("a", "powerSource", "Alien"), item("b", "power", "Strike (fists)", { level: "major", powerSource: "a" }), item("c", "power", "Flight", { powerSource: "a" })] };
const st = stateFromActor(actor);
ok(st.powers[0].name === "Strike" && st.powers[0].note === "fists", "power note split");
ok(st.powers[1].name === "Flight" && !("note" in st.powers[1]), "plain power unchanged");
ok(normBase("Strike (fists)") === "strike", "normBase strips note");
ok(/normBase\(p\.name\) === normBase\(name\)/.test(rd("catalog.mjs")), "findPower has normBase fallback");

// S017: fresh key must not collide with keys held by locked powers
const src = rd("random.mjs");
ok(/keys\.includes\(`s\$\{k\}`\)/.test(src), "random.mjs skips taken keys (source text)");
function keysFor(keys, nSrc) { const sources = []; for (let i = 0; i < nSrc; i++) { let key = keys[i]; if (!key) { let k = sources.length + 1; while (keys.includes(`s${k}`) || sources.some((x) => x.key === `s${k}`)) k++; key = `s${k}`; } sources.push({ key }); } return sources.map((s) => s.key); }
const ks = keysFor(["s2"], 2);
ok(new Set(ks).size === 2, "no duplicate source keys: " + ks);

// S018 -> hunt-r3: snapOf picks by the hero's current run id (flags.chargen.runId), never by client clocks (source text + model)
const ap = rd("apply.mjs");
ok(/const cur = getp\(actor\._source, `flags\.\$\{MODULE_ID\}\.chargen\.runId`\)/.test(ap) && !/Number\(flag\.at\) \|\| 0\) > \(Number\(mem\.at\)/.test(ap), "snapOf compares run ids, not at (source text)");
const pick = (cur, mem, flag) => { if (mem && !(mem.runId === cur || (mem.rollbackFailed && cur === (mem.prevChargen?.runId ?? null)))) mem = null; if (mem && flag && flag.runId !== mem.runId && flag.runId === cur) return flag; return mem ?? flag; };
ok(pick("R2", { runId: "R1" }, { runId: "R2" }).runId === "R2", "the flag of the hero's current run wins over a stale memory");
ok(pick(null, { runId: "R1" }, null) === null, "memory of a run another client undid is dropped");
ok(pick("R2", { runId: "R1" }, null) === null, "memory of an older run with no flag for the newer one offers no undo");
ok(pick("R1", { runId: "R1" }, { runId: "R1", x: 1 }).x === undefined && pick("R1", null, { runId: "R1" }).runId === "R1", "memory/only-one cases");
ok(pick("R0", { runId: "R1", rollbackFailed: true, prevChargen: { runId: "R0" } }, null).runId === "R1", "a failed rollback's memory stays while the hero carries the run before it");
console.log(`sweep c5: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
