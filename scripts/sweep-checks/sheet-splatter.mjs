// node scripts/sweep-checks/sheet-splatter.mjs -- the sheet blood drawn with Splatter (scripts/sheet-splatter.mjs; the owner, 2026-12-06,
// Data/dev-shared/proposals/moinens-screen-effects.md decision 3): the pure parts (stains by Health, sizes, Splatter's colour order, the
// seeded spots over the window, the readable cap of decision 10: blood UNDER the text) and source checks that our old sheet blood, wound
// flash, logo blood and sheet cracks are gone with their setting.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import process from "node:process";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.error("FAIL", m); } };
const rd = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const here = (f) => new URL(`../../${f}`, import.meta.url);

const S = await import("../sheet-splatter.mjs");

/* ---- stains by Health ---- */
ok(S.shownSlots(1) === 0 && S.shownSlots(null) === 0 && S.shownSlots(undefined) === 0 && S.shownSlots(NaN) === 0, "full Health or no Health: no stain");
ok(S.shownSlots(0.95) === 1, "the first wound shows one stain");
ok(S.shownSlots(0.5) === S.SLOTS / 2 && S.shownSlots(0.01) === S.SLOTS && S.shownSlots(0) === S.SLOTS, "half Health: half the stains; broken: all of them");
let mono = true;
for (let h = 1; h >= 0; h -= 0.01) if (S.shownSlots(h - 0.01) < S.shownSlots(h)) mono = false;
ok(mono, "a lower Health never shows fewer stains");
ok(S.sideAt(0, 1) === S.SIZE.max && S.sideAt(1, 1) === S.SIZE.min && S.sideAt(0.5, 1) > S.SIZE.min && S.sideAt(0.5, 1) < S.SIZE.max, "a stain grows with the wound, largest when broken");

/* ---- Splatter's colour order (splatter 7.1.2 BloodSplatter.getBloodColor) ---- */
const sheet = { humanoid: "#a51414d8", undead: "#440707d8", ooze: "#f3900f" };
ok(S.pickColour({ flag: "#00ff0080", useSheet: true, sheet, types: ["undead"], base: "#111111" }).rgb === "#00ff00", "the token's own colour wins");
ok(Math.abs(S.pickColour({ flag: "#00ff0080" }).a - 128 / 255) < 1e-9, "its alpha is read from the colour");
ok(S.pickColour({ useSheet: true, sheet, types: ["undead"], base: "#111111" }).rgb === "#440707", "the Blood Sheet colour of the actor's creature type");
ok(S.pickColour({ useSheet: true, sheet, types: ["giant ooze"], base: "#111111" }).rgb === "#f3900f", "a sheet entry contained in a type");
ok(S.pickColour({ useSheet: false, sheet, types: ["undead"], base: "#111111" }).rgb === "#111111", "Blood Sheet off: the table's colour");
ok(S.pickColour({ useSheet: true, sheet, types: ["superhero"], base: "#222222cc" }).rgb === "#222222", "no matching type: the table's colour");
ok(S.pickColour({ base: "nonsense" }) === S.DEFAULT_COLOUR && S.pickColour({}) === S.DEFAULT_COLOUR, "an unreadable colour: Splatter's default");

/* ---- Splatter's art ---- */
const art = here("../splatter/bloodsplats");
if (existsSync(art)) {
  const files = readdirSync(art).filter((f) => /^blood\d+\.svg$/.test(f));
  ok(files.length === S.ART_COUNT, `Splatter ships ${S.ART_COUNT} splats (found ${files.length})`);
}

/* ---- seeded stains, spread over the whole window ---- */
const p1 = S.sheetPlans("Actor.abc"), p2 = S.sheetPlans("Actor.abc"), p3 = S.sheetPlans("Actor.xyz");
ok(JSON.stringify(p1) === JSON.stringify(p2), "the same actor's stains are the same on every render and seat");
ok(JSON.stringify(p1) !== JSON.stringify(p3), "another actor's stains differ");
ok(p1.length === S.SLOTS && S.SLOTS === S.GRID.cols * S.GRID.rows, "one stain per grid cell");
ok(p1.every((p) => p.art >= 0 && p.art < S.ART_COUNT && [0, 90, 180, 270].includes(p.turn) && p.f > 0.7 && p.f <= 1), "art, quarter turn and size factor in range");
ok(p1.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1), "spots lie on the window");
{
  const cells = (plans) => plans.map((p) => Math.min(S.GRID.rows - 1, Math.floor(p.y * S.GRID.rows)) * S.GRID.cols + Math.min(S.GRID.cols - 1, Math.floor(p.x * S.GRID.cols)));
  ok(new Set(cells(p1)).size === S.SLOTS, "each stain has its own cell (they spread, never pile up)");
  let differ = 0;
  for (let k = 0; k < 20; k++) if (cells(S.sheetPlans(`Actor.o${k}`))[0] !== cells(S.sheetPlans(`Actor.o${k + 1}`))[0]) differ++;
  ok(differ >= 10, `the first wound's cell differs between actors (${differ} of 20)`);
  /* the frame and its corners still get blood (decision 7), the card too (decision 8) */
  let corner = 0, edge = 0, card = 0, all = 0;
  for (let k = 0; k < 40; k++) for (const sp of S.sheetPlans(`Actor.c${k}`)) {
    all++;
    const ex = Math.min(sp.x, 1 - sp.x) <= 0.13, ey = Math.min(sp.y, 1 - sp.y) <= 0.13;
    if (ex && ey) corner++;
    if (ex || ey) edge++;
    if (Math.min(sp.x, 1 - sp.x) >= 0.15 && Math.min(sp.y, 1 - sp.y) >= 0.15) card++;
  }
  ok(corner / all >= 0.04 && edge / all >= 0.3, `spots on the frame (${(edge / all).toFixed(2)}) and in its corners (${(corner / all).toFixed(2)})`);
  ok(card / all >= 0.35, `spots across the card, well inside the frame (${(card / all).toFixed(2)})`);
}
{
  const p = { x: 0.25, y: 0.5, f: 1 }, b0 = S.stainBox(p, 0), b1 = S.stainBox(p, 0.9);
  ok(b0.side === S.SIZE.max && b0.left === `calc(25.000% - ${S.SIZE.max / 2}px)` && b0.top === `calc(50.000% - ${S.SIZE.max / 2}px)`, "a stain is centred on its spot, a fraction of the window (CSS follows a resized window)");
  ok(b1.side < b0.side && b1.left.startsWith("calc(25.000% -"), "it grows with the wound on the same spot");
}

/* ---- decision 10 (the owner, 2026-12-06, «Zezwól na wchodzenie krwi pod tekst»): under the text, which stays readable ---- */
ok(Math.abs(S.luminance([255, 255, 255]) - 1) < 1e-9 && S.luminance([0, 0, 0]) === 0, "luminance: white 1, black 0");
ok(S.darken("#a51414", 0.78) === "#811010" && S.darken("nonsense", 0.5) === "nonsense", "darken per channel");
for (const [rgb, a] of [["#a51414", 0.85], [S.darken("#a51414", S.BROKEN_DARK.blood), 0.85], ["#1c1b26", 0.85], ["#440707", 0.85], ["#000000", 1], ["#f3900f", 1]]) {
  const t = S.inkSafeAlpha(rgb, a);
  ok(t <= a && t > 0 && S.textContrast(rgb, t) >= S.CONTRAST - 1e-6, `${rgb} at ${a}: drawn at ${t.toFixed(3)}, black text on it ${S.textContrast(rgb, t).toFixed(2)}:1`);
}
ok(S.inkSafeAlpha("#f3900f", 1) === 1 && S.inkSafeAlpha("#ffaaaa", 0.6) === 0.6, "a light colour keeps its own strength");
ok(S.inkSafeAlpha("#a51414", 0.85) >= 0.7, `Splatter's default blood stays strong (${S.inkSafeAlpha("#a51414", 0.85).toFixed(3)})`);
ok(S.inkSafeAlpha("#1c1b26", 0.85) < S.inkSafeAlpha("#a51414", 0.85), "oil (near black) is drawn thinner than blood");
ok(S.CONTRAST >= 4.5, "the readable bar is WCAG 4.5:1");

/* ---- the old sheet blood, cracks, wound flash and logo blood are gone; the new area is wired ---- */
const mod = rd("module.js"), css = rd("../styles/sheet-plus.css");
ok(!/experimental|EXPERIMENTAL/.test(mod), "module.js: the experimental setting is gone");
const OLD = /isp-(wounded|bloody|bloody-heavy|cracked|cracked-heavy|cracked-bar|shattered|staged|wound|hit|blood)(?![\w-])/.source;
ok(!new RegExp(`["'.\\s]${OLD}`).test(mod), "module.js: no blood stages, cracks, wound flash, shake or logo blood");
ok(!new RegExp(`\\.${OLD}`).test(css), "sheet-plus.css: none of their styles (classes; the new layer's --isp-blood colour is not one)");
ok(!/assets\/(blood|cracks)\//.test(css) && !existsSync(here("assets/blood")) && !existsSync(here("assets/cracks")), "their art is gone");
ok(/isp-low/.test(mod) && /isp-loss/.test(mod) && /isp-landed/.test(mod), "kept: the bars' low pulse and loss flash, the cards' landing");
ok(/\.\/sheet-splatter\.mjs/.test(rd("loader.mjs")), "the loader starts the sheet blood");
ok(/M\("interface\.sheetBlood", "sheetSplatter"\)/.test(rd("table/defs.mjs")) && !/"experimental"/.test(rd("table/defs.mjs")), "the table window's row is the new option; the old one is gone");
ok(!/'experimental'/.test(rd("migrate-id.mjs")), "the old-id migration no longer waits for the removed option");
const src = rd("sheet-splatter.mjs");
ok(/from "\.\/gore\/splatter\.mjs"/.test(src) && !/function bodyHealth|function healthShare/.test(src), "Health comes from the Splatter adapter (one copy)");
ok(!/bloodsplats\/blood\d/.test(src) || /modules\/\$\{SPLATTER\}\/bloodsplats/.test(src), "the art is read from Splatter's own folder at run time");
ok(/scope: "world"/.test(src) && /default: true/.test(src), "a world option, on by default");
ok(!existsSync(here("assets/bloodsplats")) && !readdirSync(here("assets")).some((f) => /bloodsplat|^blood\d+\.svg$/.test(f)), "no Splatter art copied into this module");

/* ---- decision 7 (the owner, 2026-12-06): stronger, Splatter's client opt-outs, oil on vehicles ---- */
/* «Mocniejsza»: more and bigger stains, on the frame and in the corners (spots: above) */
ok(S.SLOTS >= 12 && S.SIZE.max >= 340 && S.SIZE.min >= 120, "stronger: at least 12 stains (was 8), sides 120-340 px (was 90-260)");

/* decision 10: the layer is multiplied under the text, nothing is cut out round ink, it never takes a click */
const layerRule = /\.invincible\.sheet\.actor > \.isp-splats \{([^}]*)\}/.exec(css)?.[1] ?? "";
ok(/mix-blend-mode: multiply/.test(layerRule), "sheet-plus.css: the layer is multiplied onto the sheet (dark text stays on top)");
ok(/pointer-events: none/.test(layerRule), "sheet-plus.css: the layer never takes a click");
ok(!/mask-image|mask-repeat|mask-position|mask-mode/.test(layerRule), "sheet-plus.css: no cut-out mask on the layer");
ok(!/\b(cutMask|cutLayer|inkRects|inkGrid|placeAll|fits|holds|maskFromAlpha|discMask|artMask|stainPoints|ResizeObserver)\b/.test(src), "no ink scan, cut-out or ink-avoiding placement left");
ok(/inkSafeAlpha\(rgb, /.test(src) && /--isp-blood-a/.test(src), "the layout draws the blood at its readable strength");
ok(!/isp-broken[^{]*\{[^}]*brightness/.test(css), "sheet-plus.css: broken darkens in the script (within the cap), not by a CSS brightness");
/* «Pozbądź się obrysy jasnego z krwi» (the owner, 2026-12-06): no pale keyline round a stain, for blood or oil (no outline at all) */
{
  const splatRules = [...css.matchAll(/([^{}]*\.isp-splats?[^{}]*)\{([^{}]*)\}/g)].filter(([, sel]) => !/@keyframes/.test(sel));
  ok(splatRules.length >= 4, `sheet-plus.css: the stain rules are found (${splatRules.length})`);
  ok(!/--isp-key/.test(css), "sheet-plus.css: the pale keyline colour (--isp-key) is gone");
  ok(splatRules.every(([, , body]) => !/drop-shadow|outline|-webkit-text-stroke/.test(body)), "sheet-plus.css: no stain, blood or oil, has a drop-shadow or outline (no pale rim, no outline at all)");
  ok(!/rgba?\(\s*2[4-5]\d\s*,\s*2[3-5]\d\s*,\s*2[0-5]\d/.test(splatRules.map(([, , b]) => b).join("\n")), "sheet-plus.css: no near-white colour in any stain rule");
}
/* «Tak, też znika»: Splatter's client options */
ok(JSON.stringify(S.CLIENT_OPTS) === JSON.stringify(["enableBloodsplatter", "enableTokenBlood"]), "the client options are Splatter's enableBloodsplatter and enableTokenBlood");
const opts = (o) => (k) => o[k];
ok(S.clientWants(opts({ enableBloodsplatter: true, enableTokenBlood: true })) && S.clientWants(opts({})), "both on (or unknown): sheet blood");
ok(!S.clientWants(opts({ enableBloodsplatter: false, enableTokenBlood: true })) && !S.clientWants(opts({ enableBloodsplatter: true, enableTokenBlood: false })), "either one off: no sheet blood on that screen");
const splatterMain = here("../splatter/scripts/main.js");
if (existsSync(splatterMain)) {
  const sm = readFileSync(splatterMain, "utf8");
  ok(S.CLIENT_OPTS.every((k) => new RegExp(`register\\("splatter", "${k}", \\{[^}]*scope: "client"`, "s").test(sm)), "Splatter registers both as client settings");
}
const src7 = rd("sheet-splatter.mjs");
ok(/export const enabled = \(\) => [^\n]*clientWants\(sGet\)/.test(src7), "enabled() asks Splatter's client options");
ok(/Hooks\.on\("clientSettingChanged", \(key\) => \{ if \(String\(key \?\? ""\)\.startsWith\(`\$\{SPLATTER\}\.`\)\) refreshAll\(\); \}\)/.test(src7), "a change of a Splatter client option re-lays every open sheet at once (clientSettingChanged)");
/* «Olej»: vehicles leak oil by their hull Health, with the bridge's own exports */
const G = await import("../gore/splatter.mjs");
const act = (type, value, max) => ({ type, system: { derived: { health: { value, max } } } });
ok(S.leaksOil(act("vehicle", 1, 2)) && !S.leaksOil(act("superhero", 1, 2)) && !S.leaksOil(act("challenge", 1, 2)) && !S.leaksOil(null), "a vehicle leaks oil (the bridge's OIL_TYPES), nothing else does");
ok(G.splatShare(act("vehicle", 3, 6)) === 0.5 && G.healthShare(act("vehicle", 3, 6)) === null, "the sheet follows the hull (splatShare); healthShare stays people-only");
ok(G.splatShare(act("superhero", 1, 4)) === 0.25 && G.splatShare(act("challenge", 1, 4)) === null, "a body by its Health, a challenge never");
ok(S.pickColour({ useSheet: true, sheet: { humanoid: "#a51414d8" }, types: ["vehicle"], base: G.OIL }).rgb === G.OIL.slice(0, 7), "no vehicle row in the Blood sheet: the bridge's OIL");
ok(S.pickColour({ useSheet: true, sheet: G.withOil({}), types: ["vehicle"], base: G.OIL }).rgb === G.OIL.slice(0, 7), "the seeded vehicle row: OIL");
ok(/import \{[^}]*\bsplatShare\b[^}]*\bOIL\b[^}]*\bOIL_TYPES\b[^}]*\} from "\.\/gore\/splatter\.mjs"/.test(src7) && !/#1c1b26/i.test(src7), "oil colour, types and share come from the bridge (no copy)");
ok(/base: leaksOil\(actor\) \? OIL : sGet\("bloodColor"\)/.test(src7) && /oil = leaksOil\(actor\)/.test(src7) && /toggle\("isp-oil", oil\)/.test(src7), "an oil sheet falls back to OIL and is marked .isp-oil");
ok(!/healthShare/.test(src7), "the sheet no longer uses the people-only healthShare");
ok(/\.isp-splats\.isp-oil > \.isp-splat > b/.test(css), "sheet-plus.css: the oil look");
ok(/getPercent: \(a\) => splatShare\(a\)/.test(rd("gore/splatter.mjs")), "the bridge's RSA percent and the sheet share one splatShare");

/* ---- blood reads RED on the blue comic frame (2026-12-06): a twin of every stain lies under everything, over the window's background ---- */
{
  const BLUE = [52, 101, 163], CYAN = [0, 150, 203];     // the frame's blues (--isp-blue, --isp-cyan)
  const redness = ([r, g, b]) => r - Math.max(g, b);
  for (const rgb of ["#a51414", S.darken("#a51414", S.BROKEN_DARK.blood)]) {
    const t = S.inkSafeAlpha(rgb, 0.85), c = [1, 3, 5].map((k) => parseInt(rgb.slice(k, k + 2), 16));
    for (const fr of [BLUE, CYAN]) {
      const before = S.overFrame(fr, rgb, t, 0), after = S.overFrame(fr, rgb, t);
      ok(redness(before) < 20 && redness(after) > 0.6 * redness(c), `${rgb} on the frame ${fr}: was ${before.map(Math.round)} (dark), now ${after.map(Math.round)} (red)`);
    }
    ok(S.overFrame(BLUE, rgb, t, 1).every((v, i) => Math.abs(v - c[i]) <= 1.5), `${rgb}: a fully laid under-copy comes out as the blood's own colour`);
  }
  const oil = G.OIL.slice(0, 7), to = S.inkSafeAlpha(oil, 0.85);
  ok(Math.max(...S.overFrame(BLUE, oil, to)) < 60, `oil stays dark oil on the frame (${S.overFrame(BLUE, oil, to).map(Math.round)})`);
  ok(S.underColour("#000000", 1) === "#000000" && S.underColour("nonsense", 0.5) === "nonsense" && S.underColour("#a51414", 0) === "#a51414", "underColour: black, unreadable and strength 0 are safe");
  const underRule = /\.invincible\.sheet\.actor > \.isp-splats\.isp-under \{([^}]*)\}/.exec(css)?.[1] ?? "";
  ok(/z-index: -2/.test(underRule) && /mix-blend-mode: normal/.test(underRule), "sheet-plus.css: the twin layer lies under the paper (bg-white is -1) and is not multiplied");
  ok(/"isp-splats isp-under"/.test(src7) && /underColour\(rgb, t\)/.test(src7) && /FRAME_ALPHA/.test(src7), "the layout builds the twin layer in underColour");
}

console.log(`sweep sheet-splatter: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
