import { fnSource } from "../check-src.mjs";      // IPU-0: the text of one function, wherever a file split puts it
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
// DOM code: asserted on source text
const fn = fnSource("module.js", "dmgPlay");      // IPU-0: the one function, wherever a split puts it
const cb = fn.match(/new win\.IntersectionObserver\(\(entries\) => \{([^\n]*?)\}, \{ threshold/)[1];
ok(/!started && !hp\.isConnected\) return finish\(\)/.test(cb), "S050 observer callback finishes a detached, never-started card");
ok(cb.indexOf("finish()") < cb.indexOf("start()"), "S050 detach check runs before start");
ok(/const finish = \(\) => \{[^}]*obs\?\.disconnect\(\);[^}]*DMG_STOP\.delete\(id\)/.test(fn), "S050 finish disconnects and deletes the entry");
console.log(`sweep c15: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
