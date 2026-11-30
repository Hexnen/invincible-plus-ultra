/* Tactical combat: STORAGE, the one store. The state of a fight is ONE JSON string on its Combat document,
   flags["invincible-plus-ultra"].tactics.state (spec 1.3): a write always replaces the whole value. The journal of the fight is a second
   JSON string next to it, tactics.log (spec 15), written only when it changed. Foundry delivers the document change to every client, so
   live sync and reconnect come free; every client reads through source.mjs tacticsState() (re-sanitised).
   WRITER: only the executor (the active GM's acting page, spec 1.1; stage 3: one page of that GM, see "ONE PAGE EXECUTES" below) writes,
   from engine.mjs: one job at a time on this page (queue), one write per request, behind a fence. A request is deduplicated by its
   request id in `state.seen` as well. There is no blind retry of a lost write: the action engine carries out its effects on
   documents while it runs, so running a request twice would apply them twice.
   Besides the flags, a write keeps the core documents in line (spec 3.3) so the core tracker and every module that reads combat.turns /
   combat.combatant stay right: Combatant.initiative = the card, flags.<module>.pos = the place inside a shared card, Combat.round, and
   Combat.turn = the index of the member whose turn it is (null while nobody has it).
   Every document update made here carries the option { ipuTactics: true }. */
import { subscribers } from "../util.mjs";
import { role, settings, docWrite, page } from "../sync-local.mjs";
import * as S from "./state-pure.mjs";
import * as I from "./initiative-pure.mjs";
import * as J from "./journal-pure.mjs";
import { tacticsState } from "./source.mjs";

export const MOD = S.MOD_ID;
export const HOOK = `${MOD}.tactics`;          // every client: one public event of a fight (spec 16), already filtered by the public view
export const HOOK_GM = `${MOD}.tacticsGm`;     // executor only: every event, unfiltered (spec 16)
export const UPDATE_OPT = { ipuTactics: true };

const subs = subscribers("tactics subscriber failed", { check: true });      // cleanup C6 (IPU-13): util.mjs
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ settings, identity */
export const setting = (key, fallback) => settings.get(`${MOD}.${key}`, fallback);      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)
/* U64: what a user set up for themselves (the layout of the tactical surfaces) lives in a flag on that user's own document, which every
   user may write. Kept as one string so a write replaces the whole of it. Nothing of the fight goes here. */
export const userPref = (key) => { try { const raw = game.user?.flags?.[MOD]?.[key] ?? null; return typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; } };
export async function saveUserPref(key, value) { try { await game.user?.update({ [`flags.${MOD}.${key}`]: JSON.stringify(value ?? {}) }); return true; } catch (e) { console.warn(`${MOD} | tactics: preference not saved`, e); return false; } }
export const isStaff = role.isStaff;
export const iAmExecutor = role.isWriter;      // cleanup C6 (IPU-1, IPU-2): the module's one writer / staff helpers (sync-local.mjs)
export const ownerLevel = () => CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;

/* ------------------------------------------------------------------ reads */
export const stateOf = (combat) => tacticsState(combat);
const flagsOf = (combat) => combat?.flags?.[MOD]?.tactics ?? null;
const logCache = new WeakMap();
/** the journal of a fight (parsed, cached by the raw flag string; never mutate it) */
export function logOf(combat) {
  if (!combat || typeof combat !== "object") return J.emptyLog();
  const raw = typeof flagsOf(combat)?.log === "string" ? flagsOf(combat).log : "";
  const hit = logCache.get(combat);
  if (hit && hit.raw === raw) return hit.log;
  const log = J.parseLog(raw);
  logCache.set(combat, { raw, log });
  return log;
}
/** { state | null, log } of a combat as the documents hold them now */
/** FXP (D161): the seats kept by the last stop (state-pure.crewOf), for the next start on this Combat -> null | { vehicles, seats } */
export function crewKept(combat) { try { const raw = combat?.flags?.[MOD]?.tactics?.crew; const c = raw ? JSON.parse(raw) : null; return c && typeof c === "object" ? c : null; } catch { return null; } }
export const read = (combat) => ({ state: stateOf(combat), log: logOf(combat) });
export const combatOf = (ref) => (typeof ref === "string" ? game.combats?.get(ref) ?? null : ref ?? null);
/** the combat the table is looking at: the active one of the viewed scene, else the one the tracker shows */
export function currentCombat() {
  try { const a = game.combats?.active; if (a) return a; } catch { /* none */ }
  try { return game.combat ?? null; } catch { return null; }
}

/* ------------------------------------------------------------------ subscriptions: "the state (or the journal) of a combat changed", for the
   widgets of this client. fn({ kind: "state" | "deleted", combat, state }). The EVENTS of a fight are on the two hooks above. */
export function subscribe(fn) { return subs.subscribe(fn); }
export function notify(info) {
  subs.emit(info);
}

/* ------------------------------------------------------------------ the queue (one job at a time on this client; staff before players) */
export const queue = docWrite.queue();      // cleanup C6 (IPU-8): the module's one two-lane queue (sync-local.mjs docWrite.queue); this store's own instance

/* ------------------------------------------------------------------ writes (executor only) */
/** Bring the core documents in line with `state` and store it, with the journal when one is given (it is written only when it changed).
    state = null removes the module's state and journal (the cards stay as initiative values). */
export async function write(combat, state, log = undefined) {
  /* The sort of the turns (combat-class.mjs) uses the card order only for a combat that has the state, and a client re-sorts only when
     combatants change: so when the state appears or disappears, every combatant is written once without diff. */
  const all = () => combat.combatants.map((c) => ({ _id: c.id, initiative: c.initiative ?? null, [`flags.${MOD}.pos`]: Number(c.flags?.[MOD]?.pos ?? 0) }));
  if (!state) {
    const was = stateOf(combat), crew = was ? S.crewOf(was) : null;      // FXP (D161): the seats in the vehicles outlive the stop (the next start sits them again)
    if (!was) return;
    await combat.update({ [`flags.${MOD}.tactics.state`]: "", [`flags.${MOD}.tactics.log`]: "", [`flags.${MOD}.tactics.claim`]: "", [`flags.${MOD}.tactics.lead`]: "",      /* claim / lead: left by the pre-stage-3 lease, cleared */ [`flags.${MOD}.tactics.crew`]: crew ? JSON.stringify(crew) : "", round: 0, turn: null }, { ...UPDATE_OPT });      // FXP (U180): not started any more: the tracker offers its begin again
    if (combat.combatants.size) await combat.updateEmbeddedDocuments("Combatant", all(), { ...UPDATE_OPT, turnEvents: false, diff: false });
    return;
  }
  const want = I.docSync(state.init);
  const raw = S.serialize(state);
  const hadState = !!stateOf(combat);
  if (!hadState) await combat.update({ [`flags.${MOD}.tactics.state`]: raw, [`flags.${MOD}.tactics.crew`]: "" }, { ...UPDATE_OPT });      // FXP (D161): the kept seats are used by this start
  const ups = [];
  for (const c of combat.combatants) {
    const w = want[c.id] ?? { initiative: null, pos: 0 };
    const pos = Number(c.flags?.[MOD]?.pos ?? 0);
    if (!hadState || (c.initiative ?? null) !== w.initiative || pos !== w.pos) ups.push({ _id: c.id, initiative: w.initiative, [`flags.${MOD}.pos`]: w.pos });
  }
  if (ups.length) await combat.updateEmbeddedDocuments("Combatant", ups, { ...UPDATE_OPT, turnEvents: false, ...(hadState ? {} : { diff: false }) });
  const cur = state.init.curMember;
  const idx = cur ? combat.turns.findIndex((c) => c.id === cur) : -1;
  const data = { [`flags.${MOD}.tactics.state`]: raw };
  if (log) data[`flags.${MOD}.tactics.log`] = J.serializeLog(log);
  else if (!hadState) data[`flags.${MOD}.tactics.log`] = J.serializeLog(J.emptyLog());        // a new fight starts with an empty journal
  const round = Math.max(0, state.round), turn = idx >= 0 ? idx : null;
  if (combat.round !== round) data.round = round;
  if ((combat.turn ?? null) !== turn) data.turn = turn;
  await combat.update(data, { ...UPDATE_OPT, direction: 1 });
}

/* hidLeft / leftNames (main.mjs preDeleteCombatant): several combatants leave within one round trip (a batch delete runs the hook once each before
   any Combat update is back), so each list is built on the newest one this client has SENT, not on the flag, which is stale until that write
   lands. Every write carries the whole list and is sent at once (it still goes out before the deletion), so the last one to land holds them all. */
const leaving = new Map();     // `${combat id}|${flag key}` -> { list } (dropped once the newest write is back)
export function leaveWrite(c, key, add) {
  const k = `${c.id}|${key}`, b = leaving.get(k);
  const list = add(b ? b.list : c.flags?.[MOD]?.[key]);
  if (!list) return;
  const rec = { list };
  leaving.set(k, rec);
  c.update({ [`flags.${MOD}.${key}`]: list }, { ...UPDATE_OPT }).catch(() => {}).finally(() => { if (leaving.get(k) === rec) leaving.delete(k); });
}

/** ONE PAGE EXECUTES (stage 3 of the sync migration, Data/dev-shared/sync-primitives.md §12). The executor is the active GM's ACTING page
    (sync-local role.isWriter: the moinen-sync S1 election over the module socket), so every request, roll message, roster change and roll
    watch of the GM runs on that one page. This replaces the hunt-r4 / hunt-r5 lead lease (`tactics.lead`, its claims, its age on this tab's
    clock) and the tabs channel ("busy" / "idle" / "bye"): a crashed lead tab kept the lease for up to LEASE_MS (bughunt R5-01, R5-04; harness
    B1: a player's request waited 120 s), and a frozen lead tab wrote its stale whole state over a newer one when it woke (harness B3).
    What a page does now around its one state write (engine.run):
    - settled(): the first job after this page BECAME the executor waits TAKEOVER_SETTLE_MS: the old executor's last write may still be on its
      way (the server merges by path, the last write wins, no compare-and-set: sync-primitives F4), reading before it lands would drop it;
    - fence(combat, rev): right before the write, (1) the page is still the acting page, checked NOW with a round trip to the GM's other
      pages (page.confirm(), library D20: a page that was frozen or cut off learns here that a sibling took over), and (2) nobody wrote
      the state since this job read it (its revision is still `rev`). Either fails: the job writes nothing (its effects on documents may
      stand: the answer says so) and the roll watch / the asker's retry carries on at the acting page;
    - a guard on preUpdateCombat (engine.start) refuses a state write of this page once it no longer acts (a write already on its way when the
      page lost the role). */
export const TAKEOVER_SETTLE_MS = 1000;
let settleMs = TAKEOVER_SETTLE_MS, gainedAt = null, writeDelay = 0, onDelay = null;
/** Test helper: how long the first job after a takeover waits (node checks: 0). */
export const _setSettle = (ms) => { settleMs = Math.max(0, Number(ms) || 0); };
/** Test helper (the live harness, sync-primitives §11): every state write of THIS page first waits `ms` (a slow page), BEFORE the fence, as a
    page frozen or slowed while it computed would; onDelayed(ms) is told each time. 0 = off. */
export const _setWriteDelay = (ms, onDelayed = null) => { writeDelay = Math.max(0, Number(ms) || 0); onDelay = typeof onDelayed === "function" ? onDelayed : null; };
/** engine.start: from now on, note when this page becomes the executor */
let watching = false;
export function watchWriter() {
  if (watching) return;
  watching = true;
  try { role.onWriterChange(({ mine }) => { gainedAt = mine ? Date.now() : null; }); } catch (e) { console.warn(`${MOD} | tactics: writer watch`, e); }
}
/** before a job reads the state: the takeover settle (see above) */
export async function settled() {
  const left = gainedAt === null ? 0 : gainedAt + settleMs - Date.now();
  if (left > 0) await wait(left);
}
/** right before the state write: null = write; "otherTab" = this page no longer acts; "moved" = the state changed since `rev` was read */
export async function fence(combat, rev) {
  if (writeDelay > 0) { try { onDelay?.(writeDelay); } catch { /* the test's own */ } await wait(writeDelay); }
  /* confirm() says false also on the round in which it DROPS a sibling that did not answer (a frozen or crashed tab): this page may still be
     the acting one, so it asks again while it believes so (harness T2d: the acting page's own click was refused while its sibling slept) */
  let ok = await page.confirm();
  for (let i = 0; !ok && i < 2 && page.actingNow(); i++) ok = await page.confirm();
  if (!ok) return "otherTab";
  if ((stateOf(combat)?.rev ?? 0) !== (rev ?? 0)) return "moved";
  return null;
}
/** preUpdateCombat (engine.start): false = refuse this write (a state write of a page that no longer acts) */
export const mayWriteState = (changes, options) => !(options?.ipuTactics && changes?.flags?.[MOD]?.tactics && "state" in changes.flags[MOD].tactics && !page.actingNow());
/** the executor's S2 duty (sync-local role.duty on the "tactics" role): catchUp runs on the page that BECOMES the executor (engine.start) */
export const duty = (name, spec) => role.duty(name, spec);
