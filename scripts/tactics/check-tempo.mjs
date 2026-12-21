// node scripts/tactics/check-tempo.mjs -- TEMPO (the user, 2026-12-21: «Wdróż wszystko»): the pace of a fight. TEMPO-1 an NPC's "always"
// spends the quick action only, and every card says when an answer takes the full action; TEMPO-2 one standing answer for the whole fight;
// TEMPO-3 a hit accepts itself; TEMPO-4 a hero's plain knockback needs no GM card (check-fxp.mjs U181); TEMPO-5 a Combat Veteran who always
// draws; the news line of a Stun that did nothing.
import { readFileSync } from "node:fs";
import { ok, eqc as eq, done, Table } from "./testkit.mjs";
import * as M from "./mods-pure.mjs";
import * as P1 from "./economy-pure.mjs";
import * as D from "./desk-pure.mjs";
import * as V from "./view-pure.mjs";
import * as UI from "./ui/model-pure.mjs";
import * as Lay from "./ui/layout-pure.mjs";
import * as A from "./ui/autoanswer-pure.mjs";
import { EN, PL, t as say } from "./lang.mjs";
const decl = (actor, targets, action = "slugfest") => ({ op: "declare", actor, decl: { action, targets } });
const pol = (T, who, policy) => T.gm({ op: "npcPolicy", combatant: who, policy });
const kinds = (T) => T.prompts().map((p) => p.kind);
const facts = (T, me = "gm") => ({ staff: me === "gm", me, view: T.state, c: (id) => T.c[id] ?? null });
const ctx = (T) => ({ c: (id) => T.c[id] ?? null });

/* ---------- TEMPO-1 */
for (const how of ["block", "dodge"]) {
  const T = new Table(); T.hero("H1", "p1").hero("H2", "p2").npc("N1", { health: 30 }); T.order(["H1", "H2", "N1"]);
  await pol(T, "N1", { [how]: "always" });
  T.weapons.gun = { id: "gun", name: "gun", bonus: 0, damage: 1, range: [0, 3], sharp: false };
  const att = (h) => ({ op: "declare", actor: h, decl: { targets: ["N1"], ...(how === "dodge" ? { action: "shoot", weapon: "gun" } : { action: "slugfest" }) } });
  T.turn("H1"); await T.req("p1", att("H1"));
  eq([T.prompt("reaction"), !!T.top().rolls[`def:N1`] || !!T.top().rolls.attack], [null, true], `TEMPO-1 ${how}: the first attack is answered without a card (block on "ask" does not hide an "always" dodge)`);
  await T.roll("attack", 0); await T.roll("def:N1", 0);
  eq(P1.losesFull(T.state, "N1"), true, `TEMPO-1 ${how}: a second one would take the full action`);
  T.turn("H2"); await T.req("p2", att("H2"));
  const card = T.prompt("reaction");
  ok(!!card, `TEMPO-1 ${how}: the second attack asks the GM`);
  const a = UI.askData(D.deskModel(T.state, T.log, ctx(T)).cards.find((c) => c.id === card.id), { t: say, facts: facts(T), own: {}, desk: true, info: [] });
  ok(a.lines.includes(say("ITAC.ui.line.losesFull")), `TEMPO-1 ${how}: the card says it takes the full action`);
  await T.answer("gm", "reaction", "pass"); await T.roll("attack", 0);
  T.turn("N1"); eq((await T.gm(decl("N1", ["H1"]))).ok, true, `TEMPO-1 ${how}: the NPC still attacks on its turn`);
}
{ // after its turn the full action is worth nothing: "always" may spend it, no warning
  const T = new Table(); T.hero("H1", "p1").hero("H2", "p2").npc("N1", { health: 30 }); T.order(["N1", "H1", "H2"]);
  await pol(T, "N1", { block: "always" });
  await T.gm({ op: "nextTurn" });
  await T.req("p1", decl("H1", ["N1"])); await T.roll("attack", 0); await T.roll("def:N1", 0);
  eq(P1.losesFull(T.state, "N1"), false, "TEMPO-1: its turn is over, nothing is lost");
  await T.gm({ op: "nextTurn" }); await T.req("p2", decl("H2", ["N1"]));
  eq(T.prompt("reaction"), null, "TEMPO-1: so the second block goes by itself");
}
{ // the player's card: first block no warning, second one warns
  const T = new Table(); T.hero("H1", "p1").npc("N1").npc("N2"); T.order(["N1", "N2", "H1"]);
  const card = () => { const p = T.prompt("reaction"), m = D.playerModel(T.state, { id: "p1", owns: ["H1"] }, ctx(T)); return UI.askData(m.prompts.find((x) => x.id === p.id), { t: say, facts: facts(T, "p1"), own: {}, info: [] }); };
  await T.gm(decl("N1", ["H1"])); const c1 = card();
  ok(!c1.lines.includes(say("ITAC.ui.line.losesFull")), "warning: not on the first block");
  await T.req("p1", { op: "answer", prompt: T.prompt("reaction").id, value: "block" }); await T.roll("attack", 0); await T.roll("def:H1", 0);
  T.turn("N2"); await T.gm(decl("N2", ["H1"])); const c2 = card(), b = c2.options.find((o) => o.id === "block");
  ok(c2.lines.includes(say("ITAC.ui.line.losesFull")) && JSON.stringify(b.tip).includes(say("ITAC.ui.pv.losesFull")), "warning: on the second, in the card and on the answer");
}

/* ---------- TEMPO-2 */
{
  const T = new Table(); T.hero("H1", "p1").npc("N1").npc("N2", { health: 1 }).npc("BOSS", { health: 1 }).npc("ALLY"); T.c.BOSS.major = true; T.c.ALLY.team = "heroes";
  T.order(["H1", "N1", "N2", "BOSS", "ALLY"]);
  eq((await pol(T, M.ALL_NPCS, { block: "never", dodge: "never", onBroken: "ko" })).ok, true, "TEMPO-2: the fight's answer is taken");
  const p = (id) => M.policyOf(T.state, T.c[id], id);
  eq([p("N1").onBroken, p("BOSS"), p("ALLY"), p("H1")], ["ko", {}, {}, {}], "TEMPO-2: for ordinary opponents only");
  await pol(T, "N1", { onBroken: "ask" }); eq([p("N1").onBroken, p("N1").block], ["ask", "never"], "TEMPO-2: an NPC's own answer goes before it");
  const d = D.deskModel(T.state, T.log, ctx(T)); eq([d.npcAll.policy.onBroken, d.npcs.find((n) => n.id === "N2").policy.onBroken, d.npcs.some((n) => n.id === M.ALL_NPCS)], ["ko", "ko", false], "TEMPO-2: the desk shows both");
  await T.req("p1", decl("H1", ["N2"])); eq(kinds(T), [], "TEMPO-2: no defence card");
  await T.roll("attack", 1); eq([kinds(T), T.state.stack.length, M.statusesOf(T.state, "N2").some((s) => s.id === "unconscious")], [[], 0, true], "TEMPO-2: knocked out without a card");
  const tx = T.log.list.findLast((x) => x.state === "closed" && (x.ops ?? []).some((o) => JSON.stringify(o).includes(M.ALL_NPCS)));
  if (tx) { await T.gm({ op: "undo", tx: tx.id, force: true }); eq(T.state.npc?.[M.ALL_NPCS] ?? null, null, "TEMPO-2: an undo takes it back"); }
}

/* ---------- TEMPO-3 */
{
  const start = async (sixes, def) => { const T = new Table(); T.hero("H1", "p1").npc("N1", { health: 30, hidden: def === "hidden" }); T.order(["H1", "N1"]); await T.req("p1", decl("H1", ["N1"])); await T.answer("gm", "reaction", def == null ? "pass" : "block"); await T.roll("attack", sixes, { pushable: true }); if (def != null) await T.roll("def:N1", 1); return T; };
  const rows = (T) => D.playerModel(V.viewFor ? T.state : T.state, { id: "p1", owns: ["H1"] }, ctx(T)).rolls;
  const hit = await start(1, null), miss = await start(0, null), blocked = await start(1, 1), through = await start(3, 1), secret = await start(3, "hidden");
  const withId = (T) => rows(T).map((r) => ({ ...r, messageId: r.messageId ?? "m1" }));
  eq([hit, miss, blocked, through, secret].map((T) => T.top()?.rolls.attack.hit ?? 0), [1, 0, 0, 1, 0], "TEMPO-3: a hit is known when the defence has rolled; a secret defence is not told");
  eq([A.acceptDue(withId(hit), facts(hit, "p1"), true).length, A.acceptDue(withId(hit), facts(hit, "p1"), false).length, A.acceptDue(withId(miss), facts(miss, "p1"), true).length, A.acceptDue(withId(hit), facts(hit, "p2"), true).length, A.acceptDue(withId(hit), facts(hit, "p1"), true, new Set(withId(hit).map((r) => r.messageId))).length], [1, 0, 0, 0, 0], "TEMPO-3: due only when on, on a hit, for its roller, once");
  eq(hit.state.stack.length, 1, "TEMPO-3: the engine itself still waits for the accept");
}

/* ---------- TEMPO-5 */
{
  const T = new Table(); T.hero("H1", "p1", { veteran: true }).npc("N1", { veteran: true }); T.order(["H1", "N1"]); await T.gm({ op: "nextTurn" }); await T.gm({ op: "nextTurn" });
  const vets = T.prompts().filter((p) => p.kind === "veteran"), of = (id) => vets.find((p) => p.about === id)?.id;
  eq([A.drawDue(T.state, facts(T, "p1"), true), A.drawDue(T.state, facts(T), true), A.drawDue(T.state, facts(T, "p1"), false)], [[of("H1")], [of("N1")], []], "TEMPO-5: each seat answers for its own only");
  await T.req("p1", { op: "answer", prompt: of("H1"), value: "draw" }); await T.gm({ op: "answer", prompt: of("N1"), value: "draw" });
  eq(T.state.phase !== "draw", true, "TEMPO-5: the round goes on");
}
eq([Lay.stored(Lay.clean({ autoAccept: true, autoDraw: true })), Lay.stored(Lay.merge(Lay.clean({ autoAccept: true }), { autoAccept: false })), Lay.stored(Lay.clean({ autoDraw: "yes" }))], [{ autoAccept: true, autoDraw: true }, {}, {}], "the switches are kept in the user's layout, off by default");

/* ---------- a Stun without damage */
{
  const T = new Table(); T.hero("H1", "p1").npc("N1", { health: 9, armor: [{ id: "a", armor: 9 }] }); T.order(["H1", "N1"]);
  await T.req("p1", decl("H1", ["N1"])); await T.answer("gm", "reaction", "pass"); await T.roll("attack", 2); await T.answer("p1", "stunts", ["stun@N1"]);
  const line = UI.newsData(T.state, {}, { ...facts(T, "p1"), userName: () => null }, say)?.text ?? "";
  ok(line.includes(say("ITAC.ui.news.noEffect", { what: say("ITAC.stunt.stun") })), `the news says the Stun did nothing (${line})`);
}
for (const k of ["ITAC.ui.autoAccept", "ITAC.ui.autoAccept.on", "ITAC.ui.autoAccept.off", "ITAC.ui.autoDraw", "ITAC.ui.autoDraw.on", "ITAC.ui.autoDraw.off", "ITAC.ui.table.allNpcs", "ITAC.ui.line.losesFull"]) ok(EN[k] && PL[k], `${k} in both languages`);
const main = readFileSync(new URL("./ui/main.mjs", import.meta.url), "utf8");
ok(/page\.acting\(\)\.then\(\(yes\) => \(yes \? f\(\) : null\)\)/.test(main) && /held \? \[\] : AutoAnswer\.acceptDue/.test(main), "main.mjs answers on the acting page only, a hit after its dice landed");
const deskSrc = readFileSync(new URL("./ui/desk.mjs", import.meta.url), "utf8");
ok(/foldSec\("npcs", d\.npcsTitle, d\.npcs\.length, \[d\.npcAll \? /.test(deskSrc), "desk: the fight's answers stand over the list of NPCs, not in its place (foldSec takes one body)");
const mainSrc = readFileSync(new URL("./ui/main.mjs", import.meta.url), "utf8");
ok(/veteran: \(id\) => \{ try \{ if \(view\?\.opts\?\.redraw === "firstRoundOnly"\) return false;/.test(mainSrc), "no switch for the Veteran's question where the cards are dealt once: it is never asked there");
done("check-tempo");
