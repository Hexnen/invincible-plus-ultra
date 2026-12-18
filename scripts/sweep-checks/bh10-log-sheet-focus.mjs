// node scripts/sweep-checks/bh10-log-sheet-focus.mjs  (bughunt 10: a sheet re-render must not drop the focus out of the Log tab's view)
import { readFileSync } from "node:fs";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
// hero-tab needs a sheet and a DOM, so the two places are read from the source; the behaviour itself was checked live
const src = readFileSync(new URL("../log/ui/hero-tab.mjs", import.meta.url), "utf8");
ck("the focused control is taken before the part is replaced", /P\._preSyncPartState = function[\s\S]*?FOCUS\.set\(this, el\)/.test(src));
ck("it gets the focus back once the view is attached again", /view\.attach\(section\);[\s\S]*?held\.focus\(/.test(src));
console.log(`bh10 log sheet focus: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
