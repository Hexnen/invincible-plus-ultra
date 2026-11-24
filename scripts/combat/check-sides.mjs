// node scripts/combat/check-sides.mjs -- api.sides (sides.mjs sideRule, the engine's `team` rule for other modules) and the VS gate's plan
// (spectacle-gate.mjs gatePlan), plus the wiring of the start banner and "YOUR TURN" to the gate (source checks: those need Foundry).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sideRule, VERSION } from "./sides.mjs";
import { gatePlan } from "./spectacle-gate.mjs";
import * as S from "../tactics/state-pure.mjs";

let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const D = { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };
const a = (type, disposition, owned = false) => ({ type, disposition, owned });

ck("version 1", VERSION === 1);
// the engine's team rule: allySide of self or of the summoner
ck("player's superhero = heroes", sideRule(a("superhero", D.HOSTILE, true)) === "heroes");
ck("unowned FRIENDLY superhero (a hero the GM runs) = heroes", sideRule(a("superhero", D.FRIENDLY)) === "heroes");
ck("unowned HOSTILE / NEUTRAL superhero (a book villain, D114) = gm", sideRule(a("superhero", D.HOSTILE)) === "gm" && sideRule(a("superhero", D.NEUTRAL)) === "gm");
ck("FRIENDLY npc / minions fight with the heroes (ANSE)", sideRule(a("npc", D.FRIENDLY)) === "heroes" && sideRule(a("minions", D.FRIENDLY)) === "heroes");
ck("NEUTRAL npc = gm (a civilian is the GM's: Talking Heads' 'out of VS' leaves it out)", sideRule(a("npc", D.NEUTRAL)) === "gm");
ck("a summon of a hero = heroes, whatever its own token says", sideRule(a("npc", D.HOSTILE), { summoner: a("superhero", D.NEUTRAL, true) }) === "heroes");
ck("a summon of a villain = gm", sideRule(a("npc", D.HOSTILE), { summoner: a("superhero", D.HOSTILE) }) === "gm");
ck("a challenge has no side", sideRule(a("challenge", D.FRIENDLY, true)) === null);
ck("an empty vehicle nobody owns has no side", sideRule(a("vehicle", D.HOSTILE), { crew: [], D }) === null);
ck("an empty player vehicle = heroes", sideRule(a("vehicle", D.HOSTILE, true), { crew: [], D }) === "heroes");
ck("a vehicle takes its driver's side", sideRule(a("vehicle", D.HOSTILE), { crew: [D.FRIENDLY, D.HOSTILE], D }) === "heroes" && sideRule(a("vehicle", D.FRIENDLY, true), { crew: [D.HOSTILE], D }) === "gm");
ck("a vehicle's crew with no known disposition counts as nobody", sideRule(a("vehicle", D.HOSTILE), { crew: [undefined, null], D }) === null);
ck("no actor = null", sideRule(null) === null);
// the same rule as the engine's: allySide decides for every non-thing
for (const type of ["superhero", "npc", "minions"]) for (const disposition of [-1, 0, 1]) for (const owned of [true, false])
  ck(`agrees with S.allySide ${type}/${disposition}/${owned}`, sideRule(a(type, disposition, owned)) === (S.allySide(a(type, disposition, owned)) ? "heroes" : "gm"));
// the gate
ck("gate: nothing playing or due -> now", gatePlan(0, null) === "now");
ck("gate: a show playing -> wait for its end", gatePlan(1500, null) === "waitEnd" && gatePlan(1500, { deadlineMs: 3200 }) === "waitEnd");
ck("gate: a VS due -> wait for its start", gatePlan(0, { deadlineMs: 3200 }) === "waitStart");
// wiring (source)
const src = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
const main = src("./main.mjs"), turn = src("../turn/main.mjs");
ck("api.sides published next to combatBanner", /combatBanner: \{[^\n]*\}, sides: Sides\.api/.test(main));
ck("start banner: no VS expected -> emitted at once", /const vs = Gate\.expected\(combat\);[^\n]*\n\s*if \(!vs\) return emit\(combat, ev\);/.test(main));
ck("start banner: VS expected -> only when it did not start", /Gate\.waitStart\(combat, vs\.deadlineMs\)\.then\(\(r\) => \{ if \(r !== "start"/.test(main));
ck("YOUR TURN waits for the VS and re-checks the turn", /afterSpectacle\(combat, \(\) => \{[^\n]*\n\s*if \(turnSig\(combat\) !== sig/.test(turn));

console.log(`check-sides: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
