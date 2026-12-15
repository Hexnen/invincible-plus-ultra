/* scripts/tactics/engine-gm-pure.mjs -- the GM's overrides (spec 14): instance ops, manual results, edits, undo, hazards, the chase round,
   the challenge clock, forced actions.
   Part of the ACTION ENGINE (engine-pure.mjs, package P2), moved there unchanged by cleanup C7 (IPU-26): engine-pure.mjs keeps the context,
   the journal plumbing, the effects, the instances, the stack driver and the entry point handle(), imports this part and re-exports every
   name it exported before, so every import path stays as it was. Pure like the rest of the engine: no Foundry globals, no clock, no randomness. */
import { damage } from "../rules/index.mjs";
import * as J from "./journal-pure.mjs";
import * as P1 from "./economy-pure.mjs";
import * as S from "./state-pure.mjs";
import * as Lg from "./ledger-pure.mjs";
import { ledgerEditOf } from "./ops-pure.mjs";
import * as M from "./mods-pure.mjs";
import * as C from "./catalog-pure.mjs";
import * as ZP from "./zones-pure.mjs";
import * as K from "./flows/kit.mjs";
import { hazard as Hazard } from "./flows/simple.mjs";
import * as Move from "./flows/move.mjs";
import * as Hz from "./flows/hazards.mjs";
import * as Challenge from "./flows/challenge.mjs";
import * as Vehicle from "./flows/vehicle.mjs";
import * as Chase from "./flows/chase.mjs";
import { FLOWS, bad, ok, isObj, makeX, liveFacts, nextId, view, top, rollWhat, instOf, setInst, emit, leaveWrites, write, perform, openTx, closeTx, liveOp, undoOps, inverse, rollUsers, applyEffect, addresseeOf, openPrompt, dropPrompts, makeInst, pushNews, cMark, whoOf, pushInst, label, closeInst, abortInst, rewind } from "./engine-pure.mjs";

/* ------------------------------------------------------------------ requests: GM overrides (spec 14) */
function noteOverride(X, I, op, before, after) {
  I.overrides = [...(I.overrides ?? []), { step: I.step, op, by: X.user.id, at: X.host.now(), before, after }].slice(-40);
  emit(X, I, { type: "override", op, gmOnly: 1 });
}
export async function gmInstOp(X, op, a) {
  const inst = instOf(X, a.inst);
  if (!inst) return bad("gone");
  const flow = FLOWS[inst.flow], idx = (s) => flow.STEPS.indexOf(s);
  let I = J.clone(inst);
  const forced = (k) => ((I.data.forced ??= {})[k] ??= {});
  switch (op) {
    case "setPool": {
      const key = String(a.roll ?? "").slice(0, 40);
      if (K_rolled(I, key)) return bad("locked");
      const v = Number.isFinite(a.total) ? { total: Math.max(1, Math.min(40, Math.trunc(a.total))) } : Array.isArray(a.mods) ? { mods: a.mods.slice(0, 8).map((m) => ({ label: String(m?.label ?? "").slice(0, 24), dice: Math.max(-20, Math.min(20, Math.trunc(Number(m?.dice) || 0))) })) } : null;
      if (!v) return bad("badInput");
      noteOverride(X, I, op, I.data.forced?.pool?.[key] ?? null, v); forced("pool")[key] = v;
      if (I.rolls[key]) delete I.rolls[key];                                               // asked but not rolled yet: asked again with the new pool
      break;
    }
    case "setSixes": {
      const key = String(a.roll ?? "").slice(0, 40), sixes = Math.max(0, Math.min(40, Math.trunc(Number(a.sixes))));
      if (!Number.isFinite(sixes)) return bad("badInput");
      /* D48: "Accept for them" takes the result the desk showed (a roll that may still be pushed) as it stands. When the roller's push
         came in first, that result is no more: the request was still carried out, put the old sixes back and threw away the stunt card
         of a push whose stress was paid. It is out of date now; a number the GM types in (no `accept`) stays an override of anything. */
      if (a.accept === true) { const rec = I.rolls[key]; if (!rec || rec.forced != null || rec.sixes !== sixes || !rec.pushable || (rec.pushed ?? 0) !== Math.max(0, Math.trunc(Number(a.pushed) || 0))) return bad("stale", { roll: key }); }
      noteOverride(X, I, op, I.rolls[key]?.forced ?? I.rolls[key]?.sixes ?? null, sixes);
      setInst(X, I);
      const rs = rollStepOf(I, key), keep = I.rolls;
      if (rs && idx(rs) >= 0 && idx(rs) < idx(I.step)) {                                    // a replaced result re-runs what followed it; the other dice of that step stay
        await rewind(X, I.id, rs); I = J.clone(instOf(X, I.id));
        for (const [k, r] of Object.entries(keep)) if (rollStepOf(I, k) === rs && !I.rolls[k]) I.rolls[k] = r;
      }
      I.rolls[key] = { ...(I.rolls[key] ?? { key, who: I.actor, attr: null, pool: { base: 0, mods: [], total: 0 }, pushed: 0 }), pushable: false, forced: { sixes } };
      break;
    }
    case "setOutcome": {
      if (!P1.isId(a.target) || typeof a.hit !== "boolean" || idx("outcome") < 0) return bad("badInput");
      noteOverride(X, I, op, I.data.out?.[a.target]?.hit ?? null, a.hit); setInst(X, I);
      if (idx(I.step) > idx("outcome")) { await rewind(X, I.id, "outcome"); I = J.clone(instOf(X, I.id)); }
      ((I.data.forced ??= {}).outcome ??= {})[a.target] = a.hit;
      /* U4: the exchange stands on its dice (a roll somebody owes, a push not taken) and the result of every target is now the GM's word:
         what it was still waiting for is dropped and it goes on to that result (flows/attack.mjs roll). Before the dice (a reaction still
         open) the word is only recorded, as before: the GM may still set the damage, and answers the reaction for whoever is missing. */
      if (I.step === "roll" && idx("roll") < idx("outcome") && I.decl.targets.every((t) => typeof I.data.forced.outcome[t] === "boolean")) {
        dropPrompts(X, (p) => p.inst === I.id && p.step === I.step);
        delete I.data.hold; delete I.data.holdKey; I.data.window = null; I.step = "roll"; I.status = "open";
      }
      break;
    }
    case "setDamage": {
      if (!P1.isId(a.target) || !Number.isFinite(a.amount) || idx("damage") < 0) return bad("badInput");
      const v = { amount: Math.max(0, Math.min(999, Math.trunc(a.amount))) };
      if (Number.isFinite(a.armor)) v.armor = Math.max(0, Math.min(99, Math.trunc(a.armor)));
      noteOverride(X, I, op, I.data.dmg?.[a.target]?.taken ?? null, v); setInst(X, I);
      if (idx(I.step) > idx("damage")) { await rewind(X, I.id, "damage"); I = J.clone(instOf(X, I.id)); }
      ((I.data.forced ??= {}).damage ??= {})[a.target] = v;
      break;
    }
    case "askRoll": {                                                                       // U4: the dice somebody owes are asked for again (a new request id: the old one is void)
      const key = String(a.roll ?? "").slice(0, 40), rec = I.rolls[key];
      if (!rec?.req || rec.forced != null || rec.sixes != null) return bad("locked");
      const who = rec.who === "hazard" ? null : X.facts.c(rec.who), rid = nextId(X, "r"), users = rollUsers(X, who, I);
      noteOverride(X, I, op, rec.req.rid, rid);
      I.rolls[key] = { ...rec, req: { ...rec.req, rid, users, at: X.host.now() } };
      setInst(X, I);
      X.did++;
      await X.host.perform({ t: "rollRequest", inst: I.id, key, rid, users, actorUuid: who?.actorUuid ?? null, combatant: rec.who, attr: rec.attr, pool: rec.pool, dice: rec.req.dice, maxPush: rec.req.maxPush, secret: rec.secret, label: rec.req.label, ...(rec.req.mode ? { mode: rec.req.mode } : {}) , ...rollWhat(X, I, rec.who) });
      return ok({ inst: I.id });
    }
    case "skipStep": {
      const next = flow.STEPS[idx(I.step) + 1];
      if (!next) return bad("badInput");
      noteOverride(X, I, op, I.step, next);
      dropPrompts(X, (p) => p.inst === I.id && p.step === I.step);
      delete I.data.hold; I.data.window = null; I.step = next; I.status = "open";
      break;
    }
    case "goToStep": {
      if (idx(a.step) < 0 || idx(a.step) > idx(I.step)) return bad("badInput");
      noteOverride(X, I, op, I.step, a.step); setInst(X, I);
      await rewind(X, I.id, a.step);
      return ok({ inst: I.id });
    }
    case "abort": noteOverride(X, I, op, null, { refund: a.refund !== false }); setInst(X, I); await abortInst(X, I.id, a.refund !== false); return ok();
    case "retarget": {                                                                      // GM retargeting (spec 9.1 step 4 as an override)
      if (!P1.isId(a.from) || !P1.isId(a.to) || !I.decl.targets.includes(a.from) || !X.facts.c(a.to)) return bad("badInput");
      noteOverride(X, I, op, a.from, a.to); setInst(X, I);
      const back = flow.STEPS.includes("reactBefore") && idx(I.step) >= idx("reactBefore") ? "reactBefore" : flow.STEPS[0];
      await rewind(X, I.id, back); I = J.clone(instOf(X, I.id));
      I.decl.targets = [...new Set(I.decl.targets.map((t) => (t === a.from ? a.to : t)))];      // D92: turned onto somebody who is a target already, that one stays one target
      (I.data.retargets ??= []).push({ from: a.from, to: a.to, by: "gm" });
      dropPrompts(X, (p) => p.inst === I.id && p.about === a.from);
      break;
    }
    case "manual": return manual(X, I, isObj(a.result) ? a.result : {});
    default: return bad("badInput");
  }
  setInst(X, I);
  return ok({ inst: I.id });
}
const K_rolled = (I, key) => { const r = I.rolls?.[key]; return !!r && (r.forced != null || r.sixes != null); };
const rollStepOf = (I, key) => (key === "attack" || key.startsWith("def:") ? "roll" : key.startsWith("gate:") ? "gate" : key.startsWith("stun:") ? "effects" : key === "roll" ? "roll" : null);
/** "Resolve manually" (spec 5.3): the engine stops driving; what the GM entered is applied and journaled, and the transaction closes. */
export async function manual(X, I, res) {
  for (const above of X.state.stack.slice(X.state.stack.findIndex((i) => i.id === I.id) + 1).reverse()) await abortInst(X, above.id, true);
  noteOverride(X, I, "manual", null, null);
  I.status = "manual"; I.data.manual = { note: String(res.note ?? "").slice(0, 300) };
  if (["full", "quick"].includes(res.cost) && I.actor && !I.entry) {
    const r = P1.pay(X.state, I.actor, res.cost, { force: true }, { action: I.action, inst: I.id, tags: C.entryFor(X.state, I.actor, I.action, X.facts)?.tags ?? [] });
    if (r.ok) { write(X, I.tx, ["ledger", I.actor], r.ledger, I, "manual"); I.entry = r.entryId; }
    else (I.data.notes ??= []).push({ note: "costNotCharged", cost: res.cost, reason: r.reason });      // no unit of that kind is left: nothing is invented, the GM sees the note
  }
  for (const d of (Array.isArray(res.damage) ? res.damage : []).slice(0, 24)) {
    const c = X.facts.c(d?.target), amount = Math.max(0, Math.trunc(Number(d?.amount) || 0));
    if (!c || !amount) continue;
    const R = { effects: [] }, ab = K.copiesAbsorb({ state: X.state, facts: X.facts }, R, d.target, amount);                 // [B1910]: the GM's number is damage too, the copy bonus takes it first
    for (const e of R.effects) await applyEffect(X, I, e, "manual");
    if (ab.taken) await perform(X, I.tx, { t: "actor", uuid: c.actorUuid, path: "health", to: damage.applyDamage({ health: c.health, taken: ab.taken }).health, tx: I.tx }, I, "manual");   // [B2708]: never below 0
  }
  for (const d of (Array.isArray(res.stress) ? res.stress : []).slice(0, 24)) {
    const c = X.facts.c(d?.target), n = Math.max(0, Math.trunc(Number(d?.amount) || 0));
    if (c && n) await perform(X, I.tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: damage.applyStress({ resolve: c.resolve, stress: n }).resolve, tx: I.tx }, I, "manual");
  }
  for (const s of (Array.isArray(res.statuses) ? res.statuses : []).slice(0, 24)) {
    if (!P1.isId(s?.who) || typeof s.id !== "string") continue;
    const w = s.on === false ? M.statusRemove(X.state, s.who, s.id) : M.statusAdd(X.state, s.who, { id: s.id, source: { kind: "gm", name: "manual" } });
    write(X, I.tx, w.path, w.to, I, "manual");
  }
  setInst(X, I);
  await closeInst(X, I, typeof res.result === "string" ? res.result.slice(0, 24) : "manual");
  return ok();
}
/** One GM edit of the state = one transaction of its own (spec 14.2), so every edit is undoable from the journal. */
const editLabel = (X, op, a) => {                                                          // "GM: Health set -> Omni-Man": the edit as a language mark, whom or what it was about by name
  const about = [a?.combatant, a?.challenge, a?.vehicle, a?.observer, a?.subject, a?.token?.holder, a?.prey, a?.pursuer].flat().filter((id) => P1.isId(id)).map((id) => X.facts.c(id)?.name).filter(Boolean);
  const spot = typeof a?.zone === "string" ? a.zone : typeof a?.op?.zone === "string" ? a.op.zone : null;
  return { pub: "", gm: `{ITAC.journal.gm}: {ITAC.edit.${op}}${about.length ? ` -> ${[...new Set(about)].join(", ")}` : ""}${spot ? ` @ {zone:${spot.slice(0, 60)}}` : ""}` };
};
export async function gmEdit(X, op, a) {
  const tx = openTx(X, { label: editLabel(X, op, a) });
  const w = (path, to) => write(X, tx, path, to);
  const c = (id) => (P1.isId(id) ? X.facts.c(id) : null);
  let err = null, errParams = {};
  switch (op) {
    /* D53 [B2436], [R10] (D1, D2): "stunned" IS the lost next turn; the mark and the ledger's lost turn belong together. The GM's switch
       wrote the mark alone: switched off after a real Stun, the turn was still taken away with no mark to say why; switched on, no
       turn was lost. Now the GM's word on that state writes both, in one journal entry (one undo). */
    case "statusAdd": if (c(a.combatant) && typeof a.status?.id === "string") {
      const src = a.status.source ?? { kind: "gm", name: "gm" }, x = M.statusAdd(X.state, a.combatant, { ...a.status, source: src }); w(x.path, x.to);
      if (a.status.id === "stunned" && X.state.ledger?.[a.combatant] && !X.state.ledger[a.combatant].lostTurn) w(["ledger", a.combatant], Lg.loseNextTurn(X.state.ledger[a.combatant], M.source(src)));
    } else err = "badInput"; break;
    case "statusRemove": if (P1.isId(a.combatant)) {
      const x = M.statusRemove(X.state, a.combatant, String(a.id)); w(x.path, x.to);
      const L = X.state.ledger?.[a.combatant];
      if (String(a.id) === "stunned" && L && (L.lostTurn || L.noInterrupts)) w(["ledger", a.combatant], Lg.clearLostTurn(L));
    } else err = "badInput"; break;
    /* `value`: the number to set; `delta` (P8f): a step from what the character has NOW, read by the executor at the moment of the
       edit. The map's steppers send steps: an absolute number counted on the GM's screen from what stood there when the menu opened
       took back whatever hit the character in the meantime. */
    case "setHealth": case "setResolve": {
      const cc = c(a.combatant), hp = op === "setHealth", cur = Number(hp ? cc?.health : cc?.resolve), max = Number(hp ? cc?.maxHealth : cc?.maxResolve);
      const d = Number.isFinite(Number(a.delta)) && a.value == null ? Math.trunc(Number(a.delta)) : null;
      const v = d == null ? Math.trunc(Number(a.value)) : Math.max(0, Math.min(Number.isFinite(max) && max > 0 ? max : Infinity, (Number.isFinite(cur) ? cur : 0) + d));
      if (!cc || !Number.isFinite(v) || v < 0) { err = "badInput"; break; }
      await perform(X, tx, { t: "actor", uuid: cc.actorUuid, path: hp ? "health" : "resolve", to: v, tx });
      /* D59 [B2707]: Health is the character's state, so a correction of it corrects the state with it, in the same journal entry.
         Raised from 0: no longer broken, nor knocked out by that break. Set to 0: broken (it holds and carries nobody); no injury is
         rolled and nobody is asked: the correction is the GM's word (ruling P8f-R3, question P8f-2). A machine and a challenge have
         no such state (mods-pure.outOfAction). */
      if (hp && cc.kind !== "vehicle" && cc.kind !== "challenge" && Number.isFinite(cur)) {
        const drop = (who, id) => { if (M.hasStatus(X.state, who, id)) { const x = M.statusRemove(X.state, who, id); w(x.path, x.to); } };
        if (v > 0) { drop(a.combatant, "broken"); if (cur <= 0) drop(a.combatant, "unconscious"); }
        else if (cur > 0) {
          if (!M.hasStatus(X.state, a.combatant, "broken")) { const x = M.statusAdd(X.state, a.combatant, { id: "broken", source: { kind: "gm", name: "gm" } }); w(x.path, x.to); emit(X, null, { type: "healthSet", target: a.combatant, out: "broken", itx: tx }); }      // FXQ2 (ADVS-D6): the statistics count the defeat (no number in it); `itx`: its undo takes it back
          for (const e of [...K.grappleRelease(X.state, a.combatant), ...K.carryRelease(X.state, a.combatant)]) drop(e.who, e.id);
        }
      }
      break;
    }
    case "tokenAdd": { const t = M.makeToken({ ...a.token, id: a.token?.id ?? nextId(X, "t") }); if (t && c(t.holder)) w(["tokens", `#${t.id}`], t); else err = "badInput"; break; }
    case "tokenRemove": if (P1.isId(a.id)) w(["tokens", `#${a.id}`], null); else err = "badInput"; break;
    case "triggerAdd": { const t = isObj(a.trigger) ? S.sanitizeTrigger({ ...J.clone(a.trigger), id: P1.isId(a.trigger.id) ? a.trigger.id : nextId(X, "g"), source: M.source(a.trigger.source), runs: 0 }) : null; if (t) w(["triggers", `#${t.id}`], t); else err = "badInput"; break; }
    case "triggerRemove": if (P1.isId(a.id)) w(["triggers", `#${a.id}`], null); else err = "badInput"; break;
    case "counterSet": if (typeof a.key === "string" && /^(round|scene|zone|session):[\w.:@-]{1,56}$/.test(a.key) && Number.isFinite(a.value)) w(["counters", a.key], a.value > 0 ? Math.trunc(a.value) : null); else err = "badInput"; break;
    case "effectAdd": { const e = M.makeEffect({ ...a.effect, id: a.effect?.id ?? nextId(X, "f") }); if (e) w(["effects", `#${e.id}`], e); else err = "badInput"; break; }
    case "effectEnd": { const ws = P1.isId(a.id) ? M.effectEndWrites(X.state, a.id) : []; if (ws.length) { for (const x of ws) w(x.path, x.to); emit(X, null, { type: "effectEnd", effect: { id: a.id } }); } else err = "gone"; break; }
    case "powerGrant": {
      const e = C.sanitizeEntry(a.entry);
      if (!e || !c(a.combatant)) { err = "badInput"; break; }
      const id = nextId(X, "f");
      w(["effects", `#${id}`], M.makeEffect({ id, kind: "borrowedPower", holder: a.combatant, source: a.source ?? { kind: "gm", name: e.id }, data: { entry: e }, ends: a.ends ?? { at: "sceneEnd" } }));
      break;
    }
    case "powerRevoke": { const ids = (X.state.effects ?? []).filter((e) => e.kind === "borrowedPower" && e.holder === a.combatant && e.data?.entry?.id === a.id).map((e) => e.id); if (ids.length) for (const id of ids) w(["effects", `#${id}`], null); else err = "gone"; break; }
    case "itemState": { const it = M.makeGroundItem({ ...a.item, id: a.item?.id ?? nextId(X, "i") }); if (it) w(["items", `#${it.id}`], a.remove ? null : it); else err = "badInput"; break; }
    case "reveal": if (c(a.combatant)) { const r = {}; for (const k of ["stats", "powers", "health"]) if (a[k]) r[k] = 1; w(["revealed", a.combatant], Object.keys(r).length ? r : null); } else err = "badInput"; break;
    case "knowledgeSet": if (P1.isId(a.observer) && P1.isId(a.subject) && ["seen", "unseen", null].includes(a.value ?? null)) w(["knowledge", a.observer, a.subject], a.value ?? null); else err = "badInput"; break;
    case "karmaNote": if (isObj(a.note) && ["wreckedZone", "savedBystanders", "failedBystanders", "killed"].includes(a.note.kind)) w(["karma"], [...X.state.karma, { id: nextId(X, "k"), who: String(a.note.who ?? "").slice(0, 40), kind: a.note.kind, round: X.state.round, zone: typeof a.note.zone === "string" ? a.note.zone.slice(0, 40) : undefined, note: typeof a.note.note === "string" ? a.note.note.slice(0, 300) : undefined }]); else err = "badInput"; break;
    case "npcPolicy": if (P1.isId(a.combatant) && isObj(a.policy)) { const pol = {}; for (const k of ["block", "dodge"]) if (["ask", "always", "never"].includes(a.policy[k])) pol[k] = a.policy[k]; if (["ask", "never"].includes(a.policy.push)) pol.push = a.policy.push; if (["ask", "ko", "kill", "crit"].includes(a.policy.onBroken)) pol.onBroken = a.policy.onBroken; if (typeof a.policy.major === "boolean") pol.major = a.policy.major; if (a.policy.quick === true) pol.quick = true;      /* U61: a minion group settled quickly (flows/kit.mjs quickGroup) */ if (["defence", "turn"].includes(a.policy.keepQuickFor)) pol.keepQuickFor = a.policy.keepQuickFor; w(["npc", a.combatant], pol); } else err = "badInput"; break;
    case "ledgerEdit": {                                                                    // one implementation with the reducer's operation (ops-pure.ledgerEditOf); here it is journaled
      if (!P1.isId(a.combatant) || !X.state.ledger[a.combatant]) { err = "gone"; break; }
      const legacy = a.edit ? a : P1.isId(a.voidEntry) ? { ...a, edit: "void", entry: a.voidEntry } : isObj(a.grant) ? { ...a, edit: "grant", grant: { template: "gm", ...a.grant } } : null;
      const r = legacy ? ledgerEditOf(X.state, legacy) : null;
      if (!r?.ok) { err = r?.code ?? "badInput"; errParams = r?.params ?? {}; break; }
      w(["ledger", a.combatant], r.ledger);
      if (legacy.edit === "clearLostTurn" && M.hasStatus(X.state, a.combatant, "stunned")) { const x = M.statusRemove(X.state, a.combatant, "stunned"); w(x.path, x.to); }      // the mark goes with the lost turn it stands for [B2436]
      if (r.consent) openPrompt(X, null, { key: "c", kind: "grantConsent", to: addresseeOf(X, a.combatant), about: a.combatant, options: [{ id: "yes", label: "yes" }, { id: "no", label: "no" }], data: { combatant: a.combatant, grant: r.consent.id, kind: r.consent.kind, from: r.consent.from ?? null } }, "grant");   // [plan 5.3], [B1708]
      break;
    }
    case "setFree": if (a.combatant == null) w(["free"], a.on ? Object.fromEntries(Object.keys(X.state.ledger).map((k) => [k, 1])) : {}); else if (P1.isId(a.combatant)) w(["free", a.combatant], a.on ? 1 : null); else err = "badInput"; break;
    case "setMode": {
      if (!["tactical", "free", "off"].includes(a.mode)) { err = "badInput"; break; }
      if (w(["mode"], a.mode)) emit(X, null, { type: "mode", mode: a.mode });
      if (a.mode !== "tactical") X.state = { ...X.state, stack: X.state.stack.map((i) => ({ ...i, status: "manual" })) };       // spec 14.5: nothing is discarded, open instances are parked as manual
      break;
    }
    /* ---- P6: what the GM says about an item of a sheet (which book entry it is, whether it is out of the fight, what an Immunity is about) and who
       summoned a combatant [I14]. Both are edits of documents outside the state; the host hands back what stood there before, so the journal undoes them. */
    case "kitFlag": {
      const cc = c(a.combatant), key = ["kit", "off", "types", "alt"].includes(a.key) ? a.key : null;
      if (!cc || !key || typeof a.item !== "string") { err = "badInput"; break; }
      const value = key === "off" || key === "alt" ? a.value === true : key === "kit" ? (typeof a.value === "string" && a.value ? a.value.slice(0, 60) : null) : Array.isArray(a.value) ? a.value.filter((s) => typeof s === "string" && s).map((s) => s.slice(0, 24)).slice(0, 12) : null;
      await perform(X, tx, { t: "kitFlag", uuid: cc.actorUuid, item: a.item.slice(0, 40), key, value, tx });
      break;
    }
    case "summonSet": {
      if (!c(a.combatant) || (a.owner != null && !c(a.owner)) || a.owner === a.combatant) { err = "badInput"; break; }
      await perform(X, tx, { t: "summonFlag", combatant: a.combatant, owner: a.owner ?? null, tx });
      break;
    }
    /* W1 (U44): the GM put a token down by hand on the map (Alt-drop: no route, no price, nobody asked). The map has already moved it
       and handed over the op that puts it back; the placement becomes a transaction of its own, so it is in the journal and is
       undone like every other override. */
    case "placed": {
      const cc = c(a.combatant), inv = a.inverse;
      if (!cc || !isObj(inv) || inv.op !== "tokens" || !Array.isArray(inv.rows) || !inv.rows.length || inv.rows.length > 24) { err = "badInput"; break; }
      await perform(X, tx, { t: "placed", who: a.combatant, inverse: J.clone(inv), to: typeof a.zone === "string" ? a.zone.slice(0, 60) : null, tx });
      /* D55 [B2496-2497], [B2392] (D7, D12): a grapple and a carry are two characters in ONE place. Put somewhere else by hand, the
         pair is over, as after a move, a throw or a fall (flows/kit.separated), in this same journal entry: undo puts the token back
         and the link with it. */
      for (const e of K.separated(view(X), [a.combatant])) if (e.t === "status-" && M.hasStatus(X.state, e.who, e.id)) { const x = M.statusRemove(X.state, e.who, e.id); w(x.path, x.to); }
      emit(X, null, { type: "placed", combatant: a.combatant, zone: typeof a.zone === "string" ? a.zone.slice(0, 60) : undefined, cause: "gm" });
      break;
    }
    case "zoneSet": case "levelSet": case "borderSet": case "zoneOp": {                    // one write of the zones API; the inverse it returns is journaled (zones-pure.mjs)
      const zop = op === "zoneSet" ? ZP.zoneOp(a.zone, a.patch) : op === "levelSet" ? ZP.levelOp(ZP.tokenIdOf(c(a.combatant)?.tokenUuid ?? a.token), a.to)
        : op === "borderSet" ? ZP.borderOp(a.border, a) : ZP.validOp(a.zop) ? J.clone(a.zop) : null;
      if (!zop) { err = "badInput"; break; }
      const res = await perform(X, tx, { t: "zones", op: zop, tx });
      if (res && res.ok === false) { err = "illegal"; errParams = { reason: String(res.reason ?? "zones").slice(0, 40) }; break; }
      emit(X, null, { type: "zoneChange", ...ZP.changeOf(zop), cause: "gm" });
      break;
    }
    /* ---- P7: challenges, vehicles, chases. Each is one undoable transaction like every other GM edit. */
    case "challengeSetup": {                                                                // a book preset (or none) for a challenge in the fight: its options, its side effects as waiting triggers [R22]
      const cc = c(a.challenge), preset = Challenge.PRESETS.includes(a.preset) ? a.preset : null;
      if (!cc || cc.kind !== "challenge") { err = "badInput"; break; }
      const heroes = (X.host.parts?.() ?? []).filter((p) => p.hero && !p.defeated && !p.summonOf).map((p) => p.id);
      const plan = Challenge.setup(preset, { challenge: a.challenge, name: cc.name, zone: X.facts.zone?.(a.challenge)?.key ?? null, heroes });
      for (const g of (X.state.triggers ?? []).filter((t) => t.run?.challenge === a.challenge)) w(["triggers", `#${g.id}`], null);
      w(["challenges", a.challenge], a.clear === true ? null : { ...plan.config, name: String(cc.name ?? "").slice(0, 80), manual: plan.manual });
      if (a.clear !== true) for (const t of plan.triggers) { const g = S.sanitizeTrigger({ ...t, id: nextId(X, "g"), source: M.source(t.source), runs: 0 }); if (g) w(["triggers", `#${g.id}`], g); }
      const zop = a.clear !== true && plan.zone ? ZP.zoneOp(plan.zone.key, plan.zone.patch) : null;
      if (zop) { const res = await perform(X, tx, { t: "zones", op: zop, tx }); if (!(res && res.ok === false)) emit(X, null, { type: "zoneChange", ...ZP.changeOf(zop), cause: "gm" }); }
      /* D102: the HUD and the engine read the challenge's sheet, so a book preset writes its rating and time there (journaled with the
         set-up, undone with it). `keep: true` keeps the sheet's numbers (the GM's own). Question C-D102 (combat-questions.md). */
      const nums = preset && a.clear !== true && a.keep !== true ? Challenge.presetNumbers(preset) : { rating: null, time: null };
      const put = async (path, to) => { if (to != null && Number(cc[path]) !== to) await perform(X, tx, { t: "actor", uuid: cc.actorUuid, path, to, tx }); };
      await put("maxHealth", nums.rating); await put("health", nums.rating);
      await put("maxResolve", nums.time); await put("resolve", nums.time);
      emit(X, null, { type: "challenge", challenge: a.challenge, rating: nums.rating ?? cc.health, timeLeft: nums.time ?? cc.resolve, state: "setup", preset });
      break;
    }
    case "vehicleSet": {                                                                    // who sits where, and the state of the machine [B2936]
      const vf = c(a.vehicle);
      if (!vf || vf.kind !== "vehicle") { err = "badInput"; break; }
      const fx = (list) => { for (const e of list) { if (e.t === "state") w(e.path, e.to); else { const x = e.t === "status+" ? M.statusAdd(X.state, e.who, e.status) : M.statusRemove(X.state, e.who, e.id); w(x.path, x.to); } } };
      if (isObj(a.seat)) {
        const who = a.seat.who, role = ["driver", "passenger"].includes(a.seat.role) ? a.seat.role : null, ride = P1.isId(who) ? Vehicle.rideOf(X.state, who) : null;
        if (!c(who) || ["vehicle", "challenge"].includes(c(who).kind)) { err = "badInput"; break; }
        if (ride && ride.vehicle !== a.vehicle) fx(Vehicle.seatEffects(X.state, who, ride.vehicle, null));
        if (role || ride?.vehicle === a.vehicle) fx(Vehicle.seatEffects(X.state, who, a.vehicle, role));
        emit(X, null, { type: "vehicle", vehicle: a.vehicle, who, state: role ? "entered" : "left", role: role ?? undefined });
      }
      const flag = (path, v) => { if (typeof v === "boolean") w(["vehicles", a.vehicle, ...path], v ? 1 : null); };
      flag(["started"], a.started); flag(["wrecked"], a.wrecked); flag(["destroyed"], a.wrecked === false ? false : undefined); flag(["off", "engine"], a.engineOff); flag(["off", "weapon"], a.weaponOff);
      if (a.wrecked === true || a.engineOff === true) w(["vehicles", a.vehicle, "started"], null);
      if (Number.isFinite(a.hits)) w(["vehicles", a.vehicle, "hits"], Math.max(0, Math.min(99, Math.trunc(a.hits))) || null);
      break;
    }
    case "chaseStart": {                                                                    // fight -> chase [B3412]: the cards go, the tokens stand in the off-map place of the map
      if (X.state.stack.length || X.state.phase !== "turns") { err = "busy"; break; }
      const plan = Chase.startPlan(X.state, X.facts, a, Number(X.host.setting?.("tacticsChaseLostAt")) || undefined);
      if (!plan.ok) { err = "illegal"; errParams = { reason: plan.reason }; break; }
      w(["chase"], { ...plan.chase, no: (Number(X.state.chaseEnded?.n) || Number(X.state.chase?.no) || 0) + 1 }); w(["kind"], "chase"); if (X.state.chaseEnded) w(["chaseEnded"], null); w(["init"], { ...S.newInit(), deck: X.state.init?.deck ?? 10 });      // CHASE (U168): the card of the last chase goes; T064: `no` numbers the chases of this fight (each end card is put away by it)
      X.state = { ...X.state, init: { ...X.state.init, cur: X.state.init.cur ?? null, curMember: X.state.init.curMember ?? null } };       // the journal writes "nobody" by removing the key; the state keeps it as null
      for (const p of plan.puts) await perform(X, tx, { t: "zput", who: p.who, to: "@chase", group: p.group, tx });
      emit(X, null, { type: "chase", state: "start", distance: plan.chase.distance, sides: plan.chase.sides });
      break;
    }
    case "chaseSet": {
      if (P1.isId(a.unit) && X.state.stack.length) { err = "busy"; break; }                  // P8e-3: nobody joins or drops out under a chase roll that is being made (the one asked to roll could leave it); the distance can still be set
      const next = Chase.setPatch(X.state, a);
      if (!next) { err = "gone"; break; }
      if (P1.isId(a.unit)) {                                                                 // somebody joins or drops out: the token follows, and the way back is remembered [D]
        const was = Chase.chaseOf(X.state).back?.[a.unit], spot = X.facts.zone?.(a.unit)?.spot, group = Vehicle.occupants(X.state, a.unit), back = { ...(next.back ?? {}) };
        if (a.side && typeof spot === "string" && !spot.startsWith("@")) { back[a.unit] = spot; await perform(X, tx, { t: "zput", who: a.unit, to: "@chase", group, tx }); }
        else if (!a.side && typeof was === "string") { delete back[a.unit]; await perform(X, tx, { t: "zput", who: a.unit, to: was, group, tx }); }
        next.back = back;
      }
      w(["chase"], next); emit(X, null, { type: "chase", state: "set", distance: next.distance });
      break;
    }
    case "chaseEnd": {                                                                      // chase -> fight (or its end) [B3436]: everyone back where the chase began; the round driver deals the cards
      const ch = Chase.chaseOf(X.state);
      if (!ch) { err = "gone"; break; }
      if (X.state.stack.length) { err = "busy"; break; }
      /* ANSD (CHASE-4, the user 2026-11-12): on "escaped" the fleeing NPCs leave the fight: a fleeing unit whose people are all NPCs (somebody
         on foot, or a vehicle with everybody aboard) is taken off the map and out of the Combat, as a summon leaves (one journal entry with
         the end: the undo brings them back with their ids). A unit with a player's character aboard stays, everybody in it. */
      const outcome = Chase.OUTCOMES.includes(a.outcome) ? a.outcome : "combat";
      const gone = outcome === "escaped" ? Chase.escapedNpcs(X.state, X.facts) : [];
      const goneIds = new Set(gone.flatMap((u) => [u.id, ...u.people]));
      for (const p of Chase.endPlan(X.state).puts) if (!goneIds.has(p.who)) await perform(X, tx, { t: "zput", who: p.who, to: p.to, group: p.group, tx });
      /* FXE3 (D204): one Foundry hid when the chase ended stays hidden from the players once gone (the Combat no longer lists it: view-pure
         reads `hid` off this record, engine.mjs metaOf) */
      const names = [...goneIds].map((id) => ({ id, name: String(X.facts.c(id)?.name ?? "").slice(0, 80), ...(X.facts.c(id)?.hidden === true ? { hid: 1 } : {}) }));
      /* what the roster would prune once they are gone (ops-pure removeOne: the vehicle's record, the seats, the ledger ...) is written
         here, in this transaction, so the undo puts it back with the documents (live 2026-11-13: the truck came back without its crew) */
      /* FXC2 (D197): ALL of it, by the roster's own leave (removeOne, D46): what lasts "until the next turn of" a leaver (a hero it snared),
         its tokens, triggers about it, prompts about it; the bare nulls of ANSD hid the leavers from the roster, so nothing of that ended */
      if (gone.length) leaveWrites(X, gone.flatMap((u) => [...u.people, u.id]), w);
      for (const u of gone) for (const id of [...u.people, u.id]) await perform(X, tx, { t: "summonRemove", combatant: id, tx });
      w(["kind"], "combat"); w(["chase"], null);
      /* CHASE (U168): how the chase ended stands in the state until the next chase starts, so every seat shows the same end card (each
         seat puts it away on its own, by its number `n`) */
      w(["chaseEnded"], { n: Number(ch.no) || (Number(X.state.chaseEnded?.n) || 0) + 1, outcome, distance: ch.distance, lostAt: ch.lostAt, rounds: ch.round ?? 0, round: X.state.round, sides: { prey: Chase.inChase(view(X), ch.sides?.prey), pursuer: Chase.inChase(view(X), ch.sides?.pursuer) },      // FXJ2 (D214): who was still in it
        ...(names.length ? { gone: names } : {}) });      // ANSD (CHASE-4): who left the fight with the end (their names: the Combat no longer knows them)
      emit(X, null, { type: "chase", state: "end", outcome, distance: ch.distance, ...(names.length ? { gone: names.map((x) => x.id) } : {}) });
      break;
    }
    default: err = "unknown";
  }
  if (err) { const t = X.state.txOpen[tx]; await undoOps(X, t.ops); const { [tx]: _g, ...rest } = X.state.txOpen; X.state = { ...X.state, txOpen: rest }; return bad(err, errParams); }
  closeTx(X, tx, editLabel(X, op, a));
  emit(X, null, { type: "override", op, gmOnly: 1 });
  return ok();
}
export async function opUndo(X, a) {
  const order = J.undoOrder(X.log, a.tx);
  if (!order) return bad("gone");
  if (X.state.stack.length) return bad("busy");                                             // undo re-opens nothing and never runs under a live action
  const list = a.force === true ? [a.tx] : order;                                           // spec 15: LIFO by default; a forced single undo behind a drift check
  const mode = ["restore", "difference", "leave"].includes(a.drift) ? a.drift : null;
  /* BH7-3: a map write cannot be taken back while the GM has another scene open, and an entry marked undone is never offered
     again: refuse before anything is touched */
  if (X.host.mapOpen?.() === false && list.some((id) => X.log.list.find((t) => t.id === id)?.ops.some((op) => op.t === "zones"))) return bad("illegal", { reason: "otherScene" });
  if (a.force === true) {
    const tx = X.log.list.find((t) => t.id === a.tx), drifts = [];
    for (const op0 of tx.ops) {
      const op = liveOp(X, op0, tx.round);
      const cur = op.t === "state" ? X.state : op.t === "actor" ? X.facts.actorValue?.(op.uuid, op.path) : undefined;
      const d = cur === undefined ? null : J.driftOf(op, cur);
      if (d) drifts.push({ t: op.t, path: op.t === "state" ? d.path : op.path, uuid: op.uuid, expected: d.expected, current: d.current });
    }
    if (drifts.length && !mode) return bad("drift", { list: drifts.slice(0, 20) });
  }
  /* an inverse the host could not carry out (the map refused it, a document is gone): the undo goes on, since the writes before it
     cannot be taken back as one, and the answer and the event NAME what stayed as it was, for the GM to put right by hand */
  const f0 = X.failed.length, host = (id, op, eff) => inverse(X, op, eff, id);
  for (const id of list) {
    const tx = X.log.list.find((t) => t.id === id), n0 = X.failed.length;
    for (const op0 of [...tx.ops].reverse()) {
      const op = liveOp(X, op0, tx.round);
      if (op.t === "state") {
        if (a.force && mode === "leave" && J.driftOf(op, X.state)) continue;
        X.state = J.applyStateOp(X.state, op, true);
      } else if (op.t === "actor" && a.force) {
        const cur = X.facts.actorValue?.(op.uuid, op.path), to = cur !== undefined && J.driftOf(op, cur) ? J.resolveDrift(op, cur, mode ?? "restore") : op.from;
        if (to !== undefined) await host(id, op, { t: "actor", uuid: op.uuid, path: op.path, to });
      } else { const eff = J.inverseEffect(op); if (eff) await host(id, op, eff); }
    }
    X.log = J.markUndone(X.log, id, X.host.now(), X.failed.slice(n0));
    /* U10: the players are told what the GM took back: the result they read is marked, and a line of its own says so */
    const was = (X.state.news ?? []).find((n) => n.tx === id && n.kind === "action" && !n.undone);
    if (was) X.state = { ...X.state, news: X.state.news.map((n) => (n.tx === id ? { ...n, undone: 1 } : n)) };
    pushNews(X, { kind: "undo", ...(was ? { actor: was.actor, action: was.action, ...(was.name ? { name: was.name } : {}), ...(was.secret ? { secret: 1 } : {}),
      ...(was.hid ? { hid: 1, ...(was.hidA ? { hidA: 1 } : {}), ...(Array.isArray(was.hidT) ? { hidT: was.hidT.slice(0, 12) } : {}) } : {}) } : {}) });      // FXE3: the undo of a line kept from the players (U120) is kept from them too
    emit(X, null, { type: "undo", tx: id, ...(X.failed.length > n0 ? { failed: X.failed.slice(n0).map((f) => ({ t: f.t, reason: f.reason })) } : {}) });
  }
  /* FXV (P8e-9): a grant taken back by the undo takes its card of consent with it (an answer to it changed nothing and only then the card went) */
  const pendingGrant = (p) => (X.state.ledger?.[p.data?.combatant]?.grants ?? []).some((g) => g.id === p.data?.grant && g.consent === "pending");
  dropPrompts(X, (p) => p.kind === "grantConsent" && !p.answered && !pendingGrant(p));
  X.facts = liveFacts(X); X.changed = true;
  return ok({ undone: list });                                                              // what an inverse could not do is in the answer's `failed` (handle)
}
export async function opHazard(X, a) {
  const h = isObj(a.hazard) ? { kind: String(a.hazard.kind), intensity: Math.max(1, Math.min(12, Math.trunc(Number(a.hazard.intensity) || 1))), inZone: a.hazard.inZone !== false, amount: Math.max(0, Math.trunc(Number(a.hazard.amount) || 0)), armor: a.hazard.armor === true, source: typeof a.hazard.source === "string" ? a.hazard.source.slice(0, 24) : undefined, cause: a.hazard.cause, id: String(a.hazard.id ?? a.hazard.kind).slice(0, 40), zone: typeof a.hazard.zone === "string" ? a.hazard.zone.slice(0, 40) : undefined } : null;
  const inst = makeInst(X, { action: "hazard", actor: null, decl: { action: "hazard", targets: [...new Set((Array.isArray(a.targets) ? a.targets : []).filter(P1.isId))].slice(0, 40), helpers: [], exploits: [], stressTotal: 0 }, cause: a.cause === "trigger" ? "trigger" : "gm", flow: "hazard", data: { hazard: h }, initiator: { type: "hazard", id: h?.id ?? "hazard" }, parent: top(X)?.id ?? null });
  const l = Hazard.legality(view(X), inst);
  if (!l.ok) return bad("illegal", { reason: l.reason });
  inst.tx = openTx(X, { inst: inst.id });
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); inst.cause = "trigger"; }
  pushInst(X, inst);
  if (!a.quiet) emit(X, inst, { type: "trigger", at: a.at ?? "gm", subject: { zone: h.zone }, run: { type: h.kind } });
  return ok({ inst: inst.id });
}

/** P7, GM op: one round of the chase [B3432] as an instance (flows/chase.mjs). */
export async function opChaseRound(X, a = {}) {
  if (X.state.stack.length) return bad("busy");
  if (a.obstacle != null && !Chase.OBSTACLES.includes(a.obstacle)) return bad("badInput", { field: "obstacle" });      // CHASE (U176)
  const spec = Chase.roundSpec(a.obstacle ?? null);
  const inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: "gm", flow: spec.flow });
  const l = FLOWS[inst.flow].legality(view(X), inst);
  if (!l.ok) return bad("illegal", { reason: l.reason, ...l.params });
  inst.tx = openTx(X, { inst: inst.id });
  pushInst(X, inst);
  emit(X, inst, { type: "actionDeclared", decl: { action: spec.action }, cost: "none", stress: 0, targets: [] });
  return ok({ inst: inst.id });
}
/** D101: would the chase roll be legal in the NEXT round (the one the director opens for a second roll in a round)? Pure: nothing is
    written, no round is opened. -> { ok:true } | the refusal opChaseRound would answer */
export function chaseRoundProbe(state, host) {
  const ch = state?.chase;
  const X = makeX(ch ? { ...state, chase: { ...ch, rolled: null } } : state, null, host, null);
  const l = FLOWS[Chase.roundSpec().flow].legality(view(X));
  return l.ok ? { ok: true } : bad("illegal", { reason: l.reason, ...l.params });
}
/* P7 [R22] [I12] [B2841]: the end of a round runs the clock of every challenge down by one. One transaction per challenge, so the GM can
   take a tick back; at 0 the "time is up" card of the round driver opens (its answer `run` comes back as the effect `challengeFail`).
   The end-of-round side effects that are due are GM-run instances. Off with the world setting `challengesCombatTime`. */
export async function challengeClock(X) {
  if (X.host.setting?.("challengesCombatTime") === false) return;
  for (const p of (X.host.parts?.() ?? []).filter((x) => x.challenge && !x.defeated)) {
    /* FXN (bug hunt 4, suspicion 4): while the GM's "old clock" card about this challenge (U157 challengeStale) waits unanswered, its
       clock does not run: nothing changes without that word, so "time is up" cannot open beside it and "Reset" never puts back a
       clock whose failure card already stands */
    if (Object.values(X.state.prompts ?? {}).some((q) => q.kind === "challengeStale" && q.about === p.id && !q.answered)) continue;
    const c = X.facts.c(p.id), r = Challenge.clock(c, Challenge.cfgOf(X.state, p.id));
    if (!r) continue;
    if (r.to != null && r.to !== c.resolve) {
      const tx = openTx(X, {});
      await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: r.to, tx });
      closeTx(X, tx, { pub: c.hidden ? "" : `${cMark(p.id)}: {ITAC.journal.clock} ${r.to}`, who: whoOf(X, [p.id]), gm: `${c.name ?? ""}: {ITAC.journal.clock} ${c.resolve} -> ${r.to}` });
      emit(X, null, { type: "challenge", challenge: p.id, rating: c.health, timeLeft: r.to, state: r.failed ? "failed" : "active", clock: 1 });
    }
    if (r.failed && !Object.values(X.state.prompts).some((q) => q.kind === "challengeFail" && q.about === p.id && !q.answered))
      openPrompt(X, null, { key: "cf", kind: "challengeFail", to: "gm", about: p.id, options: [{ id: "run", label: "run" }, { id: "other", label: "other" }], data: { effects: Challenge.failKinds(Challenge.cfgOf(X.state, p.id)) } }, "roundEnd");
    for (const kind of r.effects) pushManual(X, p.id, kind, { at: "roundEnd" });
  }
}
/* U157: a challenge whose clock counted in rounds already ran (time left below its limit) when this fight starts was counted down in an
   earlier fight: its countdown would mean nothing here (at 0 it never ticks again). The GM gets ONE card per such challenge: start its
   clock again (the time back to its limit), or leave it as it is. Nothing changes without that word. */
export function challengeStale(X) {
  if (X.host.setting?.("challengesCombatTime") === false) return;
  for (const p of (X.host.parts?.() ?? []).filter((x) => x.challenge && !x.defeated)) {
    const c = X.facts.c(p.id);
    if (!c || (c.timeUnit ?? "rounds") !== "rounds" || !(c.maxResolve > 0) || !(c.resolve < c.maxResolve) || !(c.health > 0)) continue;
    if (Object.values(X.state.prompts).some((q) => q.kind === "challengeStale" && q.about === p.id && !q.answered)) continue;
    openPrompt(X, null, { key: "cs", kind: "challengeStale", to: "gm", about: p.id, options: [{ id: "reset", label: "ITAC.opt.clockReset" }, { id: "keep", label: "ITAC.opt.clockKeep" }], data: { left: Math.max(0, c.resolve), max: c.maxResolve } }, "start");
  }
}
export async function challengeReset(X, cid) {
  const c = P1.isId(cid) ? X.facts.c(cid) : null;
  if (!c || !(c.maxResolve > 0) || c.resolve === c.maxResolve) return;
  const tx = openTx(X, {}), from = c.resolve, max = c.maxResolve;
  await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: max, tx });
  closeTx(X, tx, { pub: c.hidden ? "" : `${cMark(cid)}: {ITAC.journal.clockReset} ${max}`, who: whoOf(X, [cid]), gm: `${c.name ?? ""}: {ITAC.journal.clockReset} ${from} -> ${max}` });
  emit(X, null, { type: "challenge", challenge: cid, rating: c.health, timeLeft: max, state: "active", clock: 1 });
}
/* "Run the consequence" of a challenge whose time ran out [B2841]: the ward resets by itself [B2876]; what the engine has no flow for
   becomes a GM-run instance that names it. */
export async function challengeFailRun(X, cid) {
  const c = P1.isId(cid) ? X.facts.c(cid) : null, cfg = Challenge.cfgOf(X.state, cid);
  if (!c || c.kind !== "challenge") return;
  const r = Challenge.failRun(c, cfg);
  if (r.ward) {
    const tx = openTx(X, {});
    await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "health", to: r.ward.rating, tx });
    await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: r.ward.time, tx });
    write(X, tx, ["challenges", cid, "dice"], r.ward.dice); write(X, tx, ["challenges", cid, "resets"], r.ward.resets); write(X, tx, ["challenges", cid, "started"], {});
    closeTx(X, tx, { pub: c.hidden ? "" : `${cMark(cid)}: {ITAC.journal.wardReset}`, who: whoOf(X, [cid]), gm: `${c.name ?? ""}: {ITAC.journal.wardReset} (${r.ward.dice})` });
    if (!c.hidden) pushNews(X, { kind: "action", tx, actor: cid, action: null, result: "wardReset", rows: [] });      // FXR (U187): the players are told what the GM's Apply did
    emit(X, null, { type: "challenge", challenge: cid, rating: r.ward.rating, timeLeft: r.ward.time, state: "reset", dice: r.ward.dice });
  }
  else if (cfg && Object.keys(cfg).length && !cfg.done && X.state.challenges?.[cid]) {      // D47 [B2841]: failed for good, its clock stops (journaled, so an undo gives the challenge back); what it had set going stays with the GM
    const tx = openTx(X, {});
    write(X, tx, ["challenges", cid, "done"], "failed");
    closeTx(X, tx, { pub: c.hidden ? "" : `${cMark(cid)}: {ITAC.journal.challengeFailed}`, who: whoOf(X, [cid]), gm: `${c.name ?? ""}: {ITAC.journal.challengeFailed}` });
    if (!c.hidden) pushNews(X, { kind: "action", tx, actor: cid, action: null, result: "challengeFailed", rows: [] });      // FXR (U187)
    emit(X, null, { type: "challenge", challenge: cid, rating: c.health, timeLeft: c.resolve, state: "failed", done: 1 });
  }
  for (const kind of r.manual) if (!(kind === "blast" && failBlast(X, cid, c, cfg))) pushManual(X, cid, kind, { at: "onFail" });
}
/* D111 (spec 9.10: "the Blast 10 explosion of the Doomsday Device as a hazard instance"): the explosion of a failed challenge is the
   engine's blast hazard [B2856], [B2921]: the rating of the challenge's effect, everybody in the challenge's zone. Without a zone on the
   map (or nobody in it) it stays the GM's item. -> true when the instance stands */
function failBlast(X, cid, c, cfg) {
  const e = (cfg?.effects ?? []).find((x) => x.when === "onFail" && x.kind === "blast"), zone = X.facts.zone?.(cid)?.key;
  if (!e || typeof zone !== "string" || !zone) return false;
  const targets = (X.facts.inZoneKey?.(zone) ?? []).filter((id) => { const f = X.facts.c(id); return id !== cid && !!f && f.kind !== "challenge" && f.present !== false && !(f.kind === "minions" && !(Number(f.health) > 0)); });      // H2-2: D110's rule, an emptied group is out
  if (!targets.length) return false;
  const spec = Hz.specOf({ type: "blast", rating: e.rating, targets }, { zone }, view(X));
  if (!spec) return false;
  const inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: "trigger", flow: spec.flow, data: { ...spec.data, challengeFx: fxOf(cid, "blast", c) }, initiator: { type: "trigger", id: "blast" }, parent: top(X)?.id ?? null });
  if (!FLOWS[inst.flow].legality(view(X), inst).ok) return false;
  inst.tx = openTx(X, { inst: inst.id });
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); }
  pushInst(X, inst);
  emit(X, inst, { type: "trigger", at: "onFail", subject: { zone }, run: { type: "blast" } });
  return true;
}
/* U110: what a challenge does, kept on the instance, so the journal and the news name it in each reader's language */
export const fxOf = (cid, kind, c) => ({ challenge: cid, kind: String(kind).slice(0, 40), ...(c?.hidden ? { hidden: 1 } : {}) });
/** A side effect the GM runs by hand (spec 5.3): an instance that names it, with the challenge as its source. */
function pushManual(X, cid, kind, o = {}) {
  const name = X.facts.c(cid)?.name ?? cid;
  const inst = makeInst(X, { action: "other", actor: null, decl: { action: "other", targets: [], helpers: [], exploits: [], stressTotal: 0, text: `${name}: ${kind}`.slice(0, 300) }, cause: "trigger", flow: "other",
    data: { trigger: { at: o.at ?? null, run: { type: "challenge", kind, challenge: cid }, source: { kind: "challenge", owner: cid, name } }, challengeFx: fxOf(cid, kind, X.facts.c(cid)) }, initiator: { type: "trigger", id: String(kind).slice(0, 40) }, parent: top(X)?.id ?? null });
  inst.tx = openTx(X, { inst: inst.id }); inst.status = "manual";
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); }
  pushInst(X, inst);
}

/** P3, GM ops: a forced move (Knockback, Slam, anything that throws a character [B2435], [B2494]) or a fall [B2391] of one combatant, as
    an instance of its own (or on top of the open action). { op:"forcedMove", combatant, awayFrom | toward: combatant id or spot, direction?: { angle } | { dx, dy },
    distance, damage?, kind? } / { op:"fall", combatant, canGrab?, immune? } */
export async function opForced(X, op, a) {
  if (!P1.isId(a.combatant) || !X.facts.c(a.combatant)) return bad("badInput");
  const ref = (x) => (typeof x === "string" && x.length <= 60 ? x : undefined), n = (x, hi) => Math.max(0, Math.min(hi, Math.trunc(Number(x) || 0)));
  const dir = a.direction === "up" || a.direction === "down" ? a.direction : isObj(a.direction) ? (Number.isFinite(a.direction.angle) ? { angle: a.direction.angle } : Number.isFinite(a.direction.dx) && Number.isFinite(a.direction.dy) ? { dx: a.direction.dx, dy: a.direction.dy } : undefined) : undefined;
  const spec = op === "fall" ? Move.fallChild(a.combatant, { canGrab: a.canGrab === true, immune: a.immune === true })
    : Move.forcedChild(a.combatant, { awayFrom: ref(a.awayFrom), toward: ref(a.toward), direction: dir, distance: Math.max(1, n(a.distance, 12)), damage: n(a.damage, 99), by: P1.isId(a.by) ? a.by : undefined, kind: ["knockback", "slam"].includes(a.kind) ? a.kind : "forced" });
  const inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: "gm", flow: spec.flow, data: spec.data, initiator: spec.initiator, parent: top(X)?.id ?? null });
  const l = FLOWS[inst.flow].legality(view(X), inst);
  if (!l.ok) return bad("illegal", { reason: l.reason });
  inst.tx = openTx(X, { inst: inst.id });
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); inst.cause = "trigger"; }
  pushInst(X, inst);
  return ok({ inst: inst.id });
}

/** P5, GM op: a hazard the GM (or a trigger) sets off: { op:"hazardRun", run: { type: "blast" | "area" | "fireSpread" | "vacuum" | "disease", ... }, subject?: { zone?, combatant? } }
    (flows/hazards.mjs specOf). As every hazard it is an instance of its own, or sits on top of the open action. */
export async function opHazardRun(X, a) {
  const spec = Hz.specOf(isObj(a.run) ? a.run : null, isObj(a.subject) ? a.subject : {}, view(X));
  if (!spec) return bad("badInput");
  const inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: a.cause === "trigger" ? "trigger" : "gm", flow: spec.flow, data: spec.data, initiator: spec.initiator, parent: top(X)?.id ?? null });
  const l = FLOWS[inst.flow].legality(view(X), inst);
  if (!l.ok) return bad("illegal", { reason: l.reason });
  inst.tx = openTx(X, { inst: inst.id });
  if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); inst.cause = "trigger"; }
  pushInst(X, inst);
  if (!a.quiet) emit(X, inst, { type: "trigger", at: a.at ?? "gm", subject: { zone: spec.decl.zone }, run: { type: spec.action } });
  return ok({ inst: inst.id });
}
