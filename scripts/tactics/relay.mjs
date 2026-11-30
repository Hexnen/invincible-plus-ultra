/* Tactical combat: RELAY, the Foundry half (spec section 12.1). Decisions live in relay-pure.mjs; this file moves messages.
   A client that is not the executor (a player, an assistant, a second GM user, a second tab of the GM) asks the executor to run a request.
   Stage 3 of the sync migration (Data/dev-shared/sync-primitives.md §12): the request is a moinen-sync S3 rpc ("invincible-plus-ultra.tactics",
   a Foundry user query to the active GM, answered by that GM's ACTING page only); the old tcreq / tcres / tcwip messages are gone, and
   with them the lead lease's "busy / working" signals. ALL CLIENTS MUST RUN THE SAME VERSION of the module (an old client neither asks nor
   answers this way). What stays on the module channel (sync-local bus):
     tcev    to everyone               one public event of a fight (spec 16), re-told on the hook "invincible-plus-ultra.tactics"
     tcroll  to a roller's client      the executor asks it to open the roll dialog for an engine roll (thrown by that user's ACTING page)
   TRUST: the identity of an asker is the query's sender (the server's word, Foundry's #handleUserQuery) and nothing else; relay-pure.admit
   checks protocol, whitelist and limits as before. A request whose executor page crashed mid-way answers "interrupted" (it may or may not
   have run: never twice, library D17 / D31) instead of waiting for the old 120 s; no GM connected: noGM at once (nothing is queued). */
import { bus, rpc, page } from "../sync-local.mjs";
import * as R from "./relay-pure.mjs";
import * as Store from "./store.mjs";
import * as Engine from "./engine.mjs";
import * as Sys from "./system-adapter.mjs";
import * as RW from "./rollwatch-pure.mjs";
import * as Gate from "./ui/dicegate.mjs";
import { t, rollTitle } from "./lang.mjs";

const MOD = Store.MOD;
const RPC = "tactics";
let started = false, seq = 0;
const seen = new Map(), gate = new R.Gate();
const modVersion = () => String(game.modules.get(MOD)?.version ?? "");

/** an rpc failure (a moinen-sync code) -> the envelope a caller has always got */
export function failEnv(code) {
  if (code === "noWriter" || code === "notWriter" || code === "writerGone") return R.bad("noGM");
  if (code === "timeout") return R.bad("noGM", { reason: "timeout" });
  if (code === "notPermitted") return R.bad("untrusted");
  if (code === "interrupted" || code === "otherTab") return R.bad("interrupted");
  return R.bad("relay");
}
/** Run `req` ({ op, ... }) for a combat: here when this page is the executor, otherwise through the rpc. Resolves to an envelope, never rejects. */
export async function request(combatId, req) {
  try {
    if (Store.iAmExecutor()) return R.wireEnv(await Engine.exec(game.user, combatId, req, { via: "local" }));
    if (!game.users.activeGM) return R.bad("noGM");                                        // nothing is queued (spec 12.1)
    const combat = Store.combatOf(combatId);
    if (!combat) return R.bad("gone");
    return await send(req, combat);
  } catch (err) { console.warn(`${MOD} | tactics relay`, err); return R.bad("internal"); }
}
async function send(req, combat) {
  /* the timeout is the old "working" one (S081): a long animated move or a busy queue is not "no GM"; a dead executor page is told
     by the library long before it (D17 / D31: "interrupted") */
  try { handler(); return R.wireEnv(await rpc.ask(RPC, { proto: R.PROTO, mod: modVersion(), combat: combat.id, rev: Store.stateOf(combat)?.rev, req }, { role: RPC, timeout: R.LIMITS.working })); }
  catch (err) { return failEnv(rpc.code(err)); }
}
const userOf = (id) => { const u = game.users.get(id); return u ? { id: u.id, staff: Store.isStaff(u) } : null; };
/* One request on the executor: admitted by relay-pure (trust, protocol, whitelist, limits), run. -> the wire envelope */
async function onRequest(msg, senderId) {
  if (!Store.iAmExecutor()) return R.bad("noGM");
  const a = R.admit(msg, { senderId: typeof senderId === "string" && game.users.has(senderId) ? senderId : null, user: userOf, hasCombat: (id) => id.length <= 64 && !!Store.combatOf(id), gate, now: Date.now(), seen });
  let env = a.env;
  if (a.ok) {
    try { env = await Engine.exec(game.users.get(a.user.id), msg.combat, a.req, { rid: a.rid, via: "relay" }); } catch { env = R.bad("internal"); } finally { gate.release(a.user.id, a.user.staff, R.isRead(a.req)); }
  }
  return R.wireEnv(env ?? R.bad("untrusted"));
}
/* the rpc handler (every client registers it; the library runs it on the active GM's acting page only, once per request id). Not
   idempotent: a request carries out effects on documents while it runs. queue: false: the engine keeps its own two-lane queue
   (staff before players, Store.queue) and the fence before its write */
const onQuery = (data, { sender, requestId }) => onRequest({ k: R.KIND.req, id: String(requestId ?? "").slice(0, 24), proto: data?.proto, mod: data?.mod, combat: data?.combat, rev: data?.rev, req: data?.req }, sender?.id ?? null);
let handled = false;
/* the library asks only by a name it has a handler for (on this client too): registered at start, or by the first request before it */
const handler = () => { if (!handled) { handled = true; rpc.handle(RPC, onQuery, { role: RPC, queue: false, idempotent: false }); } };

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
  /* stage 3: a user at the table in two tabs or on two devices gets this request in each: the user's ACTING page throws it (moinen-sync S1,
     page.acting(); the old localStorage lock and the hidden tab's wait are gone) */
  page.acting().then((mine) => { if (mine) Gate.after(() => Sys.rollNow(req, (s) => t(`ITAC.mod.${String(s).split(":")[0]}`, {}, String(s)), { force: again }).catch((err) => { console.warn(`${MOD} | tactics: roll dialog`, err); ui.notifications?.warn(t("ITAC.warn.rollDialog")); })); }).catch((err) => console.warn(`${MOD} | tactics: roll`, err));
}
function onMessage(msg, senderId) {
  try {
    if (!msg || typeof msg !== "object") return;
    if (msg.k === R.KIND.ev) { if (game.users.get(senderId)?.isGM === true && msg.ev && typeof msg.ev === "object") Hooks.callAll(Store.HOOK, msg.ev); }
    else if (msg.k === R.KIND.roll) onRoll(msg, senderId);
  } catch (err) { console.warn(`${MOD} | tactics relay listener`, err); }
}

export function start() {
  if (started) return;
  started = true;
  handler();      // stage 3 (IPU-6): the request is a user query
  bus.on(onMessage);      // cleanup C6 (IPU-7): the module's one socket listener (sync-local.mjs): tcev, tcroll
}
export const isStarted = () => started;
/** Test helper (executor only, as in the session relay): run a request exactly as if `userId` had sent it through the relay: the same
    admission (trust, whitelist, limits), no transport. meta = { id?, proto?, senderId? (null: no server id) } */
export async function _runAs(userId, combatId, req, meta = {}) {
  if (!Store.iAmExecutor()) return R.bad("noGM");
  return onRequest({ k: R.KIND.req, id: meta.id ?? req?.id ?? `as${++seq}`, proto: meta.proto ?? R.PROTO, mod: modVersion(), combat: combatId, req }, "senderId" in meta ? meta.senderId : userId);
}
/** Test helper: forget the rate counters. */
export const _resetLimits = () => { gate.times.clear(); gate.flying.clear(); gate.reads.clear(); seen.clear(); };
