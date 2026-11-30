/* Tactical combat: RELAY, the Foundry half (spec section 12.1). Decisions live in relay-pure.mjs; this file moves messages.
   A client that is not the executor (a player, an assistant, a second GM user) asks the active GM's client to run a request.
   Kinds on the module channel (the base, log and session relays ignore them; this one ignores theirs):
     tcreq   to the active GM          a request for one combat
     tcres   to the requester          its envelope (never the state: clients render from the Combat flag)
     tcev    to everyone               one public event of a fight (spec 16), re-told on the hook "invincible-plus-ultra.tactics"
     tcroll  to a roller's client      the executor asks it to open the roll dialog for an engine roll
   TRUST: the socket listener's second argument (the server-supplied sender id) is the only identity. A request whose server id is
   missing is dropped. The reply is bound to the request id plus a nonce only the executor and the asking client saw, and counts only
   from a GM sender. No GM connected: the call fails at once with noGM (nothing is queued). */
import { bus } from "../sync-local.mjs";
import * as R from "./relay-pure.mjs";
import * as Store from "./store.mjs";
import * as Engine from "./engine.mjs";
import * as Sys from "./system-adapter.mjs";
import * as RW from "./rollwatch-pure.mjs";
import * as Gate from "./ui/dicegate.mjs";
import { t, rollTitle } from "./lang.mjs";

const MOD = Store.MOD;
const CHANNEL = `module.${MOD}`;
let started = false, seq = 0;
const pending = new Map(), seen = new Map(), gate = new R.Gate();
const modVersion = () => String(game.modules.get(MOD)?.version ?? "");

/** Run `req` ({ op, ... }) for a combat: here when this client is the executor, otherwise through the socket. Resolves to an envelope, never rejects. */
export async function request(combatId, req) {
  try {
    if (Store.iAmExecutor()) return R.wireEnv(await Engine.exec(game.user, combatId, req, { via: "local" }));
    if (!game.users.activeGM) return R.bad("noGM");                                        // nothing is queued (spec 12.1)
    const combat = Store.combatOf(combatId);
    if (!combat) return R.bad("gone");
    return await send(req, combat);
  } catch (err) { console.warn(`${MOD} | tactics relay`, err); return R.bad("internal"); }
}
function send(req, combat) {
  return new Promise((resolve) => {
    const id = `${++seq}${Math.random().toString(36).slice(2, 6)}`;
    const nonce = Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
    let staleTimer = 0;
    const done = (env) => { clearTimeout(timer); clearTimeout(staleTimer); pending.delete(id); resolve(env); };
    let timer = setTimeout(() => done(R.bad("noGM", { reason: "timeout" })), R.LIMITS.timeout);
    // a "stale" answer (an older GM tab) is final only when no better one arrives within a moment
    pending.set(id, { nonce, fn: (env, stale) => { if (stale) staleTimer ||= setTimeout(() => done(env), R.LIMITS.staleWait); else done(env); },
      working: () => { clearTimeout(timer); timer = setTimeout(() => done(R.bad("noGM", { reason: "timeout" })), R.LIMITS.working); } });      // S081: the executor took it: wait for the work, not for a GM
    const msg = R.makeRequest({ id, nonce, mod: modVersion(), combat: combat.id, rev: Store.stateOf(combat)?.rev, req });
    try { game.socket.emit(CHANNEL, msg, { recipients: [game.users.activeGM.id] }); } catch { done(R.bad("relay")); }
  });
}
const userOf = (id) => { const u = game.users.get(id); return u ? { id: u.id, staff: Store.isStaff(u) } : null; };
/* One incoming tcreq on the executor: admitted by relay-pure (trust, protocol, whitelist, limits), run, answered. -> the envelope (tests) */
async function onRequest(msg, senderId) {
  if (!Store.iAmExecutor()) return null;
  const a = R.admit(msg, { senderId: typeof senderId === "string" && game.users.has(senderId) ? senderId : null, user: userOf, hasCombat: (id) => id.length <= 64 && !!Store.combatOf(id), gate, now: Date.now(), seen });
  let env = a.env;
  if (a.ok) {
    if (a.to) try { game.socket.emit(CHANNEL, R.makeWorking({ id: msg.id, n: msg.n, to: a.to }), { recipients: [a.to] }); } catch { /* the requester waits the short time */ }      // S081
    try { env = await Engine.exec(game.users.get(a.user.id), msg.combat, a.req, { rid: a.rid, via: "relay" }); } catch { env = R.bad("internal"); } finally { gate.release(a.user.id, a.user.staff, R.isRead(a.req)); }
  }
  /* hunt-r3: a duplicate (another tab of this GM won the claim, or already ran this request id) is not answered: the tab that ran it answers;
     an early "dup" would settle the asker's request with nothing and drop the real envelope (a refusal, a prompt). The working timer covers a lost winner. */
  if (!a.to || !env || env.dup) return env ?? null;
  const res = { k: R.KIND.res, id: msg.id, n: msg.n, to: a.to, env: R.wireEnv(env) };
  try { game.socket.emit(CHANNEL, res, { recipients: [a.to] }); } catch { /* the requester times out */ }
  return res.env;
}
function onRoll(msg, senderId) {
  if (!game.users.get(senderId)?.isGM || !Array.isArray(msg.to) || !msg.to.includes(game.user.id) || !msg.req || typeof msg.req.rid !== "string") return;
  /* one throw per request, even if it is sent twice (Sys.rollNow keeps the ids this client threw); D120: the executor's roll watch sends
     the same request again (`again`) when no answer reached it: then this client throws once more (Sys.rollNow force: not within
     ROLL_RETRY_MS of its last throw), its first throw lost. H3-1: the relay keeps no memo of its own any more (it dropped a request whose
     bare id it had seen in an earlier fight; a throw that failed to open was never tried again): rollNow's is the one, and its key is
     the combat and the request id, which carries the fight's tag. */
  const again = Number.isInteger(msg.again) && msg.again > 0;
  /* U2: several players own the character: the first of them at the table throws at once, the others keep the dock's "Roll" */
  if (msg.to.find((u) => game.users.get(u)?.active) !== game.user.id) return;
  /* D122: a copy of a request that came late, whose answer is in the chat already, is not thrown again (rollwatch-pure.answered) */
  if (again && RW.answered((game.messages?.contents ?? []).slice(-200), msg.req, msg.to, Sys.tacticsOf)) return;
  // the engine's breakdown is only a display: the executor reads the dice from the chat message and checks its author against the request
  const req = { ...msg.req, label: rollTitle(msg.req.key, typeof msg.req.labelSrc === "string" ? msg.req.labelSrc.slice(0, 80) : msg.req.label) };      // D105: titled in the ROLLER's language
  /* ANSC (UXB-7 / U10-9): a roll asked while the 3D dice of another roll still roll on this client (the injury of the one that roll
     put down) is thrown when they have landed: its own dice and card would tell the result first (ui/dicegate.mjs; at once without 3D dice) */
  /* hunt-r3: a user at the table in two tabs or on two devices gets this request in each: one throw only. Tabs of one browser share a
     short lock; a hidden tab (a phone in the pocket) waits a moment and throws only when no other client of this user has answered */
  const lockKey = `${msg.req.combat ?? ""}|${msg.req.rid}|${again ? msg.again : 0}`;
  const go = () => { if (tabLock(lockKey)) Gate.after(() => Sys.rollNow(req, (s) => t(`ITAC.mod.${String(s).split(":")[0]}`, {}, String(s)), { force: again }).catch((err) => { console.warn(`${MOD} | tactics: roll dialog`, err); ui.notifications?.warn(t("ITAC.warn.rollDialog")); })); };
  if (globalThis.document?.visibilityState !== "hidden") return go();
  setTimeout(() => { try { if (!RW.answered((game.messages?.contents ?? []).slice(-200), msg.req, [game.user.id], Sys.tacticsOf)) go(); } catch (err) { console.warn(`${MOD} | tactics: roll`, err); } }, HIDDEN_WAIT);
}
const HIDDEN_WAIT = 1500, LOCK_KEY = `${MOD}.tcroll`;
/* -> true: this tab may throw the roll `k`; false: another tab of this browser took it within the last minute */
function tabLock(k) {
  try {
    const now = Date.now(), held = JSON.parse(window.localStorage.getItem(LOCK_KEY) || "{}");
    for (const [x, at] of Object.entries(held)) if (!(now - Number(at) < 60000)) delete held[x];
    if (held[k]) return false;
    held[k] = now; window.localStorage.setItem(LOCK_KEY, JSON.stringify(held));
    return true;
  } catch { return true; }
}
function onMessage(msg, senderId) {
  try {
    if (!msg || typeof msg !== "object") return;
    if (msg.k === R.KIND.req) onRequest(msg, senderId).catch((err) => console.warn(`${MOD} | tactics relay`, err));
    else if (msg.k === R.KIND.res) { const r = R.acceptReply(msg, { me: game.user.id, pending, senderIsGM: game.users.get(senderId)?.isGM === true }); if (r) pending.get(r.id)?.fn(r.env, r.stale); }
    else if (msg.k === R.KIND.wip) { const id = R.acceptWorking(msg, { me: game.user.id, pending, senderIsGM: game.users.get(senderId)?.isGM === true }); if (id) pending.get(id)?.working?.(); }
    else if (msg.k === R.KIND.ev) { if (game.users.get(senderId)?.isGM === true && msg.ev && typeof msg.ev === "object") Hooks.callAll(Store.HOOK, msg.ev); }
    else if (msg.k === R.KIND.roll) onRoll(msg, senderId);
  } catch (err) { console.warn(`${MOD} | tactics relay listener`, err); }
}

export function start() {
  if (started) return;
  started = true;
  bus.on(onMessage);      // cleanup C6 (IPU-7): the module's one socket listener (sync-local.mjs)
}
export const isStarted = () => started;
/** Test helper (executor only, as in the session relay): run a request exactly as if `userId` had sent it through the relay: the same
    admission (trust, whitelist, limits), no transport. meta = { id?, proto?, senderId? (null: no server id) } */
export async function _runAs(userId, combatId, req, meta = {}) {
  if (!Store.iAmExecutor()) return R.bad("noGM");
  const env = await onRequest({ k: R.KIND.req, id: meta.id ?? req?.id ?? `as${++seq}`, n: "local", proto: meta.proto ?? R.PROTO, mod: modVersion(), combat: combatId, req }, "senderId" in meta ? meta.senderId : userId);
  return env ?? R.bad("untrusted");
}
/** Test helper: forget the rate counters. */
export const _resetLimits = () => { gate.times.clear(); gate.flying.clear(); gate.reads.clear(); seen.clear(); };
