/* Tactical combat, package P2: the ACTION ENGINE (spec sections 5, 12.2, 14, 15). NO Foundry globals: everything that touches the world goes
   through `host`, so the whole engine runs in node with a scripted host (check-engine.mjs) and in Foundry with the executor's host (engine.mjs).
   The engine is never called directly by the executor: director-pure.mjs is the one entry (it also runs the turn and round operations).

   handle({ state, log }, input, host) -> { state, log, env, events, changed }
     input  { t:"req", user:{ id, staff }, rid, req:{ op, ... } }     a request (already normalised by relay-pure.mjs); players and the GM use the same door
            { t:"sys", effects:[...] }                               what the round driver hands over (director-pure.mjs): stress, recovery, due triggers, aborts
            { t:"roll", inst, key, rid, author, sixes, ones, pushed, pushable, messageId?, secret? }   a verified dice result read from chat (spec 11)
            { t:"tick" }                                             drive the stack again (reconnect, a document changed)
     host   { facts() -> Facts, perform(effect) -> Promise<{ op?, result? }>, now() -> ms, setting(key) }
     Facts  { c(cid) -> combatant facts|null, weapon(cid, ref), range(a, b) -> { total }|null|undefined, zone(cid), inZone(cid) -> [cid], user(uid) -> { id, staff, active },
              canTalk?(a, b), actorValue?(uuid, path) }    (built by engine.mjs from the system adapter and the zones adapter; scripted in the checks)
   The executor re-validates every request from scratch against `facts` (spec 1.1.1). Errors are returned as { key, code, params }, never thrown.

   EFFECTS a flow may return (performed in order; each one that changes something is journaled with its inverse in the instance's transaction):
     { t:"state", path, to }            reversible state write          { t:"pay", who, cost, action, key, interrupt?, defense?, target? }  ledger entry (P1)
     { t:"unpay", who, key }            A20: the entry an earlier "pay" of this instance wrote under `key` is voided (the unit is free again)
     { t:"stress", who, n }             Resolve loss [B2816]            { t:"actor", who, path:"health"|"resolve", to }
     { t:"status+", who, status } / { t:"status-", who, id }            { t:"crit", who, n, id }      embeds the injury item (system adapter)
     { t:"dice", key, n }               dice rolled by the executor (hazards, injury D6); the faces come back in inst.data.res[key]
     { t:"roll", key, who, attr, pool, dice, maxPush, secret, label }   asks the owning user to roll; the result arrives later as input "roll"
     { t:"karma", note }                { t:"zones", op }  one write of the zones API (`apply`); its inverse op is journaled       { t:"message", ... }
   The history facts of spec 4.2 are not an effect: they are derived from the ledger entries (ledger-pure.mjs factsOf). */
import { damage } from "../rules/index.mjs";
import * as J from "./journal-pure.mjs";
import * as P1 from "./economy-pure.mjs";
import * as S from "./state-pure.mjs";
import * as Lg from "./ledger-pure.mjs";
import { ledgerEditOf, helpers as OpsH } from "./ops-pure.mjs";
const LEAVE_KEYS = ["init", "ledger", "free", "statuses", "npc", "revealed", "knowledge", "prompts", "triggers", "tokens", "effects", "moved", "vehicles", "summons"];      // what ops-pure removeOne may change (FXC2, D197)
import * as M from "./mods-pure.mjs";
import * as C from "./catalog-pure.mjs";
import * as ZP from "./zones-pure.mjs";
import * as K from "./flows/kit.mjs";
import * as Attack from "./flows/attack.mjs";
import { roll as Roll, other as Other, hazard as Hazard, composite as Composite } from "./flows/simple.mjs";
import * as Move from "./flows/move.mjs";
import { act as Act } from "./flows/acts.mjs";
import * as Hz from "./flows/hazards.mjs";
import * as Challenge from "./flows/challenge.mjs";
import * as Vehicle from "./flows/vehicle.mjs";
import * as Chase from "./flows/chase.mjs";
import { applyHelpAnswers } from "./engine-requests-pure.mjs";      // cleanup C7 (IPU-26): the players' requests
import { manual } from "./engine-gm-pure.mjs";      // cleanup C7 (IPU-26): the GM's overrides
import { system, request, takeRoll } from "./engine-round-pure.mjs";      // cleanup C7 (IPU-26): what the round driver hands over, the request door
export { OPT_MAX, queueHolds, REACH_MAX, ACTS_MAX, previewFor } from "./engine-requests-pure.mjs";      // cleanup C7 (IPU-26): the old import path keeps these names
export { chaseRoundProbe } from "./engine-gm-pure.mjs";      // cleanup C7 (IPU-26): the old import path keeps these names
export { PLAYER_OPS, GM_INST_OPS, GM_EDIT_OPS, GM_OPS } from "./engine-round-pure.mjs";      // cleanup C7 (IPU-26): the old import path keeps these names

export const FLOWS = Object.freeze({ attack: Attack, roll: Roll, other: Other, plain: Other, hazard: Hazard, composite: Composite,
  move: Move.move, fastball: Move.fastball, barrier: Move.barrier, forced: Move.forced, fall: Move.fall, release: Attack.release,       // P3: movement (flows/move.mjs)
  act: Act, blast: Hz.blast, fireSpread: Hz.fireSpread, vacuum: Hz.vacuum, disease: Hz.disease,       // P5: the other actions (flows/acts.mjs) and the hazards (flows/hazards.mjs)
  challenge: Challenge.objective, challengeEffect: Challenge.effect, seat: Vehicle.seat, drive: Vehicle.drive, chase: Chase.round });   // P7: challenges, vehicles, chases
export const ERROR_CODES = Object.freeze(["noGM", "untrusted", "stale", "rate", "badInput", "off", "notOwner", "notYourTurn", "noAction", "locked", "illegal", "unknown", "gone", "busy", "playersOff", "internal", "relay", "tooBig", "noPermission", "drift"]);
export const REVALIDATE_OPTIONS = Object.freeze(["continue", "amend", "forfeit", "cancel"]);      // [OQ-3]: the GM decides, no default
export const bad = (code, params = {}) => ({ ok: false, changed: false, error: { key: `ITAC.err.${code}`, code, params } });
export const ok = (extra = {}) => ({ ok: true, changed: true, ...extra });
export const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);

/* ------------------------------------------------------------------ context */
export function makeX(state, log, host, user) {
  /* D90: `did` counts what was asked of the host (documents, the map, dice), `undid` the inverses among it, `ops` keeps the journal ops the
     host handed back in this call (a request that fails before it is through takes them back), `failed` what the host could not do. */
  const X = { state, log: log ?? J.emptyLog(), host, user: user ?? { id: "engine", staff: true }, facts: null, events: [], changed: false, did: 0, undid: 0, ops: [], failed: [], parked: null };
  X.facts = liveFacts(X);
  return X;
}
/* P7 [B3412]: in a chase there is no map, the range between the sides is the chase distance (flows/chase.mjs reads the state of now) */
export const liveFacts = (X) => Chase.facts(X.host.facts(), () => X.state);
export const nextId = (X, p) => { X.state = { ...X.state, seq: (X.state.seq ?? 0) + 1 }; return S.idOf(X.state, p, X.state.seq); };      // H3-1: the fight's tag on every id
export const view = (X) => ({ state: X.state, facts: X.facts, entry: (inst) => C.entryFor(X.state, inst.actor, inst.action, X.facts) });
export const top = (X) => X.state.stack[X.state.stack.length - 1] ?? null;
/* WORDPOOL (ADVX 16): what the roller's own roll is (the attack family, the kit row's power key, its name), carried to the roll's options so the
   dice splash letters a word that fits the action (a Blast a blast, a Strike a blow); a defender's or a gate's roll carries nothing */
export const rollWhat = (X, I, who) => { try { const en = who && who === I.actor ? view(X).entry(I) : null; return en ? { what: { a: en.attack ?? null, p: en.kit?.key ?? null, n: en.name ? String(en.name).slice(0, 60) : null } } : {}; } catch { return {}; } };
export const instOf = (X, id) => X.state.stack.find((i) => i.id === id) ?? null;
export const setInst = (X, inst) => { X.state = { ...X.state, stack: X.state.stack.map((i) => (i.id === inst.id ? inst : i)) }; X.changed = true; };
export const owns = (X, cid) => X.user.staff === true || !!X.facts.c(cid)?.owners?.includes(X.user.id);
export function emit(X, inst, ev) {
  X.state = { ...X.state, evSeq: (X.state.evSeq ?? 0) + 1 };
  X.events.push({ ...ev, seq: X.state.evSeq, round: X.state.round, inst: inst?.id, action: inst?.action, actor: inst?.actor ?? undefined, by: X.user.id, at: X.host.now(), ...(inst?.tx ? { itx: inst.tx } : {}) });      // STAT: `itx` = the transaction of the instance; its undo takes the statistics back (scripts/stats/)
}

/* ------------------------------------------------------------------ journal plumbing */
function record(X, txId, op, inst, step, tag) {
  const tx = X.state.txOpen[txId];
  if (!tx || !op) return;
  const o = { ...op };
  if (inst) o.i = inst.id;
  if (step) o.step = step;
  if (tag) o[tag] = 1;
  X.state = { ...X.state, txOpen: { ...X.state.txOpen, [txId]: { ...tx, ops: [...tx.ops, o] } } };
}
/* FXC2 (D197), FXG2: the leave of `ids` from the fight as the roster makes it (ops-pure removeOne, D46, and what FXG2 added there: the
   pairs, effects, tokens and bonus actions keyed to them), written through `wr(path, to)` into the caller's transaction so that its undo
   puts it back with the documents. Its status and effect-end events go out. */
export function leaveWrites(X, ids, wr) {
  const W = { s: S.clone(X.state), ctx: { parts: [] }, events: [], effects: [] };
  W.s.free ??= {};
  for (const id of ids) OpsH.removeOne(W, id);
  if (X.state.free === undefined) delete W.s.free;
  for (const k of LEAVE_KEYS) if (JSON.stringify(W.s[k] ?? null) !== JSON.stringify(X.state[k] ?? null)) wr([k], W.s[k] ?? null);
  for (const e of W.events) if (e.type === "status" || e.type === "effectEnd") emit(X, null, e);
}
export function write(X, txId, path, to, inst = null, step = null, tag = null) {
  const r = J.fineStateOp(X.state, path, to);
  if (!r.op) return false;
  X.state = r.state; X.changed = true;
  record(X, txId, r.op, inst, step, tag);
  return true;
}
export async function perform(X, txId, effect, inst = null, step = null, tag = null) {
  X.did++;
  const r = (await X.host.perform(effect)) ?? {};
  if (r.op) { record(X, txId, r.op, inst, step, tag); X.changed = true; X.ops.push(r.op); }
  X.facts = liveFacts(X);
  return r.ok === false ? { ok: false, reason: r.reason } : r.result;                    // a refused command (the map said no) is the caller's to answer
}
export function openTx(X, { inst = null, label = null }) {
  const id = nextId(X, "x");
  X.state = { ...X.state, txOpen: { ...X.state.txOpen, [id]: J.newTx({ id, inst, label, by: X.user.id, at: X.host.now(), round: X.state.round }) } };
  return id;
}
export function closeTx(X, txId, label) {
  const tx = X.state.txOpen[txId];
  if (!tx) return;
  const { [txId]: _gone, ...rest } = X.state.txOpen;
  X.state = { ...X.state, txOpen: rest };
  if (tx.ops.length || label?.keep) X.log = J.pushLog(X.log, J.closeTx(tx, label ? { pub: label.pub ?? "", gm: label.gm ?? "", ...(label.pub && isObj(label.who) ? { who: label.who } : {}), ...(label.pub && label.own ? { own: label.own } : {}) } : tx.label));
  X.changed = true;
}
/* [L5] [B2293]: every ledger is new at the start of a round and nothing is carried over. An undo that reaches back over a round boundary
   therefore leaves the ledger writes of the old round alone (they no longer exist); everything else is restored. [D]
   The one thing a ledger does carry over is a lost turn that has not come yet, with its interrupt ban [L7] [B2436]: undoing the Stun that
   took the turn gives it back in whatever round the undo happens. */
const CARRIED = ["lostTurn", "noInterrupts"];                                                // what a new ledger takes over from the old one (ledger-pure.newLedger [L7]): these writes are still alive
export const dead = ([p]) => p[0] === "ledger" && !(p.length === 3 && CARRIED.includes(p[2]));
/* D38 (spec 3.3, 15): somebody who has left the fight has no ledger, no statuses, no entry of any per-combatant table (ops-pure.removeOne
   takes them away); an undo gives back what still exists, so the writes into those tables for one who is gone are left out, as the
   writes into the ledgers of a finished round are. (One whom the same undo brings back, a summoned group, is there again by then.) */
const PER_COMBATANT = ["ledger", "statuses", "free", "npc", "revealed", "knowledge"];
const goneOf = (X) => { let f = null; return ([p]) => PER_COMBATANT.includes(p[0]) && p.length >= 2 && !(p[0] === "npc" && p[1] === M.ALL_NPCS) && !(f ??= X.host.facts()).c(p[1]); };
export const liveOp = (X, op, round) => {
  if (op.t !== "state") return op;
  const old = round != null && round !== X.state.round, gone = goneOf(X), out = (w) => (old && dead(w)) || gone(w);
  return op.patch.some(out) || op.inverse.some(out) ? { ...op, patch: op.patch.filter((w) => !out(w)), inverse: op.inverse.filter((w) => !out(w)) } : op;
};
/** Undo a list of ops (newest first). State ops are applied here, document ops go to the host as their inverse request. */
export async function undoOps(X, ops, round = null) {
  for (const op0 of [...ops].reverse()) {
    const op = liveOp(X, op0, round);
    if (op.t === "state") X.state = J.applyStateOp(X.state, op, true);
    else { const eff = J.inverseEffect(op); if (eff) await inverse(X, op, eff); }
  }
  X.facts = liveFacts(X); X.changed = true;
}
/* D90 / D99 (spec 15): one inverse asked of the host. One that the host refuses ({ ok:false }: the map said no, the document is gone)
   or that throws (a rejected update) does not stop the others: the writes before it cannot be taken back as one, so the rest is
   still undone and what stayed as it was is NAMED in the answer (`failed`), for the GM to put right by hand. -> true when it was done */
export async function inverse(X, op, eff, tx = null) {
  X.did++; X.undid++;
  let reason = null;
  try { const r = await X.host.perform({ ...eff, undo: 1 }); if (r && r.ok === false) reason = String(r.reason ?? "error").slice(0, 40); }
  catch (e) { reason = "error"; warn(X, "inverse", e, { t: op.t }); }
  if (reason) X.failed.push({ ...(tx ? { tx } : {}), t: String(op.t).slice(0, 24), reason });
  return !reason;
}
export const warn = (X, what, e, more = {}) => { try { X.host.warn?.(what, e, more); } catch { /* a courtesy */ } };

/* who rolls: the players who own the character and are at the table; NPC rolls and rolls of absent players are made at the GM desk.
   FXP (D160): ONE of them, the acting seat. The roll's chat card is that client's (its author), and only the author may push or accept it
   (Foundry refuses another user's update / delete of the card), so a request to several owners let the first owner online throw it and
   locked out the player who was playing the hero. The acting seat: on the character's own action the owner who declared it (I.by), else
   the owner whose assigned character it is (`player`, Foundry's user.character), else the owner who declared, else the first online. */
export function rollUsers(X, who, I = null) {
  const players = (who?.owners ?? []).filter((u) => !X.facts.user(u)?.staff && X.facts.user(u)?.active !== false);
  if (!who || who.npc || !players.length) return ["gm"];
  const own = I && I.actor === who.id ? [I.by, who.player] : [who.player, I?.by];
  return [own.find((u) => players.includes(u)) ?? players[0]];
}
/* U7: who may see the dice. A secret roll and the roll of a combatant Foundry hides from the players go to the GM alone ("gm"), whatever
   the roller's own chat mode is; every other roll of a fight is public (undefined). The roller's client applies it (system-adapter). */
const rollMode = (e, who) => (e.secret || who?.hidden === true ? "gm" : undefined);
/* FXE3: the engine's own dice (an injury, a fall, a hazard's pool) are told to the GM alone when the action is secret or its doer, its
   subject (the `crit:<id>` of an injury) or one of its targets is hidden by Foundry: the public card gave a hidden one away */
function diceHidden(X, I, e) {
  const hid = (id) => { try { return P1.isId(id) && X.facts.c(id)?.hidden === true; } catch { return false; } };
  const about = String(e.key ?? "").split(":")[1];
  return !!(e.secret || I?.decl?.secret || hid(I?.actor) || hid(e.who) || hid(about) || (I?.decl?.targets ?? []).some(hid));
}

/* ------------------------------------------------------------------ effects of a flow step */
export async function applyEffect(X, I, e, step) {
  const tx = I.tx, c = e.who ? X.facts.c(e.who) : null;
  switch (e.t) {
    case "state": write(X, tx, e.path, e.to, I, step); return false;
    case "pay": {
      const r = P1.pay(X.state, e.who, e.cost, { interrupt: !!e.interrupt, defense: !!e.defense, ranged: !!e.ranged, cause: e.cause, force: !!e.force, resolve: c?.resolve, ...(e.grant ? { grant: e.grant } : {}) }, { action: e.action, inst: I.id, tags: e.tags ?? (e.defense ? ["defence"] : []), target: e.target, onTurnOf: e.onTurnOf,
        ...(e.zoneFrom ? { zoneFrom: e.zoneFrom } : {}), ...(e.zoneTo ? { zoneTo: e.zoneTo } : {}), ...(Number.isFinite(e.borders) ? { borders: e.borders } : {}) });
      if (!r.ok) { (I.data.unpaid ??= {})[e.key] = r.reason; return false; }             // was legal when offered; shown to the GM instead of guessing
      write(X, tx, ["ledger", e.who], r.ledger, I, step, e.own ? "cost" : null);
      (I.data.paid ??= {})[e.key] = r.entryId;
      if (e.cost === "full" || e.cost === "quick") emit(X, I, { type: "ledger", combatant: e.who, unit: e.cost, on: true, entry: r.entryId });      // as the manual mark of the round driver: the action log listens
      if (r.stress > 0) await applyEffect(X, I, { t: "stress", who: e.who, n: r.stress, cost: e.own ? 1 : 0 }, step);     // the price of the unit that paid (spec 4.3; Quickness [R1], a defence grant [B2105])
      return false;
    }
    /* A20 (the user, 2026-11-12: «obrona wraca»): a block or a dodge that never reached its roll because the attack went to somebody else
       goes back to its owner. The entry the "pay" of this instance wrote under the key is voided, undone with the step like any write. */
    case "unpay": {
      const id = I.data.paid?.[e.key];
      if (!id) return false;
      const L = P1.ledgerOf(X.state, e.who), back = P1.voidEntry(L, id);
      if (back === L) return false;
      write(X, tx, ["ledger", e.who], back, I, step);
      delete I.data.paid[e.key];
      (I.data.refunded ??= {})[e.key] = id;
      emit(X, I, { type: "ledger", combatant: e.who, unit: e.cost ?? "quick", on: false, entry: id });
      return false;
    }
    case "stress": {
      if (!c) return false;
      const s = damage.applyStress({ resolve: c.resolve, stress: e.n });                 // [B2816]: never below 0, further stress has no effect
      if (s.lost) await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: "resolve", to: s.resolve, tx }, I, step, e.cost ? "cost" : null);
      return false;
    }
    case "actor": if (c) await perform(X, tx, { t: "actor", uuid: c.actorUuid, path: e.path, to: e.to, tx }, I, step); return false;
    case "status+": {
      const w = M.statusAdd(X.state, e.who, e.status); write(X, tx, w.path, w.to, I, step);
      if (e.status?.id === "dead" && c && !c.defeated) await perform(X, tx, { t: "defeated", combatant: e.who, on: true, tx }, I, step);      // FXP (D163): the dead are marked defeated in the tracker (undone with the step)
      return false;
    }
    case "status-": { const w = M.statusRemove(X.state, e.who, e.id); write(X, tx, w.path, w.to, I, step); return false; }
    case "fx": if (c) await perform(X, tx, { t: "fx", uuid: c.actorUuid, item: e.item, fx: e.fx, on: e.on === true, tx }, I, step); return false;      // P6: an item's active effect (a form, a size)
    case "crit": if (c) await perform(X, tx, { t: "critAdd", uuid: c.actorUuid, n: e.n, id: e.id, tx }, I, step); return false;
    case "dice": { const faces = await perform(X, tx, { t: "dice", n: e.n, why: e.key, ...(e.sides > 0 ? { sides: Math.trunc(e.sides) } : {}), ...(diceHidden(X, I, e) ? { gm: 1 } : {}) }, I, step); (I.data.res ??= {})[e.key] = Array.isArray(faces) ? faces : []; return true; }
    case "roll": {
      const rid = nextId(X, "r");
      const who = e.who === "hazard" ? null : X.facts.c(e.who);
      const users = rollUsers(X, who, I), mode = rollMode(e, who);
      I.rolls[e.key] = { key: e.key, who: e.who, attr: e.attr, pool: e.pool, pushed: 0, pushable: false, ...(e.secret ? { secret: 1 } : {}), req: { rid, users, at: X.host.now(), dice: e.dice, maxPush: e.maxPush, label: e.label ?? null, ...(mode ? { mode } : {}) } };
      const res = await perform(X, tx, { t: "rollRequest", inst: I.id, key: e.key, rid, users, actorUuid: who?.actorUuid ?? null, combatant: e.who, attr: e.attr, pool: e.pool, dice: e.dice, maxPush: e.maxPush, secret: e.secret, label: e.label, ...(mode ? { mode } : {}), ...rollWhat(X, I, e.who) }, I, step);
      if (isObj(res) && Number.isFinite(res.sixes)) { Object.assign(I.rolls[e.key], { sixes: res.sixes, ones: res.ones ?? 0, pushed: res.pushed ?? 0, pushable: !!res.pushable, messageId: res.messageId }); return true; }
      return false;
    }
    case "fact": return false;                                                             // spec 4.2: the facts of a turn are derived from the ledger entries (their tags), nothing is written twice
    case "karma": write(X, tx, ["karma"], [...X.state.karma, { id: nextId(X, "k"), round: X.state.round, ...e.note }], I, step); return false;
    case "zones": await perform(X, tx, { ...e, tx }, I, step); return false;
    /* P3: one stretch of a move (`zmove`: the map's move along the named zones, its step listener asked) or an arrival nobody is asked
       about (`zput`). The host answers { ok, done, total, stop: { reason, data } | null, spot, left } and the journal keeps the map's inverse. */
    case "zmove": case "zput": { const res = await perform(X, tx, { ...e, tx }, I, step); (I.data.res ??= {})[e.key] = isObj(res) ? res : { ok: false, reason: "noZones" }; return true; }
    case "message": await perform(X, tx, { ...e, tx }, I, step); return false;
    /* P6 [B1808]: a summoned group arrives beside its owner, or leaves; [B1637] a combatant acts for another from now on. Documents of the
       table: the host creates, removes or marks them and hands back the op that undoes it. The round driver follows (director-pure.mjs). */
    case "summon": { const res = await perform(X, tx, { t: "summonCreate", owner: e.who, members: e.members, item: e.item ?? null, delayed: e.delayed ? 1 : 0, tx }, I, step); if (isObj(res) && res.combatant) I.data.summoned = res.combatant; return false; }
    case "summonLeave": for (const id of Array.isArray(e.combatants) ? e.combatants : []) await perform(X, tx, { t: "summonRemove", combatant: id, tx }, I, step); return false;
    case "summonFlag": await perform(X, tx, { t: "summonFlag", combatant: e.who, owner: e.owner ?? null, tx }, I, step); return false;
    default: return false;
  }
}
/* who answers for a combatant: its player owners, else the GM desk (spec 5.4) */
export const addresseeOf = (X, cid) => { const c = X.facts.c(cid), users = (c?.owners ?? []).filter((u) => !X.facts.user(u)?.staff); return !c || c.npc || !users.length ? "gm" : { users }; };
export function openPrompt(X, I, spec, step) {
  const id = nextId(X, "p");
  const p = { id, inst: I?.id ?? null, step, kind: spec.kind, to: spec.to, options: spec.options ?? [], at: X.host.now() };      // U59: since when the table waits for this answer
  for (const k of ["about", "multi", "min", "max", "free", "gmOnlyData", "data"]) if (spec[k] != null) p[k] = spec[k];      // (a card about nobody, a hazard's, carries no `about`: null does not survive the store)
  if (spec.auto) { p.auto = spec.auto; p.answered = { by: "auto", at: X.host.now(), value: spec.auto.option }; }     // plan 5.2 step 4: never shown
  X.state = { ...X.state, prompts: { ...X.state.prompts, [id]: p } }; X.changed = true;
  if (I) (I.data.pk ??= {})[spec.key] = id;
  return !!p.answered;
}
export function dropPrompts(X, pred) {
  const keep = {};
  for (const [id, p] of Object.entries(X.state.prompts)) if (!pred(p)) keep[id] = p;
  X.state = { ...X.state, prompts: keep };
}
const waitsOf = (X, I) => Object.values(X.state.prompts).filter((p) => p.inst === I.id && !p.answered).map((p) => p.id);

/* ------------------------------------------------------------------ instances */
export function makeInst(X, { action, actor, decl, cause = "turn", parent = null, data = {}, part = false, initiator = null, flow = null }) {
  const entry = C.entryFor(X.state, actor, action, X.facts);
  const f = flow ?? entry?.flow ?? "other";
  const inst = { id: nextId(X, "a"), action, flow: FLOWS[f] ? f : "other", actor: actor ?? null, initiator: initiator ?? (actor ? { type: "combatant", id: actor } : { type: "gm", id: X.user.id }),
    by: X.user.id, parent, cause, step: FLOWS[FLOWS[f] ? f : "other"].STEPS[0], status: "open", decl, locked: false, waits: [], rolls: {}, data: { ...data }, overrides: [], tx: null };
  if (entry?.flow === "attack" && !inst.data.kind) inst.data.kind = entry.attack ?? "slugfest";
  if (entry?.kit && entry.name) inst.data.label = { label: entry.label, name: String(entry.name).slice(0, 80), ...(entry.fxOn !== undefined ? { fxOn: !!entry.fxOn } : {}) };   // P6: an action of the sheet keeps its name for the lists
  if (part) inst.part = 1;
  return inst;
}
/* U10 / U3: what the table is told happened, kept in the state (the last NEWS_MAX) so every client can say it in its own surface: the result
   of an action that closed (who, what, per target: hit or not, damage taken, stunts), and the GM's word on a request for an exception. It
   is not journaled (an undo marks the entry instead of removing it) and it reaches a player only through view-pure.viewFor, which drops
   whatever names somebody concealed from that player. */
export const NEWS_MAX = 12;
export function pushNews(X, n) {
  /* P8e-1: the id is drawn FIRST. Inside the object literal the spread had already copied the old counter, so the number was handed out
     and then forgotten: two lines in a row (two undos, two turns passed) carried one id, and the surface, which tells "already read" by
     that number (ui/model-pure.newsData), never showed the second one to whoever had dismissed the first. */
  const id = nextId(X, "n");
  X.state = { ...X.state, news: [...(X.state.news ?? []), { id, round: X.state.round ?? null, at: X.host.now(), ...n }].slice(-NEWS_MAX) }; X.changed = true;
}
/* D123: the engine's own damage (kind "fixed") is named by what dealt it: a barrier or a wall, a fall, a vehicle, a chase; a GM trigger
   of that kind has none and reads "Damage" */
const HZ_CAUSES = ["barrier", "fall", "vehicle", "chase"];
/* UXB (U141 / U146): a line says what an action came to in full: minions that fell (`out`), a character it put out of action (`down`), the
   defence that turned it into a miss (`def`); a counterattack is named as one (`counter`), and `inst` / `parent` let the surface tell
   the counter that answered an attack together with that attack (ui/news-pure.mjs) */
function newsRow(I, t) {
  const o = I.data?.out?.[t], dm = I.data?.dmg?.[t], st = (I.data?.stunts ?? []).filter((p) => p.target === t).map((p) => p.stunt);
  const atk = I.rolls?.attack, six = Number(atk?.forced?.sixes ?? atk?.sixes) || 0, df = I.data?.def?.[t]?.defence;
  return { target: t, ...(o ? { hit: o.hit === true } : {}), ...(dm && Number.isFinite(dm.taken) ? { taken: dm.taken, ...(dm.tags?.toStress ? { stress: 1 } : {}) } : {}), ...(st.length ? { stunts: st } : {}),
    ...(dm?.minions?.removed > 0 ? { out: dm.minions.removed } : (dm?.newlyBroken || dm?.broke) && !dm.minions ? { down: 1 }      /* BH4-3: a hazard's record (fire, blast, fall) has no newlyBroken, only kit.brokenAndCrit's `broke` */ : {}),
    ...(o && !o.hit && !o.forced && six > 0 && (df === "block" || df === "dodge") ? { def: df } : {}),
    ...(Number.isFinite(dm?.crit?.n) ? { crit: { n: Math.trunc(dm.crit.n), id: critKey(dm.crit.id) } } : {}),      // D127: the critical injury of a key character
    ...(["dead", "dying", "unconscious"].includes(dm?.fate) ? { fate: dm.fate } : {}),      // FXA2 (U198): what the hit did to the character in the end (an injury that kills, an NPC the GM killed or knocked out)
    /* FXP (U181): where a knockback or a throw landed, and the vehicle it threw the character out of */
    ...(I.data?.landed?.[t]?.at ? { land: I.data.landed[t].at, ...(I.data.landed[t].outOf ? { seat: I.data.landed[t].outOf } : {}) }
      : I.flow === "forced" && t === I.data?.mv?.who && typeof I.data.mv.at === "string" && I.data.mv.at !== I.data.mv.from && I.data.result !== "none" ? { land: I.data.mv.at.slice(0, 40), ...(P1.isId(I.data.mv.outOf) ? { seat: I.data.mv.outOf } : {}) } : {}) };
}
function newsOf(I) {
  const rows = (I.decl?.targets ?? []).map((t) => newsRow(I, t));
  const fx = isObj(I.data?.challengeFx) ? I.data.challengeFx : null, note = fx && typeof I.data?.manual?.note === "string" && I.data.manual.note.trim() ? I.data.manual.note.trim().slice(0, 300) : null;
  return { kind: "action", tx: I.tx ?? null, inst: I.id, ...(I.parent ? { parent: I.parent } : {}), ...(I.data?.kind === "counterattack" ? { counter: 1 } : {}),
    actor: I.actor ?? null, action: I.action, flow: I.flow, ...(I.data?.label?.name ? { name: I.data.label.name } : {}), ...(I.data?.hazard?.kind ? { hazard: String(I.data.hazard.kind) } : {}),
    ...(I.data?.hazard?.kind === "fixed" && HZ_CAUSES.includes(I.data.hazard.id) ? { hzCause: I.data.hazard.id } : {}),      // D123: what dealt the engine's own damage
    ...(fx ? { fx: { challenge: fx.challenge, kind: fx.kind }, ...(note ? { note } : {}) } : {}),        // U110: what a failed challenge did, and the GM's words about it
    ...(I.action === "fireSpread" && typeof I.data?.hz?.zone === "string" && I.data.hz.zone ? { zone: I.data.hz.zone.slice(0, 80), ...(typeof I.data.to === "string" && I.data.to ? { to: I.data.to.slice(0, 80) } : {}) } : {}),      // FXE3 (U205): which zone's fire the roll was for, and where it spread
    result: I.data?.result ?? null, ...(typeof I.data?.mv?.at === "string" && I.data.mv.at ? { to: I.data.mv.at.slice(0, 80) } : {}), status: I.status,      /* FXR (U188): where a drive (a move) ended */ ...(I.data?.forced?.outcome ? { forced: 1 } : {}), ...(I.decl?.secret || fx?.hidden ? { secret: 1 } : {}), rows, ...reactsOf(I) };
}
/* D113: what the reactions of the table's eyes came to (Discretion, Warning Call, Guardian, one the GM settled by hand): told with the result, so a
   price paid is never paid in silence. { reacts: [{ who, effect, result, about?, name?, label?, note? }] } | {} */
const REACT_RESULTS = ["moved", "failed", "card", "dice", "byHand", "noAlly", "noTarget", "took", "guided", "away", "inReach"];      // PWB: Guidance [B1709], an interrupt move [B2018], [B2039]      // U125 (d): "took" = a guardian took the hit for `about`
function reactsOf(I) {
  const list = (I.data?.reacted ?? []).filter((r) => isObj(r) && P1.isId(r.who) && REACT_RESULTS.includes(r.result)).slice(0, 8);
  return list.length ? { reacts: list.map((r) => ({ who: r.who, effect: r.effect, result: r.result, ...(P1.isId(r.about) ? { about: r.about } : {}), ...(r.name ? { name: String(r.name).slice(0, 80) } : {}), ...(typeof r.label === "string" && r.label.startsWith("ITAC.") ? { label: r.label.slice(0, 80) } : {}), ...(r.note ? { note: String(r.note).slice(0, 200) } : {}) })) } : {};
}
const reactWhat = (r) => (r.name ? String(r.name).replace(/[{}]/g, "") : typeof r.label === "string" && /^ITAC\.[\w.]+$/.test(r.label) ? `{${r.label}}` : "");
/* U120: an action of somebody Foundry hides (or aimed at somebody hidden) has no public journal line (label: `pub` ""), and its news line
   is marked `hid` when it is written: view-pure keeps it from the players for good, also after the GM reveals that combatant (the
   reveal shows who is there now, not what was done unseen; question A9F-2). Its own player still reads it. */
const hiddenNow = (X, I) => { try { return [I.actor, ...(I.decl?.targets ?? [])].some((c) => typeof c === "string" && X.facts.c(c)?.hidden === true); } catch { return false; } };
/* UXB (U141): who was hidden when it was written: `hidA` the doer, `hidT` the targets. A target's own player is then told what was done to
   that character by "somebody unseen" (view-pure: no doer, no action, no power name), as the attack's own card told it */
const hiddenWho = (X, I) => { try { const hs = (I.decl?.targets ?? []).filter((c) => typeof c === "string" && X.facts.c(c)?.hidden === true); return { ...(I.actor && X.facts.c(I.actor)?.hidden === true ? { hidA: 1 } : {}), ...(hs.length ? { hidT: hs.slice(0, 12) } : {}) }; } catch { return {}; } };
/* D32 / D33: a public journal line does not carry a name. It carries the mark `{c:<id>}` and the list `who` of the combatants it is about
   (the doer, and the targets, whom it does not name), so each reader gets the name as THAT reader knows it (namesake numbers never count
   somebody hidden from a player, ruling U5-7) and no line about somebody concealed from that reader (view-pure.journalFor).
   who = { id: the plain name, kept for when the combatant has left the fight } */
export const cMark = (id) => `{c:${id}}`;
export const whoOf = (X, ids) => Object.fromEntries([...new Set(ids)].filter((id) => typeof id === "string" && id).map((id) => { const c = X.facts.c(id); return [id, String(c?.bare ?? c?.name ?? "").slice(0, 80)]; }));
export function pushInst(X, inst) { X.state = { ...X.state, stack: [...X.state.stack, inst] }; X.changed = true; }
const JOURNAL_HAZARDS = ["fire", "blast", "area", "vacuum", "disease"];
export function label(X, inst, what) {
  const a = inst.actor ? X.facts.c(inst.actor) : null, e = C.entryFor(X.state, inst.actor, inst.action, X.facts);
  /* the engine has no language: an action and a result are written as `{key}` marks that the surfaces put into the reader's language (lang.mjs
     `marks`); an entry with a name of its own (a granted power) keeps that name; FXV (P6b-14): sending the allies away is named as what
     it is, not by the power's name ("Summoning") the entry carries */
  const act = e?.effect?.kind === "dismiss" ? "{ITAC.journal.dismiss}" : e?.name || (typeof e?.label === "string" && !e.label.startsWith("ITAC.") ? e.label : inst.action === "fireSpread" ? "{ITAC.journal.fireSpread}" : `{ITAC.action.${inst.action}}`);      // the card of the spread is titled with a question; the journal states what it was
  const res = what ? ` ({ITAC.result.${what}})` : "";
  /* nobody's action (a hazard, a forced move, a consequence of a challenge, a waiting trigger): the doer is the GM's hand or nobody, never an id;
     what it is comes from the hazard's kind or from the trigger's own name; `{zone:key}` is the place, named by the surface as the map names it */
  const hk = inst.data?.hazard?.kind, own = !inst.actor && typeof inst.decl?.text === "string" && inst.decl.text.trim() ? inst.decl.text.trim().slice(0, 80) : null;
  /* U110: what a challenge does is named as a mark (each reader's language), with the challenge as `{c:id}`, and the GM's note after it */
  const fx = isObj(inst.data?.challengeFx) && P1.isId(inst.data.challengeFx.challenge) ? inst.data.challengeFx : null;
  if (fx) {
    const cc = X.facts.c(fx.challenge), note = typeof inst.data?.manual?.note === "string" && inst.data.manual.note.trim() ? ` "${inst.data.manual.note.trim().slice(0, 120).replace(/[{}]/g, "")}"` : "";
    const head = `{ITAC.ui.effect.${fx.kind}}`, res = what ? ` ({ITAC.result.${what}})` : "", spot = inst.decl?.zone ?? inst.data?.hz?.zone ?? null;
    const names = (inst.decl?.targets ?? []).map((t) => X.facts.c(t)?.name).filter(Boolean).join(", ");
    return { keep: true, who: whoOf(X, [fx.challenge, ...(inst.decl?.targets ?? [])]), pub: cc?.hidden || fx.hidden ? "" : `${cMark(fx.challenge)}: ${head}${res}${note}`,
      gm: `${cc?.name ?? ""}: ${head}${names ? ` -> ${names}` : ""}${typeof spot === "string" && spot ? ` @ {zone:${spot.slice(0, 60)}}` : ""}${res}${note}` };
  }
  const what0 = own ?? (inst.action === "hazard" && JOURNAL_HAZARDS.includes(hk) ? `{ITAC.ui.hz.kind.${hk}}` : act);
  const who = a?.name ?? (inst.cause === "gm" || inst.initiator?.type === "gm" ? "{ITAC.journal.gm}" : "");
  const spot = inst.decl?.zone ?? inst.data?.hz?.zone ?? inst.data?.hazard?.zone ?? (["move", "drive", "fastball"].includes(inst.flow) ? inst.data?.mv?.at ?? inst.data?.mv?.to ?? null : null);
  const names = (inst.decl?.targets ?? []).map((t) => X.facts.c(t)?.name).filter(Boolean).join(", ");
  const pub = a?.hidden ? "" : `${a?.name ? `${cMark(inst.actor)}: ` : ""}${a ? act : what0}${res}`;       // spec 10: two texts; a hidden actor has no public line, and no public line names a target or a place
  /* D113: the reactions it met, after the result: "[Omni-Man: Warning Call (warned)]"; a reactor hidden from the table is in the GM's line only */
  const rx = (reactsOf(inst).reacts ?? []).map((r) => ({ r, w: reactWhat(r) })), rxText = (nm, list) => list.map(({ r, w }) => ` [${nm(r.who)}: ${w}${w ? " " : ""}({ITAC.journal.react.${r.result}})]`).join("");
  const rxPub = rx.filter(({ r }) => !X.facts.c(r.who)?.hidden);
  /* (the reactors are not put into `who`: a reader who does not know one of them would lose the whole line of the attack, view-pure.journalFor) */
  return { who: whoOf(X, [inst.actor, ...(inst.decl?.targets ?? [])]), pub: a || (inst.decl?.targets ?? []).every((t) => !X.facts.c(t)?.hidden) ? (pub ? pub + rxText(cMark, rxPub) + hurtText(X, inst, cMark, true) : pub) : "", gm: `${who ? `${who}: ` : ""}${what0}${names ? ` -> ${names}` : ""}${typeof spot === "string" && spot ? ` @ {zone:${spot.slice(0, 60)}}` : ""}${res}${rxText((id) => X.facts.c(id)?.name ?? "", rx)}${hurtText(X, inst, (id) => X.facts.c(id)?.name ?? "")}` };
}
/* D127: what an action did to whoever it broke, after its result, so nobody (the GM least of all) is left with a bare injury die: the
   critical injury with its number and name ("[Doc Seismic: critical injury 5 (Concussed!)]"), else knocked out, killed or broken.
   `pub`: only about somebody the table may see. */
const CRIT_IDS = ["torn-suit", "bruised", "bloodied", "beaten-up", "concussed", "battered", "crushed-arm", "crushed-leg", "cracked-skull", "crushed", "skewered", "head-crushed", "torn-apart"];
export const critKey = (id) => String(id ?? "").replace(/-(\w)/g, (m, c) => c.toUpperCase());      // "torn-suit" -> "tornSuit" (a mark is letters and dots)
function hurtText(X, inst, nm, pub = false) {
  return Object.entries(isObj(inst.data?.dmg) ? inst.data.dmg : {}).filter(([t, dm]) => isObj(dm) && P1.isId(t) && !(pub && X.facts.c(t)?.hidden)).slice(0, 8).map(([t, dm]) => {
    const what = Number.isFinite(dm.crit?.n) ? `{ITAC.journal.crit} ${Math.trunc(dm.crit.n)}${CRIT_IDS.includes(dm.crit.id) ? ` ({ITAC.crit.${critKey(dm.crit.id)}})` : ""}`
      : dm.npcOutcome === "kill" ? "{ITAC.status.dead}" : dm.npcOutcome === "ko" ? "{ITAC.status.unconscious}" : dm.broke ? "{ITAC.status.broken}" : "";
    return what ? ` [${nm(t)}: ${what}]` : "";
  }).join("");
}
/** Start a child of `parent` (interrupt, counterattack, part of a composite). Costs are prepaid by the parent's reaction or by the composite. */
function pushChild(X, parent, spec) {
  const inst = makeInst(X, { action: spec.action, actor: spec.actor, decl: spec.decl, cause: spec.cause ?? "interrupt", parent: parent.id, data: spec.data ?? {}, part: !!spec.part, flow: spec.flow ?? null, initiator: spec.initiator ?? null });
  const l = K.legality(view(X), inst, FLOWS[inst.flow]);
  if (!l.ok) return { ok: false, reason: l.reason };
  inst.tx = spec.part ? parent.tx : openTx(X, { inst: inst.id });
  pushInst(X, inst);
  emit(X, inst, { type: "actionDeclared", decl: publicDecl(inst.decl), cost: "none", stress: 0, targets: inst.decl.targets ?? [], cause: inst.cause });
  return { ok: true, inst };
}
export const publicDecl = (d) => ({ action: d.action, weapon: d.weapon, targets: d.targets ?? [], zone: d.zone, special: d.special, wreck: d.wreck, area: d.area, fullAuto: d.fullAuto, to: d.to, mode: d.mode, attr: d.attr });

/* ANSF (P8-1, the user 2026-11-12: «Wszystkie jak rekomendacja»): a carried character left in the air (its carrier flew off, was thrown
   away, fell, was broken) falls by itself. The steps of an action note whom they parted from a carry without moving them; when the action
   is over (not undone), each of them who is still in the air gets a fall of its own on top of the stack [B2391], [B2392]. One who moved
   (the thrown or falling one itself) is the GM's word on its own card as before (A7). */
function noteDrops(I, effects) {
  const movers = new Set([I.data?.mv?.who, ...(I.data?.mv?.group ?? []), I.data?.fall?.who].filter(Boolean));
  for (const e of effects ?? []) if (e?.t === "status-" && e.id === "carried" && P1.isId(e.who) && !movers.has(e.who) && !(I.data.drops ?? []).includes(e.who)) (I.data.drops ??= []).push(e.who);
}
const aloft = (p) => !!p && (p.area === "sky" || (!p.area && p.level === "elevated" && p.airborne === true));
function pushDrops(X, I) {
  if (I.status === "aborted" || !Array.isArray(I.data?.drops) || !X.facts.zones) return;
  for (const who of I.data.drops) {
    if (!X.facts.c(who) || !aloft(X.facts.zones.place?.(who))) continue;
    const spec = Move.fallChild(who, {}), inst = makeInst(X, { action: spec.action, actor: null, decl: spec.decl, cause: "trigger", flow: spec.flow, data: { ...spec.data, dropped: 1 }, initiator: spec.initiator, parent: top(X)?.id ?? null });
    if (!FLOWS[inst.flow].legality(view(X), inst).ok) continue;
    inst.tx = openTx(X, { inst: inst.id });
    if (inst.parent) { const P = J.clone(instOf(X, inst.parent)); P.status = "waiting"; setInst(X, P); }
    pushInst(X, inst);
  }
}
export async function closeInst(X, I, result = null) { await closeInst0(X, I, result); pushDrops(X, I); }
async function closeInst0(X, I, result = null) {
  I.status = I.status === "aborted" ? "aborted" : "done";
  for (const tk of (X.state.tokens ?? []).filter((t) => t?.scope?.inst === I.id)) write(X, I.tx, ["tokens", `#${tk.id}`], null, I);      // ANSF (P6-5): dice bound to this action end with it
  if (result) I.data.result = result;
  dropPrompts(X, (p) => p.inst === I.id);
  X.state = { ...X.state, stack: X.state.stack.filter((i) => i.id !== I.id) };
  if (!I.part) closeTx(X, I.tx, label(X, I, I.data.result));
  if (!I.part && I.status !== "aborted" && !I.data?.free) pushNews(X, { ...newsOf(I), ...(hiddenNow(X, I) ? { hid: 1, ...hiddenWho(X, I) } : {}) });
  emit(X, I, { type: "actionClosed", summary: { result: I.data.result ?? null, status: I.status }, tx: I.part ? null : I.tx });
  const parent = I.parent ? instOf(X, I.parent) : null;
  if (!parent) return;
  const P = J.clone(parent);
  (P.data.children ??= {})[I.id] = { action: I.action, status: I.status, result: I.data.result ?? null };
  const mv = I.flow === "forced" ? I.data?.mv : null;      // FXP (U181): where a knockback / slam of this action landed (its own line has none: it is a part)
  if (mv && P1.isId(mv.who) && typeof mv.at === "string" && mv.at !== mv.from && I.data.result !== "none" && I.data.result !== "aborted" && I.status !== "aborted") (P.data.landed ??= {})[mv.who] = { at: mv.at.slice(0, 40), ...(P1.isId(mv.outOf) ? { outOf: mv.outOf } : {}) };
  if (I.part) (P.data.results ??= []).push({ action: I.action, status: I.status, result: I.data.result ?? null });
  else if (I.status !== "aborted" && I.data?.forfeitParent === P.id) {                      // PWA (PW039) [B1774]: a power negated as it is about to be used: the action is forfeit (its cost stays spent)
    P.data.forfeitBy = { inst: I.id, actor: I.actor ?? null, action: I.action };
    P.status = "open"; setInst(X, P);
    await abortInst(X, P.id, false);
    return;
  }
  else {                                                                                    // spec 5.1: the instance beneath is revalidated before it continues
    const rv = FLOWS[P.flow].revalidate(view(X), P);
    if (!rv.ok) {
      P.data.hold = "revalidate"; P.data.holdReasons = rv.reasons;
      openPrompt(X, P, { key: `reval:${I.id}`, kind: "revalidate", to: "gm", about: P.actor, options: REVALIDATE_OPTIONS.map((id) => ({ id, label: `ITAC.opt.${id}` })), data: { reasons: rv.reasons, after: I.id } }, P.step);   // [OQ-3]
      P.data.holdKey = `reval:${I.id}`;
    }
  }
  P.status = "open";
  setInst(X, P);
}
/* D37 (spec 3.3; spec 0 principle 4): somebody an open action is aimed at has left the fight. Its cards went with it, so an action that
   waited for its answer waited for nothing, and one that went on hit nobody. Now the one who left is taken out of every open action
   (as a target, as a helper); an action that still has a target goes on, and one left without any is held on the GM's card `revalidate`
   [OQ-3] (the owner aims it again, or it is given up with or without its cost): the engine never decides that by itself. */
export function targetGone(X, id) {
  for (const inst of X.state.stack) {
    const d = inst.decl ?? {}, aimed = (d.targets ?? []).includes(id), helps = (d.helpers ?? []).some((h) => h.id === id);
    if (!aimed && !helps) continue;
    const I = J.clone(inst);
    if (helps) I.decl.helpers = I.decl.helpers.filter((h) => h.id !== id);
    if (aimed) {
      I.decl.targets = I.decl.targets.filter((t) => t !== id);
      for (const k of ["def", "out"]) if (isObj(I.data[k])) delete I.data[k][id];
      (I.data.notes ??= []).push({ note: "targetGone", target: id });
      if (!I.decl.targets.length && !I.data.hold) {
        I.data.hold = "revalidate"; I.data.holdReasons = ["noTarget"]; I.data.holdKey = `gone:${id}`;
        openPrompt(X, I, { key: `gone:${id}`, kind: "revalidate", to: "gm", about: I.actor, options: REVALIDATE_OPTIONS.filter((o) => o !== "continue").map((o) => ({ id: o, label: `ITAC.opt.${o}` })), data: { reasons: ["noTarget"] } }, I.step);
      }
    }
    I.waits = waitsOf(X, I);
    setInst(X, I);
  }
}
/** End an instance and undo what it did (spec 14.1 abort). refund=false keeps the ops tagged as the action's own cost ("action spent"). */
export async function abortInst(X, id, refund) {
  const at = X.state.stack.findIndex((i) => i.id === id);
  if (at < 0) return false;
  for (const inst of [...X.state.stack.slice(at)].reverse()) {                              // everything pushed above it goes first
    const own = inst.id === id, tx = X.state.txOpen[inst.tx];
    const ids = new Set([inst.id, ...Object.keys(inst.data.children ?? {})]);
    if (tx) {
      const mine = tx.ops.filter((o) => ids.has(o.i)), undo = mine.filter((o) => !(own && !refund && o.cost));
      await undoOps(X, undo, tx.round);
      const left = tx.ops.filter((o) => !undo.includes(o));
      X.state = { ...X.state, txOpen: { ...X.state.txOpen, [inst.tx]: { ...tx, ops: left } } };
    }
    const I = J.clone(instOf(X, inst.id) ?? inst);
    I.status = "aborted"; I.data.result = "aborted";
    await closeInst(X, I);
  }
  return true;
}

/* ------------------------------------------------------------------ the stack driver */
async function drive(X) {
  for (let guard = 0; guard < 500; guard++) {
    const inst = top(X);
    if (!inst || inst.status === "manual" || inst.status === "aborted") return;
    /* D90 / D91 (spec 5.3; principle 4: nothing blocks the table): a step that throws does not leave the fight. Before, the instance
       stayed on top at the throwing step, so EVERY later request ran into it again and was answered `internal` although its own effect
       was saved. Now the failure ends here: what the step had not yet handed to the host is as if it never ran, what it had is kept
       (and journaled), and the instance is handed to the GM (`manual`, with `data.failed`) to settle by hand, to step or to cancel. */
    const snap = { state: X.state, log: X.log, events: X.events.length, did: X.did }, at = { I: null, post: null };
    let go;
    try { go = await stepOnce(X, inst, at); } catch (e) { failStep(X, inst, e, snap, at); return; }
    if (!go) return;
  }
}
/* one turn of the driver -> true: again, false: the stack waits */
async function stepOnce(X, inst, at) {
  if (inst.data.hold) return resolveHold(X, inst);
  const flow = FLOWS[inst.flow], fn = flow.steps[inst.step];
  if (!fn) { const I = J.clone(inst); I.status = "manual"; setInst(X, I); return false; }      // unknown step: never guess, hand it to the GM
  const R = fn(view(X), inst), I = R.inst;
  at.I = I;
  if (!I.hist?.[I.step]) (I.hist ??= {})[I.step] = JSON.stringify({ data: inst.data, rolls: inst.rolls, locked: inst.locked, decl: inst.decl });   // for goToStep / amend
  let progress = false;
  for (const e of R.effects) progress = (await applyEffect(X, I, e, inst.step)) || progress;
  noteDrops(I, R.effects);
  /* D103 / D104: a card the step withdraws (its question is no longer true: the attack went to somebody else). Only one nobody has
     answered yet; its key is forgotten, so the step may ask that seat again later with a card that says what is true then. */
  for (const k of Array.isArray(R.drop) ? R.drop : []) {
    const pid = I.data.pk?.[k], p = pid ? X.state.prompts[pid] : null;
    if (p && !p.answered) { dropPrompts(X, (q) => q.id === pid); delete I.data.pk[k]; X.changed = true; progress = true; }
  }
  for (const p of R.prompts) progress = openPrompt(X, I, p, inst.step) || progress;
  for (const ev of R.events) emit(X, I, ev);
  at.post = { state: X.state, log: X.log, events: X.events.length };                         // the step's effects are through; what follows only moves the stack
  if (R.done) { setInst(X, I); await closeInst(X, I); return true; }
  if (R.push) {
    I.status = "waiting"; I.waits = waitsOf(X, I); setInst(X, I);
    const r = pushChild(X, I, R.push);
    if (!r.ok) { const P = J.clone(instOf(X, I.id)); (P.data.notes ??= []).push({ note: "pushRefused", action: R.push.action, reason: r.reason }); if (R.push.part) (P.data.results ??= []).push({ action: R.push.action, status: "aborted", result: "illegal" }); P.status = "open"; setInst(X, P); }
    return true;
  }
  if (R.goto) { I.step = R.goto; I.status = "open"; I.waits = waitsOf(X, I); setInst(X, I); return true; }
  I.status = I.status === "manual" ? "manual" : "waiting"; I.waits = waitsOf(X, I);
  setInst(X, I);
  return progress;
}
/* The instance whose step failed goes to the GM. `at.post`: the effects were through and only the bookkeeping after them failed (pure:
   put back exactly, the step's results kept on the instance). Nothing asked of the host: the whole step is taken back. Otherwise the
   effects carried out stay, journaled in the open transaction, so "cancel" undoes them and "by hand" keeps them. */
function failStep(X, inst, e, snap, at) {
  warn(X, "step", e, { inst: inst.id, action: inst.action, flow: inst.flow, step: inst.step });
  const pure = X.did === snap.did;
  if (at.post) { X.state = at.post.state; X.log = at.post.log; X.events.length = at.post.events; }
  else if (pure) { X.state = snap.state; X.log = snap.log; X.events.length = snap.events; }
  X.facts = liveFacts(X);
  const cur = instOf(X, inst.id);
  park(X, cur ? (at.I && (at.post || !pure) ? { ...at.I, step: cur.step } : cur) : top(X), inst, e);
}
function park(X, base, inst, e) {
  if (!base) return;
  const I = J.clone(base);
  I.status = "manual";
  I.data.failed = { step: String(inst.step ?? "").slice(0, 40), msg: String(e?.message ?? e).slice(0, 120), ...(I.id !== inst.id ? { after: inst.id } : {}) };
  I.waits = waitsOf(X, I);
  setInst(X, I);
  X.parked = I.id;
  emit(X, I, { type: "stepFailed", step: I.data.failed.step, gmOnly: 1 });
}
/* D90: a transaction nobody holds any more (its instance left the stack on a failure before it was closed) is closed, so what was
   written under it is in the journal and can be undone. Every open transaction belongs to an instance of the stack otherwise. */
function sweepTx(X) {
  const held = new Set(X.state.stack.map((i) => i.tx));
  for (const id of Object.keys(X.state.txOpen ?? {})) if (!held.has(id)) { const tx = X.state.txOpen[id]; closeTx(X, id, { pub: "", gm: tx.label?.gm || "{ITAC.journal.cutShort}" }); }
}
/** An instance held after a failed revalidation: the GM's answer decides (spec 5.1, [OQ-3]). Returns true when the driver may continue. */
async function resolveHold(X, inst) {
  if (inst.data.hold === "amend") return false;                                             // waits for the owner's `amend` (or a GM override)
  const p = X.state.prompts[inst.data.pk?.[inst.data.holdKey]];
  if (!p?.answered) return false;
  const id = typeof p.answered.value === "string" ? p.answered.value : p.answered.value?.id;
  const I = J.clone(inst);
  delete I.data.holdKey; delete I.data.holdReasons;
  if (id === "forfeit") { delete I.data.hold; setInst(X, I); await abortInst(X, I.id, false); return true; }
  if (id === "cancel") { delete I.data.hold; setInst(X, I); await abortInst(X, I.id, true); return true; }
  if (id === "amend") { I.data.hold = "amend"; I.locked = false; setInst(X, I); return false; }
  delete I.data.hold; setInst(X, I);                                                        // "continue as declared"
  return true;
}
/** Re-open an earlier step: later results are undone through the transaction (spec 14.1 goToStep; also used by `amend`). */
export async function rewind(X, id, step) {
  const inst = instOf(X, id), flow = inst && FLOWS[inst.flow];
  const idx = flow ? flow.STEPS.indexOf(step) : -1;
  if (idx < 0 || idx > flow.STEPS.indexOf(inst.step)) return false;
  if (top(X).id !== id) for (const above of X.state.stack.slice(X.state.stack.findIndex((i) => i.id === id) + 1).reverse()) await abortInst(X, above.id, true);
  const later = new Set(flow.STEPS.slice(idx)), tx = X.state.txOpen[inst.tx];
  if (tx) {
    const undo = tx.ops.filter((o) => o.i === id && later.has(o.step));
    await undoOps(X, undo, tx.round);
    X.state = { ...X.state, txOpen: { ...X.state.txOpen, [inst.tx]: { ...X.state.txOpen[inst.tx], ops: X.state.txOpen[inst.tx].ops.filter((o) => !undo.includes(o)) } } };
  }
  dropPrompts(X, (p) => p.inst === id && later.has(p.step));
  const I = J.clone(instOf(X, id));
  const snap = I.hist?.[step] ? JSON.parse(I.hist[step]) : null;
  if (snap) { I.data = snap.data; I.rolls = snap.rolls; I.locked = snap.locked; I.decl = snap.decl; }
  for (const s of flow.STEPS.slice(idx)) delete I.hist?.[s];
  I.step = step; I.status = "open"; I.waits = waitsOf(X, I);
  setInst(X, I);
  return true;
}

/* ------------------------------------------------------------------ entry point */
export async function handle({ state, log }, input, host) {
  const user = input?.t === "req" ? input.user : null;
  const X = makeX(state, log, host, user);
  let env, driving = false;
  try {
    if (!state) return { state, log, env: bad("off"), events: [], changed: false };
    if (input?.t === "req") {
      if (!user || !P1.isId(user.id)) return { state, log, env: bad("untrusted"), events: [], changed: false };
      if (input.rid && state.seen.includes(input.rid)) return { state, log, env: { ok: true, changed: false, dup: true }, events: [], changed: false };     // spec 1.3: two tabs of one GM are harmless
      if (state.mode === "off" && !user.staff) return { state, log, env: bad("off"), events: [], changed: false };
      env = await request(X, input.req);
      if (env.ok && input.req?.op !== "preview") { applyHelpAnswers(X); driving = true; await drive(X); }
    } else if (input?.t === "sys") {
      await system(X, input.effects); env = ok(); driving = true; await drive(X);
    } else if (input?.t === "roll") {
      env = takeRoll(X, input) ? ok() : bad("badInput");
      if (env.ok) { driving = true; await drive(X); }
    } else { env = ok({ changed: false }); driving = true; await drive(X); }
  } catch (e) {
    /* D90 (spec 12: an answer says what was saved). A request that fails before it is through is taken back whole: what it had asked of
       the host is undone, the state and the journal are the ones it found, and the answer is `internal` with nothing changed, so it can
       be sent again. Only when that is not possible (it had already undone something itself, or an inverse failed) the state it left
       is kept, every transaction of it is closed into the journal, and the answer says `partial`. The driver does not throw (see
       `drive`); should it, the request itself was carried out and stays, and the action on top goes to the GM. */
    warn(X, driving ? "drive" : "request", e, { op: input?.req?.op ?? input?.t });
    const msg = String(e?.message ?? e).slice(0, 120);
    if (!driving && !X.undid) {
      const n0 = X.failed.length;
      for (const op of [...X.ops].reverse()) { const eff = J.inverseEffect(op); if (eff) await inverse(X, op, eff); }
      env = bad("internal", { msg });
      if (X.failed.length > n0) { env.partial = true; env.failed = X.failed.slice(0, FAILED_MAX); }
      return { state, log, env, events: [], changed: false };
    }
    try { if (driving && top(X)) park(X, top(X), top(X), e); } catch { /* the state as it stands */ }
    env = driving && env?.ok ? { ...env, partial: true } : { ...bad("internal", { msg }), partial: true };
    X.changed = true;
  }
  if (!X.changed) return { state, log, env: { ...env, changed: false, ...(X.failed.length ? { failed: X.failed.slice(0, FAILED_MAX) } : {}) }, events: X.events, changed: false };
  try { sweepTx(X); } catch (e) { warn(X, "sweep", e); }
  if (X.failed.length) env = { ...env, failed: X.failed.slice(0, FAILED_MAX) };
  if (X.parked && instOf(X, X.parked)) env = { ...env, parked: X.parked };                     // an action went to the GM's hand in this call (D90)
  const seen = input?.rid ? [...X.state.seen, input.rid].slice(-P1.SEEN_MAX) : X.state.seen;
  return { state: { ...X.state, rev: (state.rev ?? 0) + 1, seen }, log: X.log, env: env.ok ? { ...env, changed: true } : env, events: X.events, changed: true };
}
export const FAILED_MAX = 20;
/** Read helpers for the API and the checks. */
export const topInstance = (state) => state?.stack?.[state.stack.length - 1] ?? null;
export const openPrompts = (state) => Object.values(state?.prompts ?? {}).filter((p) => !p.answered);
