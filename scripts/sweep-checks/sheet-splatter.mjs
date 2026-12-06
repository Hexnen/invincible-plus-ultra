// node scripts/sweep-checks/sheet-splatter.mjs -- the sheet blood drawn with Splatter (scripts/sheet-splatter.mjs; the owner, 2026-12-06,
// Data/dev-shared/proposals/moinens-screen-effects.md decision 3): the pure parts (stains by Health, sizes, Splatter's colour order, the
// art's box, the placement that never covers ink) and source checks that our old sheet blood, wound flash, logo blood and sheet cracks
// are gone with their setting.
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

/* ---- the art's shape ---- */
const a8 = new Uint8Array(64); a8[0] = 255; a8[63] = 200; a8[10] = 10;
const m8 = S.maskFromAlpha(a8, 8);
ok(m8.pts.length === 2 && m8.pts[0][0] === -0.4375 && m8.pts[0][1] === -0.4375 && m8.pts[1][0] === 0.4375, "the shape is every inked cell of the alpha (a faint one is not), centred on the square");
const one = { n: 2, pts: [[0.25, -0.25]] };
const at = (turn, flip) => S.stainPoints(one, 0, 0, 100, turn, flip)[0].map((v) => Math.round(v) + 0);
ok(JSON.stringify(at(0, false)) === "[25,-25]" && JSON.stringify(at(90, false)) === "[25,25]" && JSON.stringify(at(180, false)) === "[-25,25]" && JSON.stringify(at(0, true)) === "[-25,-25]" && JSON.stringify(at(90, true)) === "[25,-25]",
  "a drop's place: mirrored first, then turned clockwise (as CSS draws rotate + scaleX(-1))");
ok(S.discMask().pts.every(([u, v]) => Math.hypot(u, v) <= 0.5), "the stand-in disc lies inside the square");
const art = here("../splatter/bloodsplats");
if (existsSync(art)) {
  const files = readdirSync(art).filter((f) => /^blood\d+\.svg$/.test(f));
  ok(files.length === S.ART_COUNT, `Splatter ships ${S.ART_COUNT} splats (found ${files.length})`);
}

/* ---- seeded stains ---- */
const p1 = S.slotPlan("Actor.abc", 2), p2 = S.slotPlan("Actor.abc", 2), p3 = S.slotPlan("Actor.xyz", 2);
ok(JSON.stringify(p1) === JSON.stringify(p2), "the same actor's stain is the same on every render and seat");
ok(JSON.stringify(p1) !== JSON.stringify(p3), "another actor's stains differ");
ok(p1.art >= 0 && p1.art < S.ART_COUNT && [0, 90, 180, 270].includes(p1.turn) && p1.f > 0.7 && p1.f <= 1, "art, quarter turn and size factor in range");
ok(p1.spots.length > 10 && p1.spots.every((s) => s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1), "spots lie on the window");

/* ---- placement never covers ink ---- */
{
  const W = 800, H = 700;
  /* a window full of text except a free strip at the left (0..160) and a free block bottom right */
  const rects = [{ x: 160, y: 0, w: 440, h: 700 }, { x: 600, y: 0, w: 200, h: 480 }];
  const plans = Array.from({ length: S.SLOTS }, (_, i) => S.slotPlan("Actor.page", i));
  const masks = plans.map((_, i) => { const n = 16, a = new Uint8Array(n * n); for (let k = 0; k < a.length; k++) a[k] = (k * 7 + i) % 5 === 0 ? 255 : 0; return S.maskFromAlpha(a, n); });
  const grid = S.inkGrid(W, H, rects);
  const placed = S.placeAll(grid, plans, masks);
  ok(grid.cells.every((c, k) => c === S.inkGrid(W, H, rects).cells[k]), "placing leaves the ink grid as it was");
  ok(placed.some(Boolean), "stains find the free parts of a busy window");
  const pts = placed.flatMap((p, i) => (p ? S.stainPoints(masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip) : []));
  ok(pts.length && pts.every(([x, y]) => !rects.some((r) => x >= r.x - 4 && x <= r.x + r.w + 4 && y >= r.y - 4 && y <= r.y + r.h + 4)), "no drop of any stain lands on ink (with its margin)");
  ok(placed.every((p, i) => !p || S.fits(grid, masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip) >= S.INSIDE), "every stain keeps most of its drops inside the window (fits() agrees with the placement)");
  ok(S.fits(S.inkGrid(W, H, []), masks[0], -500, -500, 100, 0, false) === 0 && S.fits(S.inkGrid(W, H, []), masks[0], 400, 350, 100, 0, false) === 1, "a stain off the window shows nothing, one in the middle of a free window all of it");
  ok(placed.every((p) => !p || p.cap >= S.SIZE.floor), "a stain is never smaller than the floor");
  const again = S.placeAll(S.inkGrid(W, H, rects), plans, masks);
  ok(JSON.stringify(again) === JSON.stringify(placed), "the same window places the same stains (they stay put over re-renders)");
  const full = S.placeAll(S.inkGrid(W, H, [{ x: -50, y: -50, w: 900, h: 800 }]), plans, masks);
  ok(full.every((p) => p === null), "a window that is all ink gets no stain at all");
}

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
/* «Mocniejsza»: more and bigger stains, on the frame and in the corners, never on text */
ok(S.SLOTS >= 12 && S.SIZE.max >= 340 && S.SIZE.min >= 120 && S.SIZE.floor >= 56, "stronger: at least 12 stains (was 8), sides 120-340 px (was 90-260)");
{
  let corner = 0, edge = 0, all = 0;
  for (let k = 0; k < 40; k++) for (const sp of S.slotPlan(`Actor.c${k}`, k % S.SLOTS).spots) {
    all++;
    const ex = Math.min(sp.x, 1 - sp.x) <= 0.13, ey = Math.min(sp.y, 1 - sp.y) <= 0.13;
    if (ex && ey) corner++;
    if (ex || ey) edge++;
  }
  ok(corner / all >= 0.3 && edge / all >= 0.85, `spots on the frame (${(edge / all).toFixed(2)}) and in its corners (${(corner / all).toFixed(2)})`);
  /* a sheet whose page fills the window but for a comic frame: the stains find the frame and its corners, bigger than before, none on ink */
  const W = 820, H = 720, rects = [{ x: 46, y: 52, w: 728, h: 622 }];
  const plans = Array.from({ length: S.SLOTS }, (_, i) => S.slotPlan(`Actor.frame${i}`, i));
  const masks = plans.map(() => S.discMask(24, 0.3));
  const grid = S.inkGrid(W, H, rects);
  const placed = S.placeAll(grid, plans, masks);
  const got = placed.filter(Boolean);
  ok(got.length >= S.SLOTS * 0.6, `most stains fit on the frame (${got.length} of ${S.SLOTS})`);
  ok(got.some((p) => Math.min(p.x, W - p.x) < 120 && Math.min(p.y, H - p.y) < 120), "at least one stain sits in a corner");
  const pts = placed.flatMap((p, i) => (p ? S.stainPoints(masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip) : []));
  ok(pts.every(([x, y]) => !rects.some((r) => x >= r.x - 4 && x <= r.x + r.w + 4 && y >= r.y - 4 && y <= r.y + r.h + 4)), "bigger stains still never land on ink");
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
ok(/base: leaksOil\(actor\) \? OIL : sGet\("bloodColor"\)/.test(src7) && /toggle\("isp-oil", leaksOil\(actor\)\)/.test(src7), "an oil sheet falls back to OIL and is marked .isp-oil");
ok(!/healthShare/.test(src7), "the sheet no longer uses the people-only healthShare");
ok(/\.isp-splats\.isp-oil > \.isp-splat > b/.test(css), "sheet-plus.css: the oil look");
ok(/getPercent: \(a\) => splatShare\(a\)/.test(rd("gore/splatter.mjs")), "the bridge's RSA percent and the sheet share one splatShare");

console.log(`sweep sheet-splatter: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
