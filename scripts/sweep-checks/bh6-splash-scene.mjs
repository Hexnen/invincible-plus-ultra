// node scripts/sweep-checks/bh6-splash-scene.mjs  (bughunt 6, BH6-4: a roll's splash checks the scene again after its waits)
// The roll handler skipped a roll of another scene only when the roll arrived; it then waits for the dice (up to 12 s), the seats and, in a
// tactical fight, the verdict and the camera (up to ~22 s). A seat that the GM moved to another scene meanwhile played the old scene's roll on
// the new scene's screen. Now the same rule (sameScene) runs after the shared start and again right before playing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../splash/main.mjs"), "utf8");
const at = src.indexOf("hook('createChatMessage', async");
const body = at < 0 ? "" : src.slice(at, src.indexOf("\nhook(", at + 10));
const iBeat = body.indexOf("await Beat.start("), iPlay = body.indexOf("Stage.play(ev");
const after = body.slice(iBeat, iPlay);
ck("handler found", at >= 0 && iBeat > 0 && iPlay > iBeat);
ck("scene checked after the shared start (with outTwo)", /if \(!sameScene\(message\)\) \{ outTwo\(message\); return/.test(after));
const lastSleep = after.lastIndexOf("await Clock.sleepUntil(at);");
ck("scene checked after the last wait, before playing", lastSleep > 0 && /sameScene\(message\)/.test(after.slice(lastSleep)));
// the rule itself
const def = /function sameScene\(message\) \{ try \{ (const sid = [^}]+) \} catch/.exec(src);
ck("sameScene defined", !!def);
if (def) {
  const fn = new Function("message", "canvas", def[1]);
  ck("same scene plays", fn({ speaker: { scene: "A" } }, { scene: { id: "A" } }) === true);
  ck("another scene does not", fn({ speaker: { scene: "A" } }, { scene: { id: "B" } }) === false);
  ck("no scene on the roll plays", fn({ speaker: {} }, { scene: { id: "B" } }) === true);
}
console.log(`sweep bh6-splash-scene: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
