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
  ok(placed.every((p, i) => !p || S.holds(S.fits(grid, masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip))), "every stain shows most of its drops and its core (fits() agrees with the placement)");
  const off = S.fits(S.inkGrid(W, H, []), masks[0], -500, -500, 100, 0, false), mid = S.fits(S.inkGrid(W, H, []), masks[0], 400, 350, 100, 0, false);
  ok(off.share === 0 && off.core === 0 && mid.share === 1 && mid.core === 1 && !S.holds(off) && S.holds(mid), "a stain off the window shows nothing, one in the middle of a free window all of it");
  const onInk = S.fits(grid, masks[0], 380, 350, 100, 0, false);
  ok(onInk.share === 0 && !S.holds(onInk), "a stain in the middle of the text shows nothing (the cut-out hides it) and is not placed there");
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
  /* decision 8 («Na kartę»): spots on the frame and its corners AND across the card */
  let corner = 0, edge = 0, card = 0, all = 0;
  for (let k = 0; k < 40; k++) for (const sp of S.slotPlan(`Actor.c${k}`, k % S.SLOTS).spots) {
    all++;
    const ex = Math.min(sp.x, 1 - sp.x) <= 0.13, ey = Math.min(sp.y, 1 - sp.y) <= 0.13;
    if (ex && ey) corner++;
    if (ex || ey) edge++;
    if (Math.min(sp.x, 1 - sp.x) >= 0.15 && Math.min(sp.y, 1 - sp.y) >= 0.15) card++;
  }
  ok(corner / all >= 0.15 && edge / all >= 0.3, `spots on the frame (${(edge / all).toFixed(2)}) and in its corners (${(corner / all).toFixed(2)})`);
  ok(card / all >= 0.35, `spots across the card, well inside the frame (${(card / all).toFixed(2)})`);
  /* a sheet whose page fills the window but for a comic frame: the stains find the frame and its corners, bigger than before */
  const W = 820, H = 720, rects = [{ x: 46, y: 52, w: 728, h: 622 }];
  const plans = Array.from({ length: S.SLOTS }, (_, i) => S.slotPlan(`Actor.frame${i}`, i));
  const masks = plans.map(() => S.discMask(24, 0.3));
  const grid = S.inkGrid(W, H, rects);
  const placed = S.placeAll(grid, plans, masks);
  const got = placed.filter(Boolean);
  ok(got.length >= S.SLOTS * 0.6, `most stains fit on the frame (${got.length} of ${S.SLOTS})`);
  ok(got.some((p) => Math.min(p.x, W - p.x) < 120 && Math.min(p.y, H - p.y) < 120), "at least one stain sits in a corner");
  ok(got.every((p, i) => S.holds(S.fits(grid, masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip))), "each shows most of its blood (the cut-out hides the rest)");
}

/* ---- decision 8 (the owner, 2026-12-06, «Na kartę»): onto the card, never over ink, growing with the wound ---- */
{
  /* the cut-out: no blood over any ink box or its margin, full blood away from ink, a soft edge between */
  const W = 300, H = 200, rects = [{ x: 40.5, y: 30.2, w: 61, h: 17 }, { x: 180, y: 120, w: 90, h: 40 }];
  const cut = S.cutMask(W, H, rects);
  ok(cut.cell === S.CUT.cell && cut.cols === Math.ceil(W / cut.cell) && cut.rows === Math.ceil(H / cut.cell) && cut.alpha.length === cut.cols * cut.rows, "the cut-out covers the window, one value per cell");
  let under = true, far = true, soft = false;
  for (let r = 0; r < cut.rows; r++) for (let c = 0; c < cut.cols; c++) {
    const x0 = c * cut.cell, y0 = r * cut.cell, x1 = x0 + cut.cell, y1 = y0 + cut.cell, a = cut.alpha[r * cut.cols + c];
    /* the cell's distance to the nearest ink box */
    const dist = Math.min(...rects.map((b) => Math.hypot(Math.max(0, b.x - x1, x0 - (b.x + b.w)), Math.max(0, b.y - y1, y0 - (b.y + b.h)))));
    if (dist < S.CUT.pad && a !== 0) under = false;      // (a cell that only touches the margin's edge is outside it)
    if (dist >= S.CUT.pad + S.CUT.rough + S.CUT.feather + 2 * cut.cell && a !== 255) far = false;
    if (a > 0 && a < 255) soft = true;
  }
  ok(under, "no blood over ink: the cut-out is 0 over every ink box and its margin");
  ok(far && soft, "full blood away from ink, a soft edge between");
  /* one more cell of the raster's bilinear scaling still stays outside the ink box itself */
  ok(S.CUT.pad >= cut.cell && S.CUT.pad >= 4, "the margin is wider than the raster's cell (scaling never bleeds blood onto ink)");
  const none = S.cutMask(50, 40, []);
  ok(none.alpha.every((a) => a === 255), "a window without ink keeps all its blood");
  const all = S.cutMask(50, 40, [{ x: -10, y: -10, w: 80, h: 70 }]);
  ok(all.alpha.every((a) => a === 0), "a window that is all ink shows no blood at all");

  /* the person sheet (live, 2026-12-06: its frame is narrow, every stain hit 60-117 px at the first wound and never grew): a narrow frame,
     a dense left column of fields with gaps and padding, and the right column one scrolling box (ink as a whole) */
  const PW = 920, PH = 680, ink = [{ x: 0, y: 0, w: PW, h: 36 }, { x: 446, y: 160, w: 390, h: 470 }, { x: 460, y: 95, w: 400, h: 50 }];
  for (let y = 100; y < 640; y += 62) for (const [x, w] of [[64, 150], [250, 160]]) ink.push({ x, y, w, h: 22 });
  for (let y = 380; y < 600; y += 140) for (let x = 50; x < 400; x += 128) ink.push({ x: x + 10, y: y + 8, w: 90, h: 56 });
  const plans = Array.from({ length: S.SLOTS }, (_, i) => S.slotPlan(`Actor.person${i}`, i));
  const masks = plans.map((_, i) => { const n = 32, a = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const d = Math.hypot(x - 15.5, y - 15.5); a[y * n + x] = d < 6 || (d < 15 && (x * 13 + y * 7 + i) % 9 === 0) ? 255 : 0; }
    return S.maskFromAlpha(a, n); });
  const grid = S.inkGrid(PW, PH, ink);
  const placed = S.placeAll(grid, plans, masks);
  const got = placed.filter(Boolean), caps = got.map((p) => p.cap).sort((a, b) => a - b);
  ok(got.length >= S.SLOTS * 0.75, `the person sheet places most stains (${got.length} of ${S.SLOTS})`);
  ok(caps[Math.floor(caps.length / 2)] >= 220, `... and they grow big when broken (median side ${caps[Math.floor(caps.length / 2)]} px; was 60-117 px on the frame alone)`);
  ok(got.filter((p) => p.x > 60 && p.x < PW - 60 && p.y > 60 && p.y < PH - 60).length >= 3, "... several of them on the card itself, not only on the frame");
  ok(placed.every((p, i) => !p || S.holds(S.fits(grid, masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip))), "... each shows most of its blood and its core");
  /* they grow with the wound: the side shown at a share is the art's side then (the layout caps it at the placed one) */
  const sideOf = (h) => got.reduce((a, p, k) => a + Math.min(p.cap, S.sideAt(h, plans[placed.indexOf(p)].f)), 0) / got.length;
  ok(sideOf(0.9) < sideOf(0.5) && sideOf(0.5) < sideOf(0), `... and grow with the wound (mean side ${Math.round(sideOf(0.9))} -> ${Math.round(sideOf(0.5))} -> ${Math.round(sideOf(0))} px)`);
  /* the hard rule against the shown picture: a drop that lands on ink is under the cut-out */
  const pcut = S.cutMask(PW, PH, ink);
  const shown = placed.flatMap((p, i) => (p ? S.stainPoints(masks[i], p.x, p.y, p.cap, plans[i].turn, plans[i].flip) : []))
    .filter(([x, y]) => x >= 0 && y >= 0 && x < PW && y < PH && pcut.alpha[Math.floor(y / pcut.cell) * pcut.cols + Math.floor(x / pcut.cell)] > 0);
  ok(shown.length > 0 && shown.every(([x, y]) => !ink.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)), "no shown drop of any stain lands on ink");
  /* a vehicle sheet (room to spare): not worse, its stains still reach their full size */
  const vink = [{ x: 0, y: 0, w: PW, h: 36 }, { x: 60, y: 100, w: 340, h: 240 }, { x: 460, y: 150, w: 370, h: 85 }];
  const vplans = Array.from({ length: S.SLOTS }, (_, i) => S.slotPlan(`Actor.vehicle${i}`, i));
  const vplaced = S.placeAll(S.inkGrid(PW, PH, vink), vplans, masks).filter(Boolean);
  ok(vplaced.length >= S.SLOTS * 0.75 && vplaced.filter((p, k) => p.cap >= 0.85 * S.sideAt(0, vplans[k]?.f ?? 1)).length >= vplaced.length / 2, `a roomy vehicle sheet still places big stains (${vplaced.length}, caps ${vplaced.map((p) => p.cap).join(" ")})`);
}
const src8 = rd("sheet-splatter.mjs");
ok(/cutLayer\(layer, cutMask\(w, h, rects\)\)/.test(src8) && /const grid = inkGrid\(w, h, rects\)/.test(src8), "the layout cuts the layer out round the same ink boxes it places by");
ok(/mask-repeat: no-repeat/.test(css) && /mask-position: 0 0/.test(css), "sheet-plus.css: the cut-out is drawn once, from the window's corner");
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
ok(/base: leaksOil\(actor\) \? OIL : sGet\("bloodColor"\)/.test(src7) && /toggle\("isp-oil", leaksOil\(actor\)\)/.test(src7), "an oil sheet falls back to OIL and is marked .isp-oil");
ok(!/healthShare/.test(src7), "the sheet no longer uses the people-only healthShare");
ok(/\.isp-splats\.isp-oil > \.isp-splat > b/.test(css), "sheet-plus.css: the oil look");
ok(/getPercent: \(a\) => splatShare\(a\)/.test(rd("gore/splatter.mjs")), "the bridge's RSA percent and the sheet share one splatShare");

console.log(`sweep sheet-splatter: ${n} checks, ${bad} failed`);
process.exit(bad ? 1 : 0);
