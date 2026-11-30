/* scripts/tactics/engine-round-pure.mjs -- what the round driver hands over (system effects, triggers), the op lists and the request door,
   the crew pass, the nudge and a roll taken from chat.
   Part of the ACTION ENGINE (engine-pure.mjs, package P2), moved there unchanged by cleanup C7 (IPU-26): engine-pure.mjs keeps the context,
   the journal plumbing, the effects, the instances, the stack driver and the entry point handle(), imports this part and re-exports every
   name it exported before, so every import path stays as it was. Pure like the rest of the engine: no Foundry globals, no clock, no randomness. */
import { damage } from "../rules/index.mjs";
import * as J from "./journal-pure.mjs";
import * as P1 from "./economy-pure.mjs";
import * as M from "./mods-pure.mjs";
import * as Hz from "./flows/hazards.mjs";
import * as Challenge from "./flows/challenge.mjs";
import * as Chase from "./flows/chase.mjs";
import { FLOWS, bad, ok, isObj, liveFacts, view, top, instOf, setInst, owns, emit, leaveWrites, write, perform, openTx, closeTx, dead, warn, dropPrompts, makeInst, pushNews, cMark, whoOf, pushInst, label, targetGone, abortInst } from "./engine-pure.mjs";
import { opDeclare, opAmend, opCancel, opAnswer, opPreview, opHelp, opAsk } from "./engine-requests-pure.mjs";
import { gmInstOp, manual, gmEdit, opUndo, opHazard, opChaseRound, challengeClock, challengeStale, challengeReset, challengeFailRun, fxOf, opForced, opHazardRun } from "./engine-gm-pure.mjs";

/* ------------------------------------------------------------------ what the round driver hands over (ops-pure.mjs effects; director-pure.mjs)
   { type:"stress", combatant, n, source }   voluntary stress of a round decision (Combat Veteran [I7] [B2100]): one transaction, undoable
   { type:"recover", lines }                 the end-of-scene recovery (spec 6.8): one transaction; a value that changed meanwhile is left alone
   { type:"abortInstances", actor }          a combatant left the fight: its open instances end, refunded (spec 3.3)
   { type:"trigger", trigger }               a due trigger the GM let run: its own action instance (spec 6.1). [D] How `run` is read:
       run.type "hazard"      { hazard: { kind, intensity?, amount?, ... }, targets? }   -> flow hazard
       run.type "fireAttack"  { intensity, targets? }                                     -> flow hazard, kind fire [B2925]
       anything else (the rows of spec 6.1 the later packages bring)                      -> a GM-driven instance ("resolve manually", spec 5.3)
     targets default to the trigger's subject combatant, else to facts.inZoneKey?.(subject.zone). Triggers are pushed last first, so the first runs first. */
export async function system(X, effects) {
  const triggers = [];
  /* D90: each thing the round driver hands over stands for itself. One that fails (a rejected write of a sheet) is named in the answer
     (`failed`), what it had written is closed into the journal (sweepTx), and the others still happen: a due trigger is not lost
     because the recovery before it could not be written. */
  for (const fx of Array.isArray(effects) ? effects : []) {
    try { await systemOne(X, fx, triggers); }
    catch (e) { warn(X, "sys", e, { type: fx?.type }); X.failed.push({ t: "sys", what: String(fx?.type ?? "error").slice(0, 40) }); X.facts = liveFacts(X); X.changed = true; }
  }
  for (const t of triggers.reverse()) {
    try { await pushTrigger(X, t); }
    catch (e) { warn(X, "trigger", e, { id: t?.id }); X.failed.push({ t: "sys", what: "trigger" }); X.changed = true; }
  }
}
async function systemOne(X, fx, triggers) {
  {
    if (fx?.type === "stress") {
      const c = X.facts.c(fx.combatant), n = Math.max(0, Math.trunc(Number(fx.n) || 0));
      if (!c || !n) return;
      const s = damage.applyStress({ resolve: c.resolve, stress: n });                      // [B2816]
      if (!s.lost) return;
      const tx = openTx(X, {});
      await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: s.resolve, tx });
      closeTx(X, tx, { pub: "", gm: `${c.name ?? ""}: {ITAC.journal.stress} ${n} (${String(fx.source ?? "").slice(0, 40)})` });
    } else if (fx?.type === "recover") {
      const tx = openTx(X, {});
      for (const l of Array.isArray(fx.lines) ? fx.lines : []) {
        const c = X.facts.c(l?.id);
        if (!c) continue;
        if (l.health && l.health.to !== l.health.from && c.health === l.health.from) await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "health", to: l.health.to, tx });
        if (l.resolve && l.resolve.to !== l.resolve.from && c.resolve === l.resolve.from) await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: l.resolve.to, tx });
      }
      closeTx(X, tx, { pub: "", gm: "{ITAC.journal.sceneEnd}" });
    } else if (fx?.type === "summonLeave") {                                                 // P6 [B1812]: its owner is broken, the group is, or the scene is over
      const tx = openTx(X, {}), ids = (Array.isArray(fx.combatants) ? fx.combatants : []).filter((id) => P1.isId(id));
      /* FXG2: what the roster would prune once they are gone (a grapple or a carry with one of them, ...) is written in this entry, so the
         undo brings them back with it, as at a chase's end (FXC2 D197) */
      if (!X.state.stack?.length) leaveWrites(X, ids, (path, to) => write(X, tx, path, to));
      for (const id of ids) await perform(X, tx, { t: "summonRemove", combatant: id, tx });
      closeTx(X, tx, { pub: "{ITAC.journal.summonLeft}", gm: "{ITAC.journal.summonLeft}" });
    } else if (fx?.type === "regen") {                                                       // Z8 [B1893]: on each turn, by itself, 1 lost Health back
      const c = X.facts.c(fx.combatant), key = M.counterKey.round(fx.combatant, "regen");
      if (!c || !(c.regeneration === true || c.pass?.regeneration === true) || M.counterGet(X.state, key) > 0) return;      // once a round: a turn opened again (held off, stepped back) heals once
      if (!(c.health > 0) || !(c.health < c.maxHealth) || M.hasStatus(X.state, fx.combatant, "dead")) return;             // [FXT-1]: not a broken character (it rallies first, [B2773]); not past the maximum
      const tx = openTx(X, {});
      const cb = M.counterBump(X.state, key); write(X, tx, cb.path, cb.to);
      await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "health", to: c.health + 1, tx });
      closeTx(X, tx, { pub: c.hidden ? "" : `${cMark(fx.combatant)}: {ITAC.journal.regen}`, who: whoOf(X, [fx.combatant]), gm: `${c.name ?? ""}: {ITAC.journal.regen} ${c.health} -> ${c.health + 1}` });
    } else if (fx?.type === "turnPassed") {                                                  // U9: the round driver let a turn pass (ops-pure.openTurn); the GM reads it in the journal, the table in its news
      const c = X.facts.c(fx.combatant), why = ["broken", "unconscious", "dead", "defeated"].includes(fx.reason) ? fx.reason : "broken";
      if (!c) return;
      const line = `${c.name ?? ""}: {ITAC.journal.turnPassed.${why}}`;
      closeTx(X, openTx(X, {}), { pub: c.hidden ? "" : `${cMark(fx.combatant)}: {ITAC.journal.turnPassed.${why}}`, who: whoOf(X, [fx.combatant]), gm: line, keep: true });
      pushNews(X, { kind: "turn", actor: fx.combatant, result: `pass.${why}`, ...(c.hidden ? { hid: 1, hidA: 1 } : {}) });             // view-pure drops it for whoever the combatant is concealed from; FXE3: one passed while hidden stays the GM's after a reveal (U120)
    } else if (fx?.type === "abortInstances") {
      for (const inst of [...X.state.stack].reverse()) if (inst.actor === fx.actor && instOf(X, inst.id)) await abortInst(X, inst.id, true);
      dropPrompts(X, (p) => p.about === fx.actor);
      targetGone(X, fx.actor);
    } else if (fx?.type === "roundEnd") await challengeClock(X);                          // P7
    else if (fx?.type === "combatStart") challengeStale(X);                                  // U157
    else if (fx?.type === "challengeReset") await challengeReset(X, fx.challenge);
    else if (fx?.type === "challengeFail") await challengeFailRun(X, fx.challenge);
    else if (fx?.type === "trigger" && isObj(fx.trigger)) triggers.push(fx.trigger);
  }
}
async function pushTrigger(X, t) {
  const run = isObj(t.run) ? t.run : {}, sub = isObj(t.subject) ? t.subject : {};
  const hz = run.type === "hazard" && isObj(run.hazard) ? run.hazard : run.type === "fireAttack" ? { kind: "fire", intensity: run.intensity, inZone: run.inZone !== false } : null;
  if (hz) {
    const targets = Array.isArray(run.targets) ? run.targets : P1.isId(sub.combatant) ? [sub.combatant] : X.facts.inZoneKey?.(sub.zone) ?? [];
    const r = await opHazard(X, { hazard: { ...hz, id: t.id, zone: sub.zone, cause: "trigger" }, targets, cause: "trigger", at: t.at, quiet: true });
    if (r.ok) { const I = J.clone(instOf(X, r.inst)); I.data.trigger = { id: t.id, at: t.at }; I.cause = "trigger"; setInst(X, I); return; }
  }
  if (Hz.TYPES.includes(run.type)) {                                                        // P5: the hazards of flows/hazards.mjs
    const r = await opHazardRun(X, { run, subject: sub, cause: "trigger", at: t.at, quiet: true });
    if (r.ok) { const I = J.clone(instOf(X, r.inst)); I.data.trigger = { id: t.id, at: t.at }; I.cause = "trigger"; setInst(X, I); return; }
  }
  if (run.type === "challengeRoll" && P1.isId(sub.combatant)) {                           // P7: a side effect that asks a roll of the character (the toxin [B2889])
    const spec = Challenge.effectChild(sub.combatant, run, { id: t.id, at: t.at });
    const inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: "trigger", flow: spec.flow, data: spec.data, initiator: spec.initiator, parent: top(X)?.id ?? null });
    if (FLOWS[inst.flow].legality(view(X), inst).ok) {
      inst.tx = openTx(X, { inst: inst.id });
      if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); }
      pushInst(X, inst); return;
    }
  }
  const actor = P1.isId(sub.combatant) && X.facts.c(sub.combatant) ? sub.combatant : null;
  /* H2-1 (U110): a challenge's own side effect at a round point (the ward's blast) names the challenge and the effect like a failed one
     (pushManual): the journal and the news name it, and a challenge hidden from the players keeps it secret */
  const cfx = run.type === "challenge" && P1.isId(run.challenge) && X.facts.c(run.challenge) ? fxOf(run.challenge, run.kind ?? "challenge", X.facts.c(run.challenge)) : null;
  const inst = makeInst(X, { action: "other", actor, decl: { action: "other", targets: [], helpers: [], exploits: [], stressTotal: 0, text: String(t.source?.name || run.type || "").slice(0, 300) }, cause: "trigger", flow: "other",
    data: { trigger: { id: t.id, at: t.at, run: J.clone(run), source: J.clone(t.source ?? null) }, ...(cfx ? { challengeFx: cfx } : {}) }, initiator: { type: "trigger", id: String(t.id ?? "trigger").slice(0, 40) }, parent: top(X)?.id ?? null });
  inst.tx = openTx(X, { inst: inst.id }); inst.status = "manual";
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); }
  pushInst(X, inst);
}

export const PLAYER_OPS = Object.freeze(["declare", "amend", "cancel", "answer", "help", "move", "exception", "other", "preview", "crewPass"]);       // endTurn, holdOff, mark: director-pure.mjs
export const GM_INST_OPS = Object.freeze(["setPool", "setSixes", "setOutcome", "setDamage", "skipStep", "goToStep", "abort", "manual", "retarget", "askRoll"]);
export const GM_EDIT_OPS = Object.freeze(["ledgerEdit", "statusAdd", "statusRemove", "setHealth", "setResolve", "tokenAdd", "tokenRemove", "triggerAdd", "triggerRemove", "counterSet", "effectAdd", "effectEnd",
  "powerGrant", "powerRevoke", "itemState", "reveal", "knowledgeSet", "karmaNote", "npcPolicy", "setFree", "setMode", "zoneSet", "levelSet", "borderSet", "zoneOp",
  "challengeSetup", "vehicleSet", "chaseStart", "chaseSet", "chaseEnd", "kitFlag", "summonSet", "placed"]);                                                                    // P7
export const GM_OPS = Object.freeze([...GM_INST_OPS, ...GM_EDIT_OPS, "answerFor", "undo", "hazard", "forcedMove", "fall", "hazardRun", "chaseRound", "nudge"]);       // the initiative and round operations of spec 14.2 are the director's (director-pure.mjs)

export async function request(X, req) {
  const op = req?.op;
  if (GM_OPS.includes(op) && !X.user.staff) return bad("noPermission");
  switch (op) {
    case "declare": return opDeclare(X, req);
    case "amend": return opAmend(X, req);
    case "cancel": return opCancel(X, req);
    case "answer": return opAnswer(X, req);
    case "answerFor": return opAnswer(X, req, true);
    case "help": return opHelp(X, req);
    case "exception": return opAsk(X, req, "exception");
    case "preview": return opPreview(X, req);
    case "other": return opAsk(X, req, "other");
    case "move": return opDeclare(X, { actor: req.actor, gm: req.gm, decl: { ...(isObj(req.decl) ? req.decl : {}), action: typeof req.action === "string" ? req.action : "move", to: req.to, mode: req.mode, stress: req.stress, pay: req.pay, force: req.force, carry: req.carry, airborne: req.airborne, wreck: req.wreck } });      // PWE (PW095): a burrower wrecks the zones it passes under [B1995]   // P3: a move is a declaration like any other
    case "forcedMove": case "fall": return opForced(X, op, req);
    case "undo": return opUndo(X, req);
    case "hazard": return opHazard(X, req);
    case "hazardRun": return opHazardRun(X, req);
    case "chaseRound": return opChaseRound(X, req);
    case "nudge": return opNudge(X, req);
    case "crewPass": return opCrewPass(X, req);
    default:
      if (GM_INST_OPS.includes(op)) return gmInstOp(X, op, req);
      if (GM_EDIT_OPS.includes(op)) return gmEdit(X, op, req);
      return bad("badInput", { op: String(op ?? "").slice(0, 24) });
  }
}
/* ANSD (CHASE2-9) [B3438]: a crew member of a chase gives up the one ranged attack the chase roll gave this round (the pursuers shoot
   first: the fleeing crews' shots wait until every pursuer took or gave up theirs, economy-pure crewOrderHold). The owner or the GM; one
   journal entry (the GM's undo gives the shot back). */
function opCrewPass(X, a) {
  const cid = a.actor, ch = Chase.chaseOf(X.state), cr = ch?.crew;
  if (!P1.isId(cid) || !X.facts.c(cid)) return bad("gone");
  if (!owns(X, cid)) return bad("notOwner");
  if (!isObj(cr) || cr.round !== X.state.round || !(cr.ids ?? []).includes(cid)) return bad("gone");
  const L = X.state.ledger?.[cid], g = (L?.grants ?? []).find((x) => x.kind === "chaseCrew" && !x.usedBy);
  if (!g) return bad("gone");
  const label = { pub: `${X.facts.c(cid)?.name ?? ""}: {ITAC.journal.crewPass}`, gm: `${X.facts.c(cid)?.name ?? ""}: {ITAC.journal.crewPass}` };
  const tx = openTx(X, { label });
  write(X, tx, ["ledger", cid], { ...L, grants: L.grants.map((x) => (x.id === g.id ? { ...x, usedBy: "pass" } : x)) });
  closeTx(X, tx, label);
  emit(X, null, { type: "chase", state: "crewPass", who: cid });
  return ok();
}
/* U59: THE GM'S NUDGE. The table waits for somebody's answer or dice; the GM asks them to hurry. Nothing of the fight changes and nothing is
   journaled: the ones waited for get one line of news (state.news, kind "nudge", read only by them: view-pure.viewFor), which their own
   surface shows. A newer nudge of the same people replaces the older one. No limit of time follows from it [U]. */
function opNudge(X, a) {
  let to = null, what = null;
  if (P1.isId(a.prompt)) { const p = X.state.prompts[a.prompt]; if (!p || p.answered) return bad("gone"); to = p.to; what = { prompt: p.id, ask: p.kind }; }
  else if (P1.isId(a.inst)) { const r = instOf(X, a.inst)?.rolls?.[String(a.roll ?? "").slice(0, 40)]; if (!r?.req || r.forced != null || (r.sixes != null && !r.pushable)) return bad("gone"); to = { users: r.req.users }; what = { inst: a.inst, roll: r.key }; }
  else return bad("badInput");
  const users = (isObj(to) && Array.isArray(to.users) ? to.users : []).filter((u) => { const x = X.facts.user(u); return !!x && !x.staff && x.active; }).slice(0, 12);
  if (!users.length) return bad("gone");                                                    // nobody at the table to nudge (the GM answers for an absent player: spec 13.1 proxy)
  const same = (n) => n.kind === "nudge" && Array.isArray(n.to) && n.to.length === users.length && n.to.every((u) => users.includes(u));
  X.state = { ...X.state, news: (X.state.news ?? []).filter((n) => !same(n)) };
  pushNews(X, { kind: "nudge", to: users, ...what });
  return ok();
}
export function takeRoll(X, r) {
  const inst = instOf(X, r.inst), rec = inst?.rolls?.[r.key];
  if (!rec?.req || rec.req.rid !== r.rid || rec.forced != null) return false;
  const author = X.facts.user(r.author);
  if (!author || !(author.staff || rec.req.users.includes(r.author))) return false;         // spec 11: identity = the message author, checked against the user the roll was asked from
  if (!Number.isFinite(r.sixes) || r.sixes < 0) return false;
  /* FXV (P8d-6, P8-3): a roll of another number of dice than the engine asked for (a client that built its own message) is not this
     roll's result, and no roll has more sixes than dice. A message that does not say how many dice it threw is read as before. */
  const want = Number(rec.req.dice), n = Number(r.dice);
  if (Number.isFinite(n) && n > 0 && ((Number.isFinite(want) && want > 0 && n !== want) || r.sixes > n)) return false;
  /* a result that is in stays: only its own message (accepted) or a push of it (one push more) replaces it. A second roll of the same
     request (two owners of one hero, a click on "Roll" after the dice were already thrown) changes nothing. */
  if (rec.sixes != null && !(rec.pushable && ((typeof r.messageId === "string" && r.messageId === rec.messageId) || (Math.trunc(Number(r.pushed) || 0) > (rec.pushed ?? 0))))) return false;
  const I = J.clone(inst);
  I.rolls[r.key] = { ...rec, sixes: Math.trunc(r.sixes), ones: Math.max(0, Math.trunc(Number(r.ones) || 0)), pushed: Math.max(0, Math.trunc(Number(r.pushed) || 0)), pushable: r.pushable === true && rec.req.maxPush !== 0, messageId: typeof r.messageId === "string" ? r.messageId : rec.messageId };
  setInst(X, I);
  return true;
}
