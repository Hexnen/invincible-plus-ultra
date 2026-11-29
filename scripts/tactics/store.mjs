/* Tactical combat: STORAGE, the one store. The state of a fight is ONE JSON string on its Combat document,
   flags["invincible-plus-ultra"].tactics.state (spec 1.3): a write always replaces the whole value. The journal of the fight is a second
   JSON string next to it, tactics.log (spec 15), written only when it changed. Foundry delivers the document change to every client, so
   live sync and reconnect come free; every client reads through source.mjs tacticsState() (re-sanitised).
   WRITER: only the executor (the active GM client, spec 1.1) writes, from engine.mjs: one job at a time on this client (queue), one
   write per request. A request that reached several tabs of the executor runs on one of them (claim) and is deduplicated a second
   time by its request id in `state.seen`. There is no blind retry of a lost write: the action engine carries out its effects on
   documents while it runs, so running a request twice would apply them twice.
   Besides the flags, a write keeps the core documents in line (spec 3.3) so the core tracker and every module that reads combat.turns /
   combat.combatant stay right: Combatant.initiative = the card, flags.<module>.pos = the place inside a shared card, Combat.round, and
   Combat.turn = the index of the member whose turn it is (null while nobody has it).
   Every document update made here carries the option { ipuTactics: true }. */
import * as S from "./state-pure.mjs";
import * as I from "./initiative-pure.mjs";
import * as J from "./journal-pure.mjs";
import { tacticsState } from "./source.mjs";

export const MOD = S.MOD_ID;
export const SETTLE_MS = 150;
export const HOOK = `${MOD}.tactics`;          // every client: one public event of a fight (spec 16), already filtered by the public view
export const HOOK_GM = `${MOD}.tacticsGm`;     // executor only: every event, unfiltered (spec 16)
export const UPDATE_OPT = { ipuTactics: true };

const subs = new Set();
const TAB = Math.random().toString(36).slice(2, 10);
let settleMs = SETTLE_MS;
/** Test helper: how long a claim waits before it reads itself back. */
export const _setSettle = (ms) => { settleMs = Math.max(0, Number(ms) || 0); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ settings, identity */
export const setting = (key, fallback) => { try { return game.settings.get(MOD, key); } catch { return fallback; } };
/* U64: what a user set up for themselves (the layout of the tactical surfaces) lives in a flag on that user's own document, which every
   user may write. Kept as one string so a write replaces the whole of it. Nothing of the fight goes here. */
export const userPref = (key) => { try { const raw = game.user?.flags?.[MOD]?.[key] ?? null; return typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; } };
export async function saveUserPref(key, value) { try { await game.user?.update({ [`flags.${MOD}.${key}`]: JSON.stringify(value ?? {}) }); return true; } catch (e) { console.warn(`${MOD} | tactics: preference not saved`, e); return false; } }
export const isStaff = (u) => !!u && (u.isGM === true || u.hasRole?.(CONST.USER_ROLES.ASSISTANT) === true);
export const iAmExecutor = () => !!game.user?.isGM && game.users.activeGM?.id === game.user.id;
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
export function subscribe(fn) { if (typeof fn !== "function") return () => {}; subs.add(fn); return () => subs.delete(fn); }
export function notify(info) {
  for (const fn of [...subs]) { try { fn(info); } catch (e) { console.warn(`${MOD} | tactics subscriber failed`, e); } }
}

/* ------------------------------------------------------------------ the queue (one job at a time on this client; staff before players) */
const lanes = { hi: [], lo: [] };
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  try { for (;;) { const job = lanes.hi.shift() ?? lanes.lo.shift(); if (!job) break; try { job.res(await job.fn()); } catch (e) { job.rej(e); } } } finally { pumping = false; }
}
export const queue = (fn, { low = false } = {}) => new Promise((res, rej) => { (low ? lanes.lo : lanes.hi).push({ fn, res, rej }); pump(); });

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
    await combat.update({ [`flags.${MOD}.tactics.state`]: "", [`flags.${MOD}.tactics.log`]: "", [`flags.${MOD}.tactics.claim`]: "", [`flags.${MOD}.tactics.lead`]: "", [`flags.${MOD}.tactics.crew`]: crew ? JSON.stringify(crew) : "", round: 0, turn: null }, { ...UPDATE_OPT });      // FXP (U180): not started any more: the tracker offers its begin again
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

/** Single execution when several tabs of the executor receive the same request or see the same roll message.
    hunt-r4: THE LEAD TAB. A claim per job let two tabs run two different jobs on one Combat at once (both read the state, the second whole-state
    write dropped the first one's changes) and a claim for one key overwrote another key's claim in flight (both tabs yielded the job). Every
    tab of the executor GM receives every relayed request, roll card and roster change, so ONE tab runs them all: the flag `tactics.lead` holds
    "<tabId>|<ms>". The tab that holds a live lease runs every claimed job of that combat (refreshing the lease as it goes); the others yield.
    With no live lease (none yet, its tab closed, idle past LEASE_MS) the tabs that receive a job contend: each writes itself, waits SETTLE_MS
    and goes on only if the flag it reads back is its own. A lease's age is measured on THIS tab's clock from the moment this tab saw the value
    (never another machine's clock). A local click on a tab makes that tab the lead (takeLead). -> true: this tab runs it */
export const LEASE_MS = 20000, LEASE_REFRESH_MS = 5000, LEASE_MARGIN_MS = 3000;
const leadSeen = new Map();      // combat id -> { v: the flag's value, at: this tab's ms when it first saw that value }
/* hunt-r5: a lease that cannot belong to a live tab is no lease. The value is "<tab>|<ms>|<user id>": a lease of a user who is not the active GM
   (the GM left, another GM took over) is void; a tab of this browser that said "bye" on its way out (tabs channel below) holds nothing. A value
   met for the first time when it did NOT just arrive (this tab loaded, the flag was already there) is aged from its own stamp (the writer's
   clock, capped at now): a lease a crashed tab left behind before this tab loaded does not read as fresh. */
const goneTabs = new Set();
const leaseVoid = (user, tab) => { if (tab && goneTabs.has(tab)) return true; try { return !!user && !!globalThis.game?.users && game.users.activeGM?.id !== user; } catch { return false; } };
/** what this tab knows of a combat's lead: { v, tab, age (ms since this tab saw the value) } */
export function leadOf(combat, now = Date.now(), { live = false } = {}) {
  const v = String(flagsOf(combat)?.lead ?? ""), id = combat?.id ?? "";
  const [tab = "", ms = "", user = ""] = v ? v.split("|") : [];
  let seen = leadSeen.get(id);
  if (!seen || seen.v !== v) {
    const stamp = Number(ms), at = !live && !seen && Number.isFinite(stamp) && stamp > 0 ? Math.min(now, stamp) : now;
    seen = { v, at }; leadSeen.set(id, seen); if (leadSeen.size > 50) leadSeen.delete(leadSeen.keys().next().value);
  }
  return { v, tab: leaseVoid(user, tab) ? "" : tab, age: now - seen.at };
}
/** engine.mjs: a Combat update arrived (the lease's age counts from when this tab saw it) */
export const noteLead = (combat) => { try { leadOf(combat, Date.now(), { live: true }); } catch { /* no combat */ } };
/** -> true: no other tab holds a LIVE lead of `combat` (this tab holds it, nobody does, or the holder's lease ran out or is void): the roll
    watch of that combat may run here. hunt-r5: the age counts, as in leaseStep, so a lead tab that died never switches the watch off for good */
export const isLead = (combat) => { try { return leaseStep(leadOf(combat), TAB) !== "yield"; } catch { return false; } };
/** -> true: this very tab holds the lead of `combat` (live or aged) */
export const ownsLead = (combat) => { try { return leadOf(combat).tab === TAB; } catch { return false; } };
/** hunt-r5: the roll watch found a combat nobody leads live: one claim (queued, one at a time per combat) makes one tab the lead; the watch of
    that tab runs from its next tick (two tabs would both resend an owed roll) */
const watchClaims = new Set();
export function claimForWatch(combat) {
  const id = combat?.id; if (!id || watchClaims.has(id)) return;
  watchClaims.add(id);
  queue(() => claim(combat, "watch"), { low: true }).catch(() => {}).finally(() => watchClaims.delete(id));
}
/** pure: what a tab does with a lease it sees: "run" (its own, live), "yield" (another tab's, live) or "contend" */
export function leaseStep(lead, tab) {
  if (lead.tab === tab && lead.age < LEASE_MS - LEASE_MARGIN_MS) return "run";
  if (lead.tab && lead.tab !== tab && lead.age <= LEASE_MS) return "yield";
  return "contend";
}
const writeLead = (combat, v) => combat.update({ [`flags.${MOD}.tactics.lead`]: v }, { ...UPDATE_OPT });
const myLease = () => { let u = ""; try { u = globalThis.game?.user?.id ?? ""; } catch { /* no game */ } return `${TAB}|${Date.now()}|${u}`; };
export async function claim(combat, key) {
  try {
    const step = leaseStep(leadOf(combat), TAB);
    if (step === "run") { if (leadOf(combat).age > LEASE_REFRESH_MS) await takeLead(combat); return true; }
    if (step === "yield") return false;
    await wait(Math.floor(Math.random() * Math.min(40, settleMs)));
    const again = leaseStep(leadOf(combat), TAB), mine = myLease();
    if (again !== "contend") return again === "run";
    await writeLead(combat, mine);
    await wait(settleMs);
    return leadOf(combat).v === mine;
  } catch (e) { console.warn(`${MOD} | tactics claim failed`, e); return false; }
}
/** a local click on this tab: this tab becomes the lead (no contention: the job is this tab's alone); refreshed as claim() does.
    hunt-r5: awaited by engine.run before it reads the state. When ANOTHER tab held a live lease, that tab may be in the middle of a job on this
    combat (it does not look at the lead again mid-job): the click waits until the tabs of this browser that said "busy" on this combat said
    "idle" (capped), so the two whole-state writes never overlap. Once the new lead has landed the old tab yields every further job. */
export async function takeLead(combat) {
  try {
    const l = leadOf(combat), held = leaseStep(l, TAB) === "yield";
    if (l.tab !== TAB || l.age > LEASE_REFRESH_MS) { await writeLead(combat, myLease()); leadOf(combat); }
    if (held) await othersIdle(combat.id);
  } catch (e) { console.warn(`${MOD} | tactics lead failed`, e); }
}
/** best effort as the page goes: a lease this tab holds is given up, so another tab of the GM takes over at once */
export function releaseLeads() {
  try { tabsPost({ t: "bye" }); } catch { /* leaving anyway */ }
  try { for (const c of game.combats ?? []) if (leadOf(c).tab === TAB) writeLead(c, "").catch(() => {}); } catch { /* leaving anyway */ }
}

/* hunt-r5: THE TABS CHANNEL. The tabs of this browser tell each other when they run a job on a combat ("busy" / "idle") and when they go
   ("bye"); local only (BroadcastChannel), nothing crosses machines. engine.run marks the job; takeLead waits for the others' jobs. */
const othersBusy = new Map();      // combat id -> Map(tab -> ms the job began)
const BUSY_STALE_MS = 60000, IDLE_CAP_MS = 30000;
let tabsChan = null;
function tabsPost(msg) { try { tabsChan?.postMessage({ ...msg, tab: TAB }); } catch { /* channel closed */ } }
function onTabs(m) {
  if (!m || typeof m !== "object" || typeof m.tab !== "string" || m.tab === TAB) return;
  if (m.t === "bye") { goneTabs.add(m.tab); if (goneTabs.size > 50) goneTabs.delete(goneTabs.values().next().value); for (const b of othersBusy.values()) b.delete(m.tab); return; }
  if (typeof m.c !== "string") return;
  const b = othersBusy.get(m.c) ?? new Map();
  if (m.t === "busy") b.set(m.tab, Date.now()); else if (m.t === "idle") b.delete(m.tab);
  if (b.size) othersBusy.set(m.c, b); else othersBusy.delete(m.c);
}
try { if (typeof BroadcastChannel !== "undefined") { tabsChan = new BroadcastChannel(`${MOD}.tactics-tabs`); tabsChan.onmessage = (e) => onTabs(e?.data); tabsChan.unref?.(); } } catch { tabsChan = null; }
/** test helper: a message from another tab of this browser */
export const _tabsMessage = (m) => onTabs(m);
/** -> true: another tab of this browser is running a job on this combat now */
export function busyElsewhere(id, now = Date.now()) {
  const b = othersBusy.get(id); if (!b) return false;
  for (const [tab, at] of b) if (now - at > BUSY_STALE_MS) b.delete(tab);
  return b.size > 0;
}
async function othersIdle(id) {
  await wait(settleMs);                                                                      // a job the old lead began just before our lead landed has said "busy" by now
  const t0 = Date.now();
  if (!busyElsewhere(id)) return;
  while (busyElsewhere(id) && Date.now() - t0 < IDLE_CAP_MS) await wait(50);
  await wait(settleMs);                                                                      // that job's state write reaches this tab too before it reads the state
}
/** engine.run: this tab runs a job on combat `id` now (jobStart) / no more (jobEnd) */
export const jobStart = (id) => tabsPost({ t: "busy", c: String(id ?? "") });
export const jobEnd = (id) => tabsPost({ t: "idle", c: String(id ?? "") });
