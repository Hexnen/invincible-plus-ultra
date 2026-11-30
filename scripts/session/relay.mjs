/* End-of-session panel, phase S2: RELAY. A client that is not the active GM's writing page (a player, an assistant, a second GM user, a second tab of
   the GM) asks it to run a request.
   Stage 3 of the sync migration (Data/dev-shared/sync-primitives.md §12): the request is a moinen-sync S3 rpc ("invincible-plus-ultra.session", a Foundry
   user query answered by the active GM's ACTING page only); the old "ssreq" / "ssres" messages and their nonce are gone (the query answers the asker
   alone). ALL CLIENTS MUST RUN THE SAME VERSION of the module.
   TRUST: the query's sender is the server's word (Foundry's #handleUserQuery), the only identity the GM side believes.
   The executor (gm.mjs) does the real work: whitelist, ownership, rate limit, size cap, reducer. Protocol number: ops-pure.PROTO (an older GM page answers "stale").
   No GM connected: the call fails at once with noGM (no queue: a silently lost check is worse than a retry). Not idempotent (a session has no harmless
   action): a request whose GM page crashed mid-way answers "relay" (it may or may not have happened), never runs twice. */
import { rpc } from "../sync-local.mjs";
import * as OP from "./ops-pure.mjs";
import * as Store from "./store.mjs";
import * as GM from "./gm.mjs";

const MOD = Store.MOD;
const RPC = "session";
const TIMEOUT = 8000;
/* sweep S057: an award (or its undo) runs one serial write per hero on the GM side (actor update + session commit + 150 ms settle each, up to
   LIMITS.heroes heroes): far longer than 8 s on a remote server. Those two wait for their real answer; a request that truly got lost still ends. */
const LONG = new Set(["award", "undo"]);
export const timeoutFor = (req) => (req && LONG.has(req.cmd) ? 60000 : TIMEOUT);
let started = false;
const bad = (code, params = {}) => ({ ok: false, changed: false, error: { key: `IPL.Session.err.${code}`, code, params } });
const modVersion = () => String(game.modules.get(MOD)?.version ?? "");

/** Client side: run `req` ({act} or {cmd,args}) here when this page is the active GM's writing page, otherwise through the rpc. Resolves to an envelope, never rejects. */
export async function request(req) {
  if (Store.iAmActiveGM()) return GM.exec(game.user, req, { trusted: true, via: "local", noJitter: true });
  if (!game.users.activeGM) return bad("noGM");
  return send(req);
}
async function send(req) {
  try { handler(); return await rpc.ask(RPC, { req, proto: OP.PROTO, mod: modVersion() }, { role: RPC, timeout: timeoutFor(req) }); }
  catch (e) { const c = rpc.code(e); return bad(c === "noWriter" || c === "notWriter" ? "noGM" : "relay"); }      // timeout, a GM page that stopped mid-way (interrupted): relay
}
/* the GM side: only the active GM's acting page gets here (the library); the request id is the rpc's (one run per id) */
async function onAsk(data, { sender, requestId }) {
  const req = data?.req;
  const env = await GM.exec(sender, req && typeof req === "object" ? { ...req, id: String(requestId ?? "").slice(0, 24) } : req, { trusted: !!sender, via: "relay", proto: data?.proto, mod: data?.mod });
  if (env?.session) env.session = undefined;                                                          // the requester renders from the world setting; do not ship the whole session back
  return env;
}
let handled = false;
/* the library asks only by a name it has a handler for (on this client too): registered at start, or by the first request before it. queue: false:
   gm.mjs serialises its own writes, a long award must not hold up the others */
const handler = () => { if (!handled) { handled = true; rpc.handle(RPC, onAsk, { role: RPC, queue: false, idempotent: false }); } };

export function start() {
  if (started) return;
  started = true;
  handler();      // stage 3 (IPU-6): the request is a user query (sync-local rpc)
}
/** Test helper: run a request as another user on this (GM) client without any transport. meta.trusted defaults to true (as the server would say). */
export const _runAs = (userId, req, meta = {}) => GM.exec(game.users.get(userId), req, { trusted: true, via: "relay", noJitter: true, ...meta });
export const PROTO = OP.PROTO;
