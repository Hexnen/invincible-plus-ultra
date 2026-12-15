// node scripts/sweep-checks/bh6-splash-accept.mjs  (bughunt 6, BH6-3: the Accept stress badge filters "others" by the roll's AUTHOR)
// updateChatMessage's userId is the user who UPDATED the message (who clicked Accept). A GM accepting a player's roll made the badge of the
// player's OWN roll count as "another's" on the player's seat (skipped when the table's "others" option is off) and the GM's seat play the
// stress of a roll that is not his. The standalone invincible-splash fixed this (7f25348); the merged copy kept the updater's id.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../splash/main.mjs"), "utf8");
const at = src.indexOf("hook('updateChatMessage'");
const body = at < 0 ? "" : src.slice(at, src.indexOf("\nhook(", at + 10));
ck("the update hook exists", at >= 0);
ck("no filter by the updater's id", !/userId\s*!==\s*game\.user\.id/.test(body));
ck("the filter reads the roll's author", /authorId\(message\)\s*!==\s*game\.user\.id\s*&&\s*!cs\('others'\)/.test(body));
// the helper itself: author, else the legacy user field
const def = /const authorId = \(m\) => ([^;]+);/.exec(src);
ck("authorId helper defined", !!def);
if (def) {
  const authorId = new Function("m", `return ${def[1]};`);
  ck("authorId: author", authorId({ author: { id: "P" }, user: { id: "X" } }) === "P");
  ck("authorId: legacy user", authorId({ user: { id: "U" } }) === "U");
  ck("authorId: none", authorId({}) == null);
}
console.log(`sweep bh6-splash-accept: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
