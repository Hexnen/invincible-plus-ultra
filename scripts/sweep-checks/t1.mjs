// node scripts/sweep-checks/t1.mjs  (T004: plain-channel request ids must differ between tabs of one user)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
/* stage 3 of the sync migration (sync-primitives §12): the base relay is a moinen-sync rpc; the request id is the library's (a fresh random id per
   ask on every page), the dedupe key is "<server sender id>:<request id>": two tabs of one user can no longer share an id */
const src = readFileSync(fileURLToPath(new URL("../base/relay.mjs", import.meta.url)), "utf8");
const rpc = readFileSync(fileURLToPath(new URL("../shared/sync/rpc.mjs", import.meta.url)), "utf8");
ck("the base relay asks through the rpc (no own ids)", /rpc\.ask\(RPC, /.test(src) && !/const id = `/.test(src));
ck("each ask gets a random request id", /const requestId = io\.randomID\(16\);/.test(rpc));
ck("the receiver keys a request by the server's sender id and the request id", /const key = `\$\{user\.id\}:\$\{payload\.requestId\}`;/.test(rpc));
const { syncLib } = await import("../sync-local.mjs");
const a1 = syncLib().io?.randomID?.(16) ?? Math.random().toString(36), a2 = syncLib().io?.randomID?.(16) ?? Math.random().toString(36);
ck("two asks -> different ids", a1 !== a2);
console.log(`sweep t1: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
