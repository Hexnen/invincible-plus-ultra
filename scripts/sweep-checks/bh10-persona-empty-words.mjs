// node scripts/sweep-checks/bh10-persona-empty-words.mjs  (bughunt 10: clearing both personality words is not "the words must differ")
import { readFileSync } from "node:fs";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
// the live check while typing (the step needs a DOM, so its own expression is taken from the source and run)
const src = readFileSync(new URL("../chargen/steps/persona.mjs", import.meta.url), "utf8");
const expr = /const dup = ([^;\n]+);\s*\n\s*const note = root\.querySelector\("\[data-dup\]"\)/.exec(src)?.[1];
ck("the live check is found", !!expr);
const { normName } = await import("../chargen/rules.mjs");
const dup = new Function("words", "nm", `return !!(${expr});`);
ck("both fields empty: no error", !dup(["", ""], normName));
ck("one word: no error", !dup(["Brave", ""], normName) && !dup(["", "Brave"], normName));
ck("two different words: no error", !dup(["Brave", "Calm"], normName));
ck("the same word twice: error", dup(["Brave", " brave"], normName));
console.log(`bh10 persona empty words: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
