/* scripts/tactics/engine-requests-pure.mjs -- the players' requests (spec 12.2): declare, amend, cancel, answer, preview, help, ask.
   Part of the ACTION ENGINE (engine-pure.mjs, package P2), moved there unchanged by cleanup C7 (IPU-26): engine-pure.mjs keeps the context,
   the journal plumbing, the effects, the instances, the stack driver and the entry point handle(), imports this part and re-exports every
   name it exported before, so every import path stays as it was. Pure like the rest of the engine: no Foundry globals, no clock, no randomness. */
import * as J from "./journal-pure.mjs";
import * as P1 from "./economy-pure.mjs";
import * as M from "./mods-pure.mjs";
import * as C from "./catalog-pure.mjs";
import * as ZP from "./zones-pure.mjs";
import * as K from "./flows/kit.mjs";
import { FLOWS, bad, ok, isObj, makeX, view, top, instOf, setInst, owns, emit, write, openTx, closeTx, undoOps, applyEffect, openPrompt, dropPrompts, makeInst, pushNews, cMark, whoOf, pushInst, label, publicDecl, abortInst, rewind } from "./engine-pure.mjs";
import { manual } from "./engine-gm-pure.mjs";

/* ------------------------------------------------------------------ requests: players (spec 12.2) */
/** The longest id of a choice (`decl.opt`): the relay and the engine cut at the same length, and no choice of the kit is longer (check-defects). */
export const OPT_MAX = 120;
function sanitizeDecl(d, action, staff = false) {
  /* D92 (spec 1.4): somebody named twice is named once. A doubled target counted as one target more (full auto lost a die for it) and
     the ledger entry in memory then differed from what the store keeps (state-pure dedupes an entry's targets). */
  const ids = (v, n = 12) => (Array.isArray(v) ? [...new Set(v.filter(P1.isId))].slice(0, n) : []);
  const out = { action, targets: ids(d?.targets), helpers: [], exploits: [], stressTotal: 0 };
  if (typeof d?.weapon === "string") out.weapon = d.weapon.slice(0, 120);
  if (typeof d?.power === "string") out.power = d.power.slice(0, 120);
  if (typeof d?.zone === "string") out.zone = d.zone.slice(0, 40);
  if (typeof d?.to === "string") out.to = d.to.slice(0, 60);                                // P3: where a move goes (a spot) or the border a door action works on
  if (typeof d?.mode === "string" && P1.isId(d.mode)) out.mode = d.mode.slice(0, 40);
  if (d?.pay === "quick" || d?.pay === "full") out.pay = d.pay;
  if (d?.stress === true || d?.stress === 1) out.stress = 1;
  if (typeof d?.airborne === "boolean") out.airborne = d.airborne;
  if (d?.force === true || d?.force === 1) out.force = true; else if (isObj(d?.force)) out.force = Object.fromEntries(Object.entries(d.force).filter(([k, x]) => ZP.isBorderKey(k) && (x === "door" || x === "wall")).slice(0, 12));
  if (Array.isArray(d?.carry)) out.carry = ids(d.carry, 4);
  if (Array.isArray(d?.path)) out.path = d.path.filter((z) => typeof z === "string").map((z) => z.slice(0, 40)).slice(0, 24);
  if (["charge", "grapple", "grappleAttack"].includes(d?.special)) out.special = d.special;
  for (const k of ["wreck", "area", "blind", "noPush", "secret"]) if (d?.[k] === true || d?.[k] === 1) out[k] = 1;
  if (Array.isArray(d?.fullAuto) ? d.fullAuto.length : d?.fullAuto === true || d?.fullAuto === 1) {       // [B2543]: the targets of full auto are the declaration's targets (the older list form is merged into them)
    if (Array.isArray(d.fullAuto)) out.targets = [...new Set([...out.targets, ...ids(d.fullAuto)])].slice(0, 12);
    out.fullAuto = 1;
  }
  if (Array.isArray(d?.tokens)) out.tokens = ids(d.tokens);
  if (Array.isArray(d?.exploits)) out.exploits = d.exploits.filter((e) => e && P1.isId(e.id)).slice(0, 8).map((e) => ({ id: e.id, stress: Math.max(0, Math.min(20, Math.trunc(Number(e.stress) || 0))) }));
  out.stressTotal = out.exploits.reduce((s, e) => s + e.stress, 0);
  if (Number.isFinite(d?.pulled)) out.pulled = Math.max(0, Math.trunc(d.pulled));
  if (typeof d?.attr === "string") out.attr = d.attr.slice(0, 12);
  if (typeof d?.opt === "string") out.opt = d.opt.slice(0, OPT_MAX);                          // P6: the choice an action of the kit asks for (a plan, good or bad luck, how much, the features of summoned allies [B1813-1815])
  if (Number.isFinite(d?.mod)) out.mod = Math.max(-12, Math.min(12, Math.trunc(d.mod)));
  if (typeof d?.text === "string") out.text = d.text.slice(0, 300);
  if (P1.isId(d?.item)) out.item = d.item;                                                  // P5: the ground item a "pick up" takes
  if (Array.isArray(d?.parts)) out.parts = d.parts.filter(isObj).slice(0, 6).map((p) => ({ action: String(p.action ?? "").slice(0, 32), decl: p.decl ? { targets: ids(p.decl.targets), weapon: typeof p.decl.weapon === "string" ? p.decl.weapon.slice(0, 120) : undefined } : undefined }));
  if (isObj(d?.exception) && typeof d.exception.text === "string") out.exception = { text: d.exception.text.slice(0, 300), state: "asked" };
  if (staff && Array.isArray(d?.confirmed)) out.confirmed = d.confirmed.filter((x) => typeof x === "string").map((x) => x.slice(0, 40)).slice(0, 12);      // `{ gm: id }` conditions the GM vouches for (rules/conditions.mjs)
  return out;
}
/** Where may a new action go? Empty stack: the actor's own turn (or a grant). Otherwise only as a legal interrupt of the top instance, declared before
    its dice ([B2292], spec 5.5). Returns { ok, cause, parent } or an error code. */
/** The triggers due at the start or the end of a turn come BEFORE whatever is done next (spec 4.4: turnStart runs the turn-start triggers,
    then opens the turn; [B2889], [B2926], [B2929]): while their queue card waits for the GM nothing new is declared. */
export const queueHolds = (state) => Object.values(state?.prompts ?? {}).some((p) => p.kind === "triggerQueue" && !p.answered);
function placement(X, actor, entry) {
  const t = top(X);
  if (!t) return queueHolds(X.state) ? { ok: false, code: "busy", params: { reason: "triggersFirst" } } : { ok: true, cause: "turn", parent: null };
  if (t.locked || !t.data.window || t.actor === actor) return { ok: false, code: "busy" };
  if (entry.interrupt?.on?.includes(t.data.window)) return { ok: true, cause: "interrupt", parent: t.id };
  /* D40 [R1] [B1953], [B2292]: the extra action of Quickness may be any action, quick or full, taken as an interrupt: it answers an action
     somebody else declared, before that action's dice, and is paid with that unit and nothing else. */
  const unit = t.data.window === "beforeRoll" && (entry.cost === "full" || entry.cost === "quick" || priced0(entry)) ? P1.extraUnit(X.state, actor) : null;
  return unit ? { ok: true, cause: "interrupt", parent: t.id, grant: unit } : { ok: false, code: "busy" };
}
const priced0 = (entry) => typeof FLOWS[entry.flow]?.price === "function";                 // a flow that names its own cost answers for the turn itself
/* D54 (spec 10: an NPC's numbers stay the GM's until revealed). An action for "an ally" (recover Resolve [B2818], rally [B2773],
   Healing, Inspiration ...) asks about its subject's numbers before anything is rolled: `resolveFull`, `notBroken`, `notDying`. Asked
   by a PLAYER about an NPC whose statistics the GM has not revealed, every such answer (of "preview", which costs nothing and takes 40
   targets a question, and of a refused "declare") told a number that player may not know. For a player such a subject is therefore
   refused BEFORE its numbers are read, with one reason that says nothing of them (`notAlly`; the GM may allow: the request for an
   exception, whose card the GM answers knowing the numbers). The GM's own hand and a granted declaration are not asked (ruling P8f-R1).
   ANSH (P8f-1, the user 2026-11-12: «Zezwolić, MG rozstrzyga bez liczb»): no refusal any more. The declaration goes in (the book allows it
   [B2818]) and waits on a GM card that names the rules' own answer (opDeclare); the player is told nothing of the numbers, only the GM's
   yes or no. -> { ok: false, reason: "strangerAlly", stranger: 1, params } | null */
/* FXC2 (BH5 suspicion): the gate is about the PLAYER and the subject's numbers, not about who acts: a player's own NPC (owned, its sheet is
   theirs) is no stranger to them, and a player acting with an NPC they own asks about an unrevealed NPC like their hero does */
function strangerGate(X, entry, decl, actor) {
  if (X.user.staff === true || entry?.target?.who !== "ally") return null;
  const t = (decl.targets ?? []).find((id) => id !== actor && X.facts.c(id)?.npc === true && !X.state.revealed?.[id]?.stats && !(X.facts.c(id)?.owners ?? []).includes(X.user.id));
  return t ? { ok: false, reason: "strangerAlly", stranger: 1, params: { gmMayAllow: 1 } } : null;
}
/** the legality a declaration of this user meets: the gate of D54, then the entry's and the flow's own rules */
const legalFor = (X, inst, entry) => strangerGate(X, entry, inst.decl ?? {}, inst.actor) ?? K.legality(view(X), inst, FLOWS[inst.flow]);
export async function opDeclare(X, a) {
  const actor = a.actor;
  if (X.state.mode === "off") return bad("off");
  if (!P1.isId(actor) || !X.facts.c(actor) || (X.facts.c(actor).hidden && !X.user.staff)) return bad("unknown");
  if (!owns(X, actor)) return bad("notOwner");
  const entry = C.entryFor(X.state, actor, a.decl?.action, X.facts);
  if (!entry || entry.reaction?.effect === "defence" || (entry.reactionOnly && !X.user.staff)) return bad("unknown", { action: String(a.decl?.action ?? "").slice(0, 32) });      // D34: what exists only as an answer in a reaction window (Discretion) is never declared by a player
  const decl = sanitizeDecl(a.decl, entry.id, X.user.staff === true);
  if (X.state.mode === "free" || X.state.free?.[actor]) {                                  // spec 14.5: nothing is validated, nobody is prompted; logged as declared
    const inst = makeInst(X, { action: entry.id, actor, decl, flow: "other", data: { free: 1 } });
    inst.tx = openTx(X, { inst: inst.id }); inst.status = "manual"; pushInst(X, inst);
    emit(X, inst, { type: "actionDeclared", decl: publicDecl(decl), cost: "none", stress: 0, targets: decl.targets });
    return ok({ inst: inst.id });
  }
  if (entry.id === "gmRoll" && !X.user.staff) return bad("noPermission");
  const pl = placement(X, actor, entry);
  if (!pl.ok) return bad(pl.code, pl.params);
  /* D34 [L2] [L4] [B2290], [B2292]: on an empty stack a new action is the action of the one whose turn it is. What costs no action passed
     here whatever the turn (economy-pure.canPay asks nothing for cost "none"), so a player out of turn could put an instance on the
     stack and hold the one whose turn it is. Now: "something else" from a player out of turn is the request to the GM that the op
     `other` makes of it (ruling P8-R11: a card, nobody held); another built-in that costs no action is refused as the bar already
     shows it (desk-pure.barModel). The GM's hand, a grant, free mode and what a character's own kit lets it use at any time stay. */
  if (pl.cause === "turn" && !X.user.staff && !priced0(entry) && (entry.cost === "none" || entry.cost == null) && !P1.isOnTurn(X.state, actor)) {
    if (!entry.kit) return entry.id === "other" && decl.text ? opAsk(X, { actor, text: decl.text }, "other") : bad("notYourTurn");
    /* the same for what a character's kit uses without an action when it cannot end at once (a roll somebody owes, the GM's word): out of
       turn it is a request to the GM that carries the declaration, and the GM's yes runs it. What ends at once (Quickness, Regeneration,
       Resilience ...) holds nobody and goes through. */
    if (entry.roll || ["resist", "narrative"].includes(entry.effect?.kind)) return opAsk(X, { actor, text: String(entry.name ?? entry.id).slice(0, 120), decl: a.decl, reason: "notYourTurn" }, "exception");
  }
  const gm = X.user.staff && a.gm === true;                                                // the GM acting through an override: costs waived
  const priced = typeof FLOWS[entry.flow]?.price === "function";                           // P3: a flow that names its own cost (a move: quick or full, free inside the zone)
  const payable = (cost) => { if (pl.grant && cost !== "full" && cost !== "quick") return bad("busy"); const cp = P1.canPay(X.state, actor, cost, { interrupt: pl.cause === "interrupt", gm, ranged: P1.isRanged(entry), resolve: X.facts.c(actor)?.resolve, ...(pl.grant ? { grant: pl.grant } : {}) });      /* a unit that costs stress (Quickness [R1], a defence grant [B2105]) pays nothing at Resolve 0 [B2816], [B2228] */ return cp.ok ? null : bad(cp.reason === "notYourTurn" ? "notYourTurn" : "noAction", { reason: cp.reason }); };   // [L1]-[L4], [L7], [L8]
  if (!priced) { const no = payable(entry.cost); if (no) return no; }
  const inst = makeInst(X, { action: entry.id, actor, decl, cause: pl.cause, parent: pl.parent, data: a.data && X.user.staff ? a.data : {} });
  if (gm) inst.data.waived = 1;                                                            // ANSF (CI1): the GM's own "without cost" (flows/move.mjs: a move by hand stays free)
  const l = legalFor(X, inst, entry);
  /* ANSH (P8f-1): an action for "an ally" at an NPC whose numbers are hidden goes to the GM's card at once, with what the rules would say */
  const real = l.stranger ? K.legality(view(X), inst, FLOWS[inst.flow]) : null;
  if (!l.ok && !decl.exception && !l.stranger) return bad("illegal", { reason: l.reason, ...l.params });
  const price = priced ? FLOWS[inst.flow].price(view(X), inst) : null, cost = priced ? price?.cost ?? "none" : entry.cost;
  if (priced) { const no = payable(cost); if (no) return no; }
  inst.tx = openTx(X, { inst: inst.id });
  if (pl.parent) { const P = J.clone(instOf(X, pl.parent)); P.status = "waiting"; setInst(X, P); }
  pushInst(X, inst);
  const I = J.clone(inst);
  if (cost === "full" || cost === "quick" || (cost === "free" && price?.tags)) {
    await applyEffect(X, I, { t: "pay", who: actor, cost: gm ? "none" : cost, action: entry.id, key: "own", own: 1, interrupt: pl.cause === "interrupt", grant: pl.grant, ranged: P1.isRanged(entry), tags: price?.tags ?? entry.tags, target: decl.targets, zoneFrom: price?.zoneFrom, zoneTo: price?.zoneTo, borders: price?.borders }, "declare");   // waived by the GM: the entry is recorded (the facts of the turn), no unit is spent
    I.entry = I.data.paid?.own ?? null;
  }
  if (X.user.staff && (a.granted === true || !!decl.exception)) { I.data.exception = { reason: l.ok ? null : l.reason, params: l.ok ? {} : l.params, by: "gm" }; I.decl.exception = { ...I.decl.exception, state: "granted" }; }      // U3: the GM already said yes on the card of the request: no second card; FXV (CU6): nor when the GM's own "declare anyway" carries the request
  else if (!l.ok) {                                                                         // an illegal option with a request for an exception (spec 9.12): a desk card
    I.data.exception = { reason: l.reason, params: l.params }; I.data.hold = "exception"; I.status = "waiting";
    openPrompt(X, I, { key: "exception", kind: "exception", to: "gm", about: actor, free: 1, options: [{ id: "grant", label: "ITAC.opt.grant" }, { id: "deny", label: "ITAC.opt.deny" }], data: { reason: l.reason, text: decl.exception?.text ?? "", ...(real && !real.ok ? { reasons: [String(real.reason ?? "rules").slice(0, 40)] } : {}) } }, "declare");
    I.data.holdKey = "exception";
  }
  setInst(X, I);
  emit(X, I, { type: "actionDeclared", decl: publicDecl(decl), cost, stress: decl.stressTotal, targets: decl.targets, zone: decl.zone, path: decl.path });
  return ok({ inst: inst.id });
}
/* D42 (handoff U3; spec 9.12): what refuses this declaration from its owner at this moment, as opDeclare would: the table (another
   action open, triggers first), the cost (not the turn, no unit left) and the rules of the flow, ALL of them, in the order they are
   asked. The GM's card of a free-standing request for an exception shows this list, never a word the asking client sent, and a grant
   overrules exactly this list. -> { reasons: [id], waive }   waive: a refusal of the table or of the cost is among them (ruling P9F-R1:
   there is nothing to pay with, so the granted declaration goes in with its cost waived); with only a rule of the flow overruled the
   action is paid for as always. Nothing is written. */
function refusalsOf(X, actor, d) {
  const entry = isObj(d) ? C.entryFor(X.state, actor, d.action, X.facts) : null;
  if (!entry || X.state.mode !== "tactical" || X.state.free?.[actor]) return { reasons: [], waive: false };
  const reasons = [], before = X.state;
  let waive = false;
  try {
    const pl = placement(X, actor, entry);
    if (!pl.ok) { reasons.push(pl.params?.reason ?? pl.code); waive = true; }
    const inst = makeInst(X, { action: entry.id, actor, decl: sanitizeDecl(d, entry.id, false), cause: pl.ok ? pl.cause : "turn", parent: pl.ok ? pl.parent : null });
    const flow = FLOWS[inst.flow], l = K.legality(view(X), inst, flow), priced = typeof flow?.price === "function";      // ANSH (P8f-1): the owner meets no refusal at an NPC of hidden numbers any more (the GM's card is the answer), so the GM sees the rules' own
    const cost = priced ? (l.ok ? flow.price(view(X), inst)?.cost ?? "none" : null) : entry.cost;
    if (!priced && (cost === "none" || cost == null)) { if (!P1.isOnTurn(X.state, actor) && (!pl.ok || pl.cause === "turn") && (!entry.kit || entry.roll || ["resist", "narrative"].includes(entry.effect?.kind))) { reasons.push("notYourTurn"); waive = true; } }
    else if (cost != null) {
      const cp = pl.ok && pl.grant && cost !== "full" && cost !== "quick" ? { ok: false, reason: "busy" } : P1.canPay(X.state, actor, cost, { interrupt: pl.ok && pl.cause === "interrupt", ranged: P1.isRanged(entry), resolve: X.facts.c(actor)?.resolve, ...(pl.ok && pl.grant ? { grant: pl.grant } : {}) });
      if (!cp.ok) { reasons.push(cp.reason ?? "noAction"); waive = true; }
    }
    if (!l.ok) reasons.push(l.reason ?? "illegal");
  } catch { /* a declaration that cannot even be read refuses nothing by name: the grant runs into the engine's own answer */ }
  X.state = before;                                                                         // the probe took an id from the counter: given back
  return { reasons: [...new Set(reasons.map((r) => String(r).slice(0, 40)))], waive };
}
/* S063: an instance a trigger put on the stack (a start-of-turn effect, a toxin: pushTrigger's "other" item names the character it is
   about as its actor) is the GM's to run, not the owner's own declaration: the owner may not take it back or reword it. */
const gmRun = (X, inst) => inst.cause === "trigger" && X.user.staff !== true;
export async function opAmend(X, a) {
  const inst = instOf(X, a.inst);
  if (!inst) return bad("gone");
  if (!inst.actor || !owns(X, inst.actor)) return bad("notOwner");
  if (gmRun(X, inst)) return bad("notOwner");                                               // S063: what a trigger brought is the GM's to run
  if (inst.locked && !X.user.staff) return bad("locked");                                  // spec 5.5: after the lock only the GM changes it
  const decl = sanitizeDecl({ ...a.decl, action: inst.action }, inst.action, X.user.staff === true);
  /* who helps, helps the action, whatever it is changed into before its dice [B2238]: their full action is spent and stays theirs to
     have spent. Only an action turned against its own helper cannot keep that helper. */
  decl.helpers = J.clone(inst.decl.helpers ?? []);
  if (decl.helpers.some((h) => decl.targets.includes(h.id))) return bad("illegal", { reason: "helpTarget" });
  const probe = { ...inst, decl };
  const l = legalFor(X, probe, C.entryFor(X.state, inst.actor, inst.action, X.facts));
  if (!l.ok && !X.user.staff) return bad("illegal", { reason: l.reason, ...l.params });
  /* P8d: a flow that names its own cost (a move) is priced again for what it was changed into. The price was taken once, at the
     declaration; a move the rules refused, declared with a request for an exception, has no price (the engine does not guess a route),
     so changing it into a legal move ran that move for nothing. The first payment is given back and the new price is paid; one that
     cannot be paid refuses the change (the GM's own change goes through with the cost waived). [L1]-[L4] */
  const flow = FLOWS[inst.flow], reprice = typeof flow?.price === "function", ownCost = (o) => o.i === inst.id && o.cost;
  const price = reprice && l.ok ? flow.price(view(X), probe) : null, cost = price?.cost ?? "none";
  let waived = false;
  if (reprice) {
    let s = X.state;
    for (const op of (X.state.txOpen[inst.tx]?.ops ?? []).filter(ownCost).reverse()) if (op.t === "state") s = J.applyStateOp(s, op, true);      // as if the first price had not been paid
    const cp = P1.canPay(s, inst.actor, cost, { interrupt: inst.cause === "interrupt", resolve: X.facts.c(inst.actor)?.resolve });
    if (!cp.ok && !X.user.staff) return bad(cp.reason === "notYourTurn" ? "notYourTurn" : "noAction", { reason: cp.reason });
    waived = !cp.ok;
  }
  dropPrompts(X, (p) => p.inst === inst.id && p.step === "declare" && p.kind === "exception");        // the GM's card of the held request: the hold is lifted below, an answer to it would do nothing
  await rewind(X, inst.id, FLOWS[inst.flow].STEPS[0]);
  if (reprice) {
    const tx = X.state.txOpen[inst.tx], paid = (tx?.ops ?? []).filter(ownCost);
    if (paid.length) { await undoOps(X, paid, tx.round); X.state = { ...X.state, txOpen: { ...X.state.txOpen, [inst.tx]: { ...X.state.txOpen[inst.tx], ops: X.state.txOpen[inst.tx].ops.filter((o) => !paid.includes(o)) } } }; }
  }
  const I = J.clone(instOf(X, inst.id));
  I.decl = decl; delete I.data.hold; delete I.data.holdKey; if (I.data.pk) delete I.data.pk.exception; I.locked = false; I.hist = {};
  if (reprice) {
    if (I.data.paid) delete I.data.paid.own; I.entry = null;
    if (cost === "full" || cost === "quick" || (cost === "free" && price?.tags)) {
      await applyEffect(X, I, { t: "pay", who: I.actor, cost: waived ? "none" : cost, action: I.action, key: "own", own: 1, interrupt: I.cause === "interrupt", tags: price?.tags, target: decl.targets, zoneFrom: price?.zoneFrom, zoneTo: price?.zoneTo, borders: price?.borders }, "declare");
      I.entry = I.data.paid?.own ?? null;
    }
  }
  if (!l.ok) I.data.exception = { reason: l.reason, params: l.params, by: "gm" };          // spec 14.1: the GM may amend into what the rules refuse; it runs as a granted exception
  setInst(X, I);
  emit(X, I, { type: "actionDeclared", decl: publicDecl(decl), amended: true, targets: decl.targets });
  return ok({ inst: I.id });
}
export async function opCancel(X, a) {
  const inst = instOf(X, a.inst);
  if (!inst) return bad("gone");
  if (!inst.actor || !owns(X, inst.actor)) return bad("notOwner");
  if (gmRun(X, inst)) return bad("notOwner");                                               // S063
  if (!inst.locked || X.user.staff) { await abortInst(X, inst.id, true); return ok(); }     // not locked: removed and refunded
  const asked = inst.data.pk?.cancelAsk ? X.state.prompts[inst.data.pk.cancelAsk] : null;
  if (asked && !asked.answered) return ok({ changed: false });                              // S064: one card at a time; after the GM's "deny" the player may ask again (spec 12.2)
  const I = J.clone(inst);                                                                  // locked: a desk card for the GM (spec 12.2)
  openPrompt(X, I, { key: "cancelAsk", kind: "exception", to: "gm", about: inst.actor, options: [{ id: "cancel", label: "ITAC.opt.cancel" }, { id: "forfeit", label: "ITAC.opt.forfeit" }, { id: "deny", label: "ITAC.opt.deny" }], data: { reason: "cancelLocked" } }, inst.step);
  setInst(X, I);
  return ok({ prompt: I.data.pk.cancelAsk });
}
function checkValue(X, p, value) {
  const optOk = (id) => { const o = p.options.find((x) => x.id === id); return !!o && (!o.disabled || X.user.staff); };       // the GM may pick a greyed option [U]
  /* U17-2 (the user, 2026-11-12, K6: «MG może wskazać każdego»): on the stunt card the GM may name ANY character as the extra opponent of Bang
     Heads / Trick Shot (and stunts on that one), also somebody the card does not list: a pick "<stunt>@<target>|<extra>" or "<stunt>@<extra>"
     of a stunt the card offers passes here for the GM; whether it is legal is the flow's `validate` (flows/attack.mjs). A player is held to
     the card's own options. */
  const gmPick = (id) => X.user.staff && p.kind === "stunts" && typeof id === "string" && id.length <= 120 && ((m) => !!m && p.options.some((x) => x.data?.stunt === m[1]))(/^([A-Za-z]+)@[A-Za-z0-9_-]+(?:\|[A-Za-z0-9_-]+)?$/.exec(id));
  if (p.multi) {
    if (!Array.isArray(value) || value.length > 24 || value.length < (p.min ?? 0) || value.length > (p.max ?? 24)) return null;
    return value.every((id) => typeof id === "string" && (optOk(id) || gmPick(id))) ? value.slice() : null;
  }
  if (typeof value === "string") return optOk(value) ? value : (p.free && value.length <= 300 ? { id: null, text: value } : null);
  if (!isObj(value)) return null;
  if (value.id != null && !optOk(value.id)) return null;
  const out = { id: value.id ?? null };
  if (Array.isArray(value.tokens)) out.tokens = value.tokens.filter(P1.isId).slice(0, 12);
  if (Number.isFinite(value.dice)) out.dice = Math.max(-12, Math.min(12, Math.trunc(value.dice)));
  if (Number.isFinite(value.n)) out.n = Math.max(0, Math.min(99, Math.trunc(value.n)));
  if (P1.isId(value.for)) out.for = value.for;
  if (typeof value.text === "string" && p.free) out.text = value.text.slice(0, 300);
  if (value.always === true && X.user.staff) out.always = true;
  return out.id == null && out.text == null ? null : out;
}
export async function opAnswer(X, a, forAnyone = false) {
  const p = X.state.prompts[a.prompt];
  if (!p) return bad("gone");
  if (p.answered && !(X.user.staff && p.auto && p.kind === "reaction")) return bad("locked");   // an automatic NPC answer may be changed until the engine acted on it [U]
  const mine = X.user.staff || (p.to !== "gm" && p.to?.users?.includes(X.user.id)) || (p.about && p.to !== "gm" && owns(X, p.about));
  if (!mine || (forAnyone && !X.user.staff)) return bad("notOwner");
  const value = checkValue(X, p, a.value);
  if (value == null) return bad("badInput");
  const inst = p.inst ? instOf(X, p.inst) : null;
  if (inst) {
    const vr = FLOWS[inst.flow].validate?.(view(X), inst, p, value, X.user.staff === true);
    if (vr && !vr.ok) return bad("illegal", { reason: vr.reason });
    if (p.answered && inst.data.done?.[Object.keys(inst.data.pk ?? {}).find((k) => inst.data.pk[k] === p.id)]) return bad("locked");   // already acted upon
  }
  /* D42: a grant overrules what the card showed. When the table has changed since the card was made (another rule refuses now, or none
     does any more), the card is brought up to date and the GM is told so; nothing runs on a reason the GM never read. */
  if (!inst && p.kind === "exception" && isObj(p.data?.decl) && !p.data.other && Array.isArray(p.data.reasons) && (typeof value === "string" ? value : value.id) === "grant" && X.facts.c(p.about)) {
    const now = refusalsOf(X, p.about, p.data.decl);
    if (JSON.stringify(now.reasons) !== JSON.stringify(p.data.reasons) || !!now.waive !== !!p.data.waive) {
      const { reason: _r, reasons: _rs, waive: _w, ...rest } = p.data;
      X.state = { ...X.state, prompts: { ...X.state.prompts, [p.id]: { ...p, data: { ...rest, reasons: now.reasons, ...(now.reasons.length ? { reason: now.reasons[0] } : {}), ...(now.waive ? { waive: 1 } : {}) } } } }; X.changed = true;
      return bad("stale", { reason: now.reasons[0] ?? null, prompt: p.id });
    }
  }
  X.state = { ...X.state, prompts: { ...X.state.prompts, [p.id]: { ...p, answered: { by: X.user.id, at: X.host.now(), value } } } }; X.changed = true;
  if (value?.always && p.kind === "reaction" && p.about) {                                  // spec 13.1 "always do this for this NPC"
    const pol = { ...(X.state.npc[p.about] ?? {}) };
    if (value.id === "block" || value.id === "dodge") pol[value.id] = "always"; else if (value.id === "pass") { pol.block = "never"; pol.dodge = "never"; }
    X.state = { ...X.state, npc: { ...X.state.npc, [p.about]: pol } };
  }
  if (!inst) await standalone(X, X.state.prompts[p.id]);
  else if (inst.data.hold === "exception" && inst.data.pk?.exception === p.id) {
    const I = J.clone(inst), id = typeof value === "string" ? value : value.id;
    delete I.data.hold; delete I.data.holdKey; I.decl.exception = { ...I.decl.exception, state: id === "grant" ? "granted" : "denied" };
    setInst(X, I);
    pushNews(X, { kind: "exception", actor: I.actor, action: I.action, held: 1, granted: id === "grant", ran: id === "grant" ? 1 : 0, ...(typeof value?.text === "string" && value.text ? { note: value.text.slice(0, 200) } : {}) });      // U3: the asker is told
    if (id !== "grant") await abortInst(X, I.id, true);
  } else if (inst.data.pk?.cancelAsk === p.id) { const id = typeof value === "string" ? value : value.id; if (id === "cancel") await abortInst(X, inst.id, true); else if (id === "forfeit") await abortInst(X, inst.id, false); }
  return ok({ prompt: p.id });
}
/** Prompts that belong to no instance (exception request without an action, token confirmation ...): answering closes them. */
async function standalone(X, p) {
  dropPrompts(X, (q) => q.id === p.id); emit(X, null, { type: "override", op: "card", kind: p.kind, value: p.answered.value });
  if (p.kind === "exception" && p.about && X.facts.c(p.about)) await exceptionAnswered(X, p);
}
/* U3: the GM's word on a free-standing request for an exception has a consequence both sides can see and use. Granted, and the request
   named the action it was about (the dock sends the declaration it could not make): that action is declared for the asker at once, its
   cost waived (the refusal was "no action left" or "not your turn": there is nothing to pay with, and the GM said yes) and the rules'
   own refusal overruled. Granted without a declaration that can run (free words, or the table is busy): an action "by hand" opens on the
   desk when nothing else is in progress, so the GM has the card to settle it on. Either way, and on a refusal, the asker's dock says what
   was decided (state.news) and the journal keeps a line. */
async function exceptionAnswered(X, p) {
  const v = p.answered.value, id = typeof v === "string" ? v : v?.id, granted = id === "grant", note = typeof v?.text === "string" ? v.text.slice(0, 200) : "";
  const d = p.data ?? {}, name = X.facts.c(p.about)?.name ?? "";
  let ran = 0, why = null;
  const action = isObj(d.decl) && typeof d.decl.action === "string" ? d.decl.action.slice(0, 40) : d.other ? "other" : null;
  if (granted && action && !d.other) {
    const env = await opDeclare(X, { actor: p.about, gm: !Array.isArray(d.reasons) || !!d.waive, granted: true, decl: { ...d.decl, exception: { text: String(d.text ?? "").slice(0, 300) } } });
    if (env.ok) ran = 1; else why = String(env.error?.params?.reason ?? env.error?.code ?? "internal").slice(0, 40);
  }
  if (granted && !ran && !X.state.stack.length && !queueHolds(X.state)) {
    const inst = makeInst(X, { action: "other", actor: p.about, decl: { action: "other", targets: [], helpers: [], exploits: [], stressTotal: 0, text: String(d.text ?? "").slice(0, 300) }, flow: "other" });
    inst.tx = openTx(X, { inst: inst.id }); inst.status = "manual"; pushInst(X, inst);
    emit(X, inst, { type: "actionDeclared", decl: { action: "other" }, cost: "none", stress: 0, targets: [] });
    ran = 2;
  }
  pushNews(X, { kind: "exception", actor: p.about, ...(action ? { action } : {}), granted, ran, ...(why ? { why } : {}), ...(note ? { note } : {}) });
  const mark = granted ? "{ITAC.journal.exceptionGranted}" : "{ITAC.journal.exceptionDenied}", text = String(d.text ?? "").slice(0, 120);
  closeTx(X, openTx(X, {}), { pub: X.facts.c(p.about)?.hidden ? "" : `${cMark(p.about)}: ${mark}`, who: whoOf(X, [p.about]), own: p.about, gm: `${name}: ${mark}${text ? ` ("${text}")` : ""}${note ? ` / ${note}` : ""}`, keep: 1 });
}
/* The dice an action would roll if it were declared like this, from the SAME builder the roll uses (each flow's `preview`): what the
   dock's panel shows before "Declare". Nothing is written, nothing is spent, no instance is kept. -> env.preview = { attr, dice, base, mods } | null */
export function opPreview(X, a) {
  const actor = a.actor;
  if (!P1.isId(actor) || !X.facts.c(actor) || (X.facts.c(actor).hidden && !X.user.staff)) return bad("unknown");
  if (!owns(X, actor)) return bad("notOwner");
  const entry = C.entryFor(X.state, actor, a.decl?.action, X.facts);
  if (!entry) return bad("unknown");
  const before = X.state;
  let out = null;
  try {
    const decl = sanitizeDecl(a.decl, entry.id, X.user.staff === true);
    /* D41 (spec 10; [B2075], [B1903]; ruling P8-R17): somebody the asking player's character has as `unseen` is not there for that player.
       The preview answered about it all the same (the minimum-range penalty told whether it stood in the hero's own zone, the modifiers
       named its conditions), and the op costs nothing and may be asked at will. Such a target is swapped for an id nobody has, so the
       answer is the one a target that does not exist gets, as the director's veil does for one Foundry hides. */
    if (!X.user.staff) {
      let nobody = "nobody"; for (let i = 0; X.facts.c(nobody); i++) nobody = `nobody${i}`;
      const ghost = (t) => (X.state.knowledge?.[actor]?.[t] === "unseen" ? nobody : t);
      decl.targets = decl.targets.map(ghost); if (decl.carry) decl.carry = decl.carry.map(ghost);
    }
    const run = (d) => { const inst = makeInst(X, { action: entry.id, actor, decl: d }); return FLOWS[inst.flow]?.preview?.(view(X), inst) ?? null; };
    const line = (m) => ({ source: String(m.source ?? "").slice(0, 40), dice: Math.trunc(m.dice) });
    /* D49 (spec 6.2): a bonus die that needs the GM's word at the roll (flows/kit.mjs tokenGate) is not a die of the pool yet: the GM may
       refuse it. The preview counted it as certain; now the number is the pool without such dice, and they are listed apart as `pending`. */
    const wait = new Set((X.state.tokens ?? []).filter((t) => t?.needsGm && (decl.tokens ?? []).includes(t.id)).map((t) => t.id));
    const full = wait.size ? run(decl) : null, p = run(wait.size ? { ...decl, tokens: decl.tokens.filter((id) => !wait.has(id)) } : decl);
    if (p?.pool && Number.isFinite(p.pool.dice)) {
      out = { attr: p.attr ?? null, dice: p.pool.dice, base: p.pool.base ?? 0, mods: (p.pool.mods ?? []).filter((m) => m.dice).slice(0, 24).map(line) };
      const pending = (full?.pool?.mods ?? []).filter((m) => m.dice && String(m.source ?? "").startsWith("token:") && wait.has(String(m.source).slice(6))).slice(0, 12).map(line);
      if (pending.length) out.pending = pending;
      /* D60: the dice the one target would defend with, from the builder of the roll, for whoever may know that target's numbers */
      const t0 = decl.targets.length === 1 ? decl.targets[0] : null;
      if (t0 && X.facts.c(t0) && numbersOpen(X, t0)) { const inst = makeInst(X, { action: entry.id, actor, decl }), df = FLOWS[inst.flow]?.defPreview?.(view(X), inst, t0); if (df && Object.keys(df).length) out.def = df; }
    }
  } catch { out = null; }
  /* W1 (U33, U34): WHOM THIS DECLARATION COULD BE AIMED AT. `of` = the candidates the asker's map would mark. For each one the
     answer of the SAME legality the declaration will meet (so the map never promises what "declare" then refuses), the dice of the
     same builder as the roll, and what a plain hit would do (the damage step's own numbers). Per asker: nobody concealed from the
     asker is answered about (hidden in Foundry, or unseen by every character of theirs: view-pure.concealedFor), and of an NPC the
     numbers after its Armor and its Health go out only once the GM revealed them (spec 10). */
  let per = null, acts = null;
  const staff = X.user.staff === true, mine = staff ? [] : Object.keys(X.state.ledger ?? {}).filter((id) => owns(X, id));
  const concealed = (t) => !staff && (X.facts.c(t)?.hidden === true || (mine.length > 0 && mine.every((o) => X.state.knowledge?.[o]?.[t] === "unseen")));
  const probe = (en, decl, t) => {
    try {
      const tf = X.facts.c(t);
      if (!tf || t === actor || concealed(t)) return null;
      /* D52 [B2543]: full auto is ONE roll at everybody named, a die less per target beyond the first, all of them in one zone. The
         answer about `t` is therefore the answer for the declaration with `t` beside the targets already chosen (the declaration's
         own `targets`): the dice over each token are the dice of the roll that will be made, and a candidate in another zone than
         the chosen ones is refused here (`notSameZone`), not after "Declare". Any other declaration has one target: `t` alone. */
      const d0 = sanitizeDecl(isObj(decl) ? decl : {}, en.id, staff), base = d0.fullAuto ? d0.targets.filter((x) => x !== t && x !== actor && X.facts.c(x) && !concealed(x) && X.state.knowledge?.[actor]?.[x] !== "unseen") : [];
      const inst = makeInst(X, { action: en.id, actor, decl: { ...d0, targets: [...base, t].slice(0, 12) } });
      const l = legalFor(X, inst, en);
      const row = l.stranger ? { ok: true, gmJudges: 1 } : l.ok ? { ok: true } :{ ok: false, reason: String(l.reason ?? "rules").slice(0, 40), params: Object.fromEntries(Object.entries(l.params ?? {}).filter(([k, x]) => k.length <= 24 && (Number.isFinite(x) || (typeof x === "string" && x.length <= 40))).slice(0, 6)) };
      const p = FLOWS[inst.flow]?.preview?.(view(X), inst) ?? null;
      if (p?.pool && Number.isFinite(p.pool.dice)) row.dice = p.pool.dice;
      const h = l.ok ? FLOWS[inst.flow]?.hitPreview?.(view(X), inst, t) ?? null : null;
      if (h) {
        const npc = tf.npc === true, rv = X.state.revealed?.[t] ?? {};
        row.hit = { base: h.base, toStress: h.toStress, ...(staff || !npc || rv.stats ? { taken: h.taken, most: h.most, ...(h.copies ? { copies: h.copies } : {}) } : {}), ...(staff || !npc || rv.health ? { now: h.now, max: h.max } : {}) };
      }
      if (l.ok && numbersOpen(X, t)) { const df = FLOWS[inst.flow]?.defPreview?.(view(X), inst, t); if (df && Object.keys(df).length) row.def = df; }      // D60
      return row;
    } catch { return null; }                                                                // no answer about that one rather than a wrong one
  };
  if (Array.isArray(a.of)) {
    per = {};
    for (const t of a.of.filter(P1.isId).slice(0, REACH_MAX)) { if (per[t]) continue; const row = probe(entry, a.decl, t); if (row) per[t] = row; }
  }
  /* ... and WHAT COULD BE DONE TO ONE OF THEM (U35: the menu at a token): the same answer for several actions against `at` */
  if (Array.isArray(a.acts) && P1.isId(a.at)) {
    acts = {};
    for (const d of a.acts.filter(isObj).slice(0, ACTS_MAX)) {
      const en = C.entryFor(X.state, actor, d.action, X.facts);
      if (!en || en.reaction?.effect === "defence" || acts[en.id]) continue;
      const row = probe(en, d, a.at);
      if (row) acts[en.id] = row;
    }
  }
  X.state = before;                                                                         // the probe took an id from the counter: given back
  return { ok: true, changed: false, preview: per || acts ? { ...(out ?? {}), ...(per ? { per } : {}), ...(acts ? { acts } : {}) } : out };
}
export const REACH_MAX = 40, ACTS_MAX = 12;
/** may this user know the dice `t` rolls? the GM; the owner of `t`; anybody once the GM revealed its statistics (spec 10; as the surfaces' `attrs`) */
function numbersOpen(X, t) { return X.user.staff === true || owns(X, t) || !!X.state.revealed?.[t]?.stats; }
/** The same, at once and without a host that can do anything: for the executor's own client and the checks. -> { attr, dice, base, mods } | null */
export function previewFor(state, facts, user, req) {
  try { const env = opPreview(makeX(state, null, { facts: () => facts, now: () => 0 }, user), req ?? {}); return env.ok ? env.preview ?? null : null; } catch { return null; }
}

export async function opHelp(X, a) {
  const inst = instOf(X, a.inst);
  if (!inst || !inst.actor) return bad("gone");
  /* P8d (spec 10; ruling P8-R17): the action of somebody the helper's player cannot know about (hidden by the GM, or unseen by the helper)
     is not there to be helped. Before, the request was carried out: the hero's full action went into the hidden NPC's action. */
  if (!X.user.staff && !owns(X, inst.actor) && (X.facts.c(inst.actor)?.hidden === true || X.state.knowledge?.[a.helper]?.[inst.actor] === "unseen")) return bad("gone");
  if (!P1.isId(a.helper) || !owns(X, a.helper)) return bad("notOwner");
  if (inst.locked) return bad("locked");
  if (a.helper === inst.actor || (inst.decl.helpers ?? []).some((h) => h.id === a.helper)) return bad("badInput");
  if ((inst.decl.targets ?? []).includes(a.helper)) return bad("illegal", { reason: "helpTarget" });                   // [B2238]: an ally helps; nobody helps the action aimed at them
  const out = M.outOfAction(X.state, a.helper, X.facts.c(a.helper));                                                    // [B2707]: out of action
  if (out) return bad("illegal", { reason: out });
  const has = P1.canPay(X.state, a.helper, "full", { cause: "help", resolve: X.facts.c(a.helper)?.resolve });                    // [L9], [L2], [B2273]: the helper's full action is spent on the helped character's turn
  const I = J.clone(inst);
  if ((I.decl.helpers ?? []).filter((h) => h.consent === "yes").length >= 3) return bad("illegal", { reason: "tooMany" });       // [B2238]
  const paid = has.ok ? P1.pay(X.state, a.helper, "full", { cause: "help" }, { action: "help", inst: I.id, onTurnOf: I.actor ?? undefined, target: [I.actor], tags: ["help"] }) : null;
  if (paid?.ok) {
    write(X, I.tx, ["ledger", a.helper], paid.ledger, I, "declare");
    I.decl.helpers = [...(I.decl.helpers ?? []), { id: a.helper, consent: "yes" }];
  } else {                                                                                  // [R11]: refused by the interface, the GM may accept anyway
    I.decl.helpers = [...(I.decl.helpers ?? []), { id: a.helper, consent: "pending" }];
    openPrompt(X, I, { key: `help:${a.helper}`, kind: "helpOverride", to: "gm", about: a.helper, options: [{ id: "accept", label: "ITAC.opt.accept" }, { id: "refuse", label: "ITAC.opt.refuse" }], data: { reason: "noFullAction", for: I.actor } }, "declare");
  }
  noteHelp(X, I);
  setInst(X, I);
  return ok({ inst: I.id });
}
/* FXV (P8e-7): the dice the accepted helpers add, kept on the instance for the panel of the declared action (a helper who joined after
   the declaration was in the roll but not on the panel); the roll itself counts them as before (flows: K.helpDiceOf) */
function noteHelp(X, I) { const n = K.helpDiceOf(view(X), I.decl); if (n > 0) I.data.help = n; else delete I.data.help; }
export function applyHelpAnswers(X) {
  for (const inst of X.state.stack) for (const h of inst.decl?.helpers ?? []) {
    if (h.consent !== "pending") continue;
    const p = X.state.prompts[inst.data.pk?.[`help:${h.id}`]];
    if (!p?.answered) continue;
    const I = J.clone(inst), yes = (typeof p.answered.value === "string" ? p.answered.value : p.answered.value?.id) === "accept";
    I.decl.helpers = yes ? I.decl.helpers.map((x) => (x.id === h.id ? { ...x, consent: "yes" } : x)) : I.decl.helpers.filter((x) => x.id !== h.id);
    noteHelp(X, I);
    setInst(X, I);
  }
}
export async function opAsk(X, a, kind) {
  if (!P1.isId(a.actor) || !X.facts.c(a.actor)) return bad("unknown");
  if (!owns(X, a.actor)) return bad("notOwner");
  const text = String(a.text ?? "").slice(0, 300);
  if (!text) return bad("badInput");
  /* "something else" (spec 9.12) is a GM-driven instance and, like every instance, it is somebody's action: on the stack it holds the
     table. From a player whose turn it is not it is a request to the GM instead (the card below), which holds nobody. */
  const asAction = kind === "other" && (X.user.staff || X.state.mode !== "tactical" || X.state.free?.[a.actor] || P1.isOnTurn(X.state, a.actor));
  if (asAction) {
    if (X.state.stack.length) return bad("busy");
    if (queueHolds(X.state)) return bad("busy", { reason: "triggersFirst" });
    const inst = makeInst(X, { action: "other", actor: a.actor, decl: { action: "other", targets: [], helpers: [], exploits: [], stressTotal: 0, text }, flow: "other" });
    inst.tx = openTx(X, { inst: inst.id }); inst.status = "manual"; pushInst(X, inst);
    emit(X, inst, { type: "actionDeclared", decl: { action: "other" }, cost: "none", stress: 0, targets: [] });
    return ok({ inst: inst.id });
  }
  if (Object.values(X.state.prompts).filter((p) => p.kind === "exception" && !p.inst && p.about === a.actor).length >= 3) return bad("rate");
  /* U3: the request may name the declaration it was about (the dock sends it): the GM's card shows it, and a grant runs that declaration.
     D42: the rule that said no is the engine's own answer about that declaration at this moment (refusalsOf), every refusal of it, not the
     word the asking client sent: a crafted request put "no action left" on the card of a punch at somebody out of reach, and the grant
     overruled the reach. The client's word stays only on a request that names no declaration (a grant of that runs nothing). */
  const entry = isObj(a.decl) && kind !== "other" ? C.entryFor(X.state, a.actor, a.decl.action, X.facts) : null;
  const decl = entry && entry.reaction?.effect !== "defence" && entry.id !== "gmRoll" ? (({ helpers, exploits, stressTotal, exception, ...rest }) => rest)(sanitizeDecl(a.decl, entry.id, false)) : undefined;
  const no = decl ? refusalsOf(X, a.actor, decl) : null;
  const reason = no ? no.reasons[0] : typeof a.reason === "string" && /^[A-Za-z]{1,40}$/.test(a.reason) ? a.reason : undefined;
  openPrompt(X, null, { key: "x", kind: "exception", to: "gm", about: a.actor, free: 1, options: [{ id: "grant", label: "ITAC.opt.grant" }, { id: "deny", label: "ITAC.opt.deny" }], data: { text, inst: P1.isId(a.inst) ? a.inst : undefined, ...(kind === "other" ? { other: 1 } : {}), ...(reason ? { reason } : {}), ...(no ? { reasons: no.reasons, ...(no.waive ? { waive: 1 } : {}) } : {}), ...(decl ? { decl } : {}) } }, null);
  return ok(kind === "other" ? { asked: 1 } : undefined);
}
