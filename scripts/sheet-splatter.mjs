/* SHEET BLOOD WITH SPLATTER (the owner, 2026-12-06, Data/dev-shared/proposals/moinens-screen-effects.md decision 3: «nasze wywal z karty
   ... może użyjmy splatter rippera żeby dodać efekty krwi na karcie postaci»). Started from scripts/loader.mjs like the other areas.

   Splatter (theripper93, GPL-3.0) has no sheet feature of its own; this draws blood on an Invincible character sheet WITH Splatter's
   own splat art (modules/splatter/bloodsplats/blood0..25.svg, used from Splatter's folder at run time as CSS masks: nothing of it is
   copied into this module) in Splatter's blood colour for that actor (pickColour: Splatter's own order, read from its settings and from
   theripper93's System Abstraction's public API; nothing of either module is changed). Without Splatter active, or with the table's
   option off (GM, world: "sheetSplatter"), nothing at all; and nothing on the screen of a player who turned off one of Splatter's own
   client options, its blood splatter or its token blood (decision 7: «Tak, też znika»; live, as the option changes).

   - Who bleeds: what Splatter bleeds on the map (scripts/gore/splatter.mjs splatShare): the bodies by their Health, and a VEHICLE
     leaks OIL by its hull Health (decisions 6 and 7: «Olej»), in the oil colour of Splatter's Blood sheet row for vehicles (the bridge's
     OIL when that row or the sheet is off); not a challenge. Health is the system's derived.health, 0 = broken.
   - State (decision 7, «Mocniejsza»: bigger and more stains on the frame and corners): SLOTS stains per sheet; at a Health share h
     the first shownSlots(h) show (the first one at the first wound, all of them when broken) and each grows with the wound (sideAt),
     largest when broken.
   - Where (decision 8, «Na kartę»: the person sheet's frame is too narrow, its stains stayed small; they may go further ONTO the card,
     still never over text or inputs): never over anything the player reads. Each layout measures the sheet: every text, field, button,
     icon, picture, bar and every scrolling box (its content moves under a fixed stain), and the title bar, is INK. The whole blood layer
     is CUT OUT round the ink (cutMask: a mask with a hole over every ink box and its margin, feathered outward), so no drop of blood is ever
     drawn there, whatever the stain's size; a stain goes where most of its art's drops (the art's alpha, read once per splat) fall on free
     card (VISIBLE of them, CORE of its dense middle: the stain reads as a splash, not as specks round a text box), at one of its seeded
     spots (about a third on the window's comic frame and in its corners, the rest across the card: its padding, gaps and empty panel
     space), so a sheet keeps its stains over re-renders and the spot does not depend on the Health. A spot that does not fit is skipped.
     Quarter turns and mirrors only (the tested shape is the shown one).
   - Contrast (decision 8: dark red on the blue comic frame hardly read): each stain is drawn like inked art, a solid pale keyline then a
     dark one, so its edge reads on the frame's blue art as on the white card.
   - A drop of Health: the stains that appear land (a quick pop, wet and bright for a moment, then dry); when none appears, the newest one
     lands again. Healing fades stains out. Reduced motion or Foundry's photosensitive mode: a plain short fade, no pop, no brightening.
   Pure parts (no Foundry, no DOM) are exported for the node check scripts/sweep-checks/sheet-splatter.mjs. */
import { atPhase, setting } from "./sync-local.mjs";
import { MOD } from "./util.mjs";
import { reduced } from "./card-common.mjs";
import { splatShare, RSA_ID, OIL, OIL_TYPES } from "./gore/splatter.mjs";
import { rng } from "./gore/plan.mjs";

export const KEY = "sheetSplatter";
export const SPLATTER = "splatter";
export const ART_COUNT = 26;                                     // splatter 7.1.2: bloodsplats/blood0.svg .. blood25.svg
export const SLOTS = 12;
export const SIZE = Object.freeze({ min: 130, max: 360, floor: 60 });   // px, the side of a stain's square (its art fills about a third)
export const DEFAULT_COLOUR = Object.freeze({ rgb: "#a51414", a: 0.85 });   // Splatter's own default ("#a51414d8")
const CELL = 6;            // px of the ink grid
const SPOTS = 36;          // seeded spots tried per stain
const CORE_SHARE = 0.35;   // a splat's core: this share of its drops, the nearest to their centroid
const artPath = (i) => `modules/${SPLATTER}/bloodsplats/blood${i}.svg`;

const STR = {
  en: { name: "Blood on sheets (Splatter)", hint: "With the Splatter module active, character sheets bleed as Health drops, in Splatter's blood colour; vehicle sheets leak oil. Never over text. Nothing without Splatter, or for a player who turned off Splatter's blood splatter or token blood." },
  pl: { name: "Krew na kartach (Splatter)", hint: "Gdy moduł Splatter jest aktywny, karty postaci krwawią, gdy spada Zdrowie, w kolorze krwi ze Splattera; na kartach pojazdów zostają plamy oleju. Nigdy na tekście. Bez Splattera nic, także u gracza, który wyłączył w Splatterze rozbryzgi krwi lub krew na żetonie." }
};
const tr = (k) => STR[globalThis.game?.i18n?.lang === "pl" ? "pl" : "en"][k];

/* ---------------------------------------------------------------- pure */

/** how many stains a sheet shows at a Health share (0..1); none at full Health or without a share */
export function shownSlots(share) {
  if (typeof share !== "number" || !Number.isFinite(share) || share >= 1) return 0;
  return Math.min(SLOTS, Math.max(1, Math.ceil((1 - Math.max(0, share)) * SLOTS)));
}

/** a stain's wanted side (px) at a Health share; f = the stain's own size factor (0..1) */
export function sideAt(share, f) {
  const wound = 1 - Math.max(0, Math.min(1, Number.isFinite(share) ? share : 1));
  return Math.round(f * (SIZE.min + (SIZE.max - SIZE.min) * wound));
}

/** "#rrggbb" or "#rrggbbaa" -> {rgb, a}, else null (Splatter's ColorStringToHexAlpha, as a CSS colour) */
export function parseColour(s) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(s ?? "").trim());
  return m ? { rgb: `#${m[1].toLowerCase()}`, a: m[2] ? parseInt(m[2], 16) / 255 : 1 } : null;
}

/** Splatter's choice of an actor's blood colour (splatter 7.1.2 BloodSplatter.getBloodColor): the token's own colour; else, with the
    Blood Sheet on, the colour of the first sheet entry that is one of the actor's creature types, else one contained in a type; else the
    table's blood colour. */
export function pickColour({ flag, useSheet, sheet, types = [], base } = {}) {
  if (flag) return parseColour(flag) ?? parseColour(base) ?? DEFAULT_COLOUR;
  if (useSheet && sheet && typeof sheet === "object") {
    const keys = Object.keys(sheet);
    const key = keys.find((k) => types.includes(k)) ?? keys.find((k) => types.some((t) => String(t).includes(k)));
    if (key) return parseColour(sheet[key]) ?? DEFAULT_COLOUR;
  }
  return parseColour(base) ?? DEFAULT_COLOUR;
}

/** the art's SHAPE: the cells of an n x n alpha raster (Splatter's 288 px square drawn whole, as the CSS mask shows it) that hold ink
    (alpha > cut), as points [u, v] in -0.5..0.5 of the square. Its blob, its spray and every stray drop count, so a stain is tested drop
    by drop, not by its box (the art fills about a third of its square). */
export function maskFromAlpha(alpha, n, cut = 24) {
  const pts = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (alpha[y * n + x] > cut) pts.push([(x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5]);
  /* its CORE: the CORE_SHARE of the drops nearest their centroid (the splash's dense middle, wherever the art puts it) */
  const cx = pts.reduce((a, p) => a + p[0], 0) / (pts.length || 1), cy = pts.reduce((a, p) => a + p[1], 0) / (pts.length || 1);
  const d = pts.map(([u, v]) => Math.hypot(u - cx, v - cy)), lim = [...d].sort((a, b) => a - b)[Math.floor((pts.length - 1) * CORE_SHARE)] ?? 0;
  return { n, pts, core: Uint8Array.from(d, (v) => (v <= lim ? 1 : 0)) };
}
/** a stand-in shape while the art is unknown: a filled disc (the art always lies inside it) */
export function discMask(n = 24, r = 0.48) {
  const a = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) a[y * n + x] = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) <= r ? 255 : 0;
  return maskFromAlpha(a, n);
}

/** stain i of a sheet (seed = the actor's uuid): which art, its quarter turn and mirror, its size factor and its spots (fractions of the
    window; about a third on its edges, the comic frame round the page, a sixth of all in its corners, and the rest across the card,
    decision 8 «Na kartę»: its padding, the gaps between its boxes and the empty space in its panels) */
export function slotPlan(seed, i) {
  const r = rng(`${MOD}.sheetSplatter:${seed}:${i}`);
  const plan = { art: Math.floor(r() * ART_COUNT) % ART_COUNT, turn: Math.floor(r() * 4) * 90, flip: r() < 0.5, f: 0.72 + r() * 0.28, spots: [] };
  for (let k = 0; k < SPOTS; k++) {
    const t = r();
    if (t < 0.17) {      // a corner: near both of its edges
      const right = r() < 0.5, bottom = r() < 0.5, dx = 0.015 + r() * 0.11, dy = 0.015 + r() * 0.11;
      plan.spots.push({ x: right ? 1 - dx : dx, y: bottom ? 1 - dy : dy });
    } else if (t < 0.34) {
      const side = Math.floor(r() * 4) % 4, along = 0.04 + r() * 0.92, depth = r() * r() * 0.12;
      plan.spots.push(side === 0 ? { x: depth, y: along } : side === 1 ? { x: 1 - depth, y: along } : side === 2 ? { x: along, y: depth } : { x: along, y: 1 - depth });
    } else plan.spots.push({ x: 0.06 + r() * 0.88, y: 0.06 + r() * 0.88 });
  }
  return plan;
}

/** the ink grid of a window w x h px: rects {x, y, w, h} are ink (+ pad px around each) */
export function inkGrid(w, h, rects = [], pad = 4) {
  const cols = Math.max(1, Math.ceil(w / CELL)), rows = Math.max(1, Math.ceil(h / CELL));
  const grid = { w, h, cols, rows, cells: new Uint8Array(cols * rows) };
  for (const r of rects) addInk(grid, r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad);
  return grid;
}
function addInk(grid, x, y, w, h) {
  const c0 = Math.max(0, Math.floor(x / CELL)), c1 = Math.min(grid.cols - 1, Math.floor((x + w) / CELL));
  const r0 = Math.max(0, Math.floor(y / CELL)), r1 = Math.min(grid.rows - 1, Math.floor((y + h) / CELL));
  for (let r = r0; r <= r1; r++) if (c1 >= c0) grid.cells.fill(1, r * grid.cols + c0, r * grid.cols + c1 + 1);
}

/** px: the cut-out's raster cell, its hard margin round ink, its soft edge, and how far (0..rough) and how coarse (grain) that edge
    wanders, so a stain cut by a box ends in a ragged, thinning edge, not a ruled line */
export const CUT = Object.freeze({ cell: 2, pad: 4, feather: 8, rough: 9, grain: 11 });
/** a smooth value noise 0..1 at (x, y) px, `grain` px per lattice step (seeded hash, the same on every seat) */
function grainAt(x, y, grain) {
  const gx = x / grain, gy = y / grain, ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
  const hash = (a, b) => { let k = Math.imul(a, 374761393) + Math.imul(b, 668265263) | 0; k = Math.imul(k ^ (k >>> 13), 1274126177); return ((k ^ (k >>> 16)) >>> 0) / 4294967296; };
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * sx, bot = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * sx;
  return top + (bot - top) * sy;
}
/** the blood layer's cut-out (the hard rule: no blood over ink, whatever a stain's size): an alpha raster of the window, cell x cell px
    per value, 0 over every ink box and its pad margin, rising to 255 outward over a ragged edge (rough + feather px; it only ever widens
    the cut, never reaches into the margin). -> { cell, cols, rows, alpha } */
export function cutMask(w, h, rects = [], { cell = CUT.cell, pad = CUT.pad, feather = CUT.feather, rough = CUT.rough, grain = CUT.grain } = {}) {
  const cols = Math.max(1, Math.ceil(w / cell)), rows = Math.max(1, Math.ceil(h / cell));
  const BIG = 1e9, d = new Float64Array(cols * rows).fill(BIG);
  for (const r of rects) {
    const c0 = Math.max(0, Math.floor((r.x - pad) / cell)), c1 = Math.min(cols - 1, Math.floor((r.x + r.w + pad) / cell));
    const r0 = Math.max(0, Math.floor((r.y - pad) / cell)), r1 = Math.min(rows - 1, Math.floor((r.y + r.h + pad) / cell));
    for (let y = r0; y <= r1; y++) if (c1 >= c0) d.fill(0, y * cols + c0, y * cols + c1 + 1);
  }
  /* distance (in cells) to the nearest cut cell: two chamfer passes (1 straight, 1.4142 diagonal); it never under-measures by more than
     a few percent, so the soft edge stays outside the margin */
  const D = Math.SQRT2;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const k = y * cols + x;
    if (!d[k]) continue;
    if (x) d[k] = Math.min(d[k], d[k - 1] + 1);
    if (y) { d[k] = Math.min(d[k], d[k - cols] + 1); if (x) d[k] = Math.min(d[k], d[k - cols - 1] + D); if (x < cols - 1) d[k] = Math.min(d[k], d[k - cols + 1] + D); }
  }
  for (let y = rows - 1; y >= 0; y--) for (let x = cols - 1; x >= 0; x--) {
    const k = y * cols + x;
    if (!d[k]) continue;
    if (x < cols - 1) d[k] = Math.min(d[k], d[k + 1] + 1);
    if (y < rows - 1) { d[k] = Math.min(d[k], d[k + cols] + 1); if (x < cols - 1) d[k] = Math.min(d[k], d[k + cols + 1] + D); if (x) d[k] = Math.min(d[k], d[k + cols - 1] + D); }
  }
  const alpha = new Uint8Array(cols * rows);
  for (let k = 0; k < alpha.length; k++) {
    if (d[k] >= BIG) { alpha[k] = 255; continue; }
    const px = d[k] * cell - rough * grainAt((k % cols) * cell, Math.floor(k / cols) * cell, grain);
    alpha[k] = Math.max(0, Math.min(255, Math.round((255 * px) / Math.max(1, feather))));
  }
  return { cell, cols, rows, alpha };
}

/** the window px of each of a stain's ink points: centre (x, y), side s, mirrored first, then turned (CSS: transform after rotate) */
export function stainPoints(mask, x, y, s, turn, flip) {
  const k = ((turn % 360) + 360) % 360 / 90;
  return mask.pts.map(([u0, v]) => {
    let u = flip ? -u0 : u0, w = v;
    for (let i = 0; i < k; i++) [u, w] = [-w, u];      // 90 degrees clockwise on the screen
    return [x + u * s, y + w * s];
  });
}
export const VISIBLE = 0.6;     // a stain shows at least this share of its drops (inside the window, off ink: the cut-out hides the rest)
export const CORE = 0.85;       // ... and this share of its core, so it reads as one splash, not specks round a text box

/** how much of a stain shows: { share, core }, the shares of all its drops and of its core's drops that land inside the window and off
    ink (the cut-out hides a drop on ink, the window's edge one past it: the blood runs off the page). Placed by its size alone a stain
    would drift into the free space off the window, or onto busy text, and show only stray drops. */
export function fits(grid, mask, x, y, s, turn, flip) {
  const pts = stainPoints(mask, x, y, s, turn, flip);
  let seen = 0, core = 0, coreSeen = 0;
  pts.forEach(([px, py], k) => {
    const c = mask.core?.[k] ?? 0;
    core += c;
    if (px < 0 || py < 0 || px >= grid.w || py >= grid.h || grid.cells[Math.floor(py / CELL) * grid.cols + Math.floor(px / CELL)]) return;
    seen++;
    coreSeen += c;
  });
  return { share: pts.length ? seen / pts.length : 0, core: core ? coreSeen / core : pts.length ? seen / pts.length : 0 };
}
export const holds = (f) => f.share >= VISIBLE && f.core >= CORE;
function markStain(grid, mask, x, y, s, turn, flip) {
  for (const [px, py] of stainPoints(mask, x, y, s, turn, flip)) {
    const c = Math.floor(px / CELL), r = Math.floor(py / CELL);
    if (c >= 0 && r >= 0 && c < grid.cols && r < grid.rows) grid.cells[r * grid.cols + c] = 1;
  }
}

/** place every stain on the window (its ink in `grid`), in slot order: each takes the spot where the most blood shows (side x share
    shown) up to its broken-size side (it stops at the first spot that shows 90 % of that), and its own drops count as taken for the
    later ones (they spread over the sheet instead of piling up). -> per slot {x, y, cap} (centre px, largest side) or null. The spot does
    not depend on the Health, so a stain stays where it is while it grows. masks[i] = slot i's art shape. */
export function placeAll(base, plans, masks) {
  const grid = { ...base, cells: base.cells.slice() };      // the base grid stays ink only
  return plans.map((plan, i) => {
    const want = sideAt(0, plan.f), mask = masks[i] ?? discMask();
    let best = null;
    for (const spot of plan.spots) {
      const x = Math.round(spot.x * grid.w), y = Math.round(spot.y * grid.h);      // whole px: the tested spot is the placed one
      for (let s = want; s >= SIZE.floor; s = Math.floor(s * 0.88)) {
        if (best && s <= best.score) break;
        const f = fits(grid, mask, x, y, s, plan.turn, plan.flip);
        /* a stain shows smaller while the wound is light, and its drops then sit elsewhere: it must hold at its smallest and middle size too */
        const small = Math.min(s, sideAt(1 - 1 / SLOTS, plan.f)), mid = Math.round((s + small) / 2);
        if (holds(f) && holds(fits(grid, mask, x, y, small, plan.turn, plan.flip)) && holds(fits(grid, mask, x, y, mid, plan.turn, plan.flip))) { if (!best || s * f.share > best.score) best = { x, y, cap: s, score: s * f.share }; break; }
      }
      if (best && best.score >= want * 0.9) break;
    }
    if (best) markStain(grid, mask, best.x, best.y, best.cap, plan.turn, plan.flip);
    return best && { x: best.x, y: best.y, cap: best.cap };
  });
}

/* ---------------------------------------------------------------- Foundry */

const isSheet = (el) => !!el?.classList?.contains("invincible") && el.classList.contains("actor");
const splatterOn = () => { try { return !!game.modules.get(SPLATTER)?.active; } catch { return false; } };
const sGet = (k) => { try { return game.settings.get(SPLATTER, k); } catch { return undefined; } };
/** Splatter's own client options (splatter 7.1.2 main.js, scope "client"): a player who turned off its blood splatter or its token
    blood sees no sheet blood either (decision 7). `get(key)` reads one of Splatter's settings; unknown (undefined) counts as on. */
export const CLIENT_OPTS = Object.freeze(["enableBloodsplatter", "enableTokenBlood"]);
export const clientWants = (get) => CLIENT_OPTS.every((k) => get(k) !== false);
export const enabled = () => splatterOn() && setting(KEY, true) !== false && clientWants(sGet);
const photosensitive = () => { try { return game.settings.settings.has("core.photosensitiveMode") && !!game.settings.get("core", "photosensitiveMode"); } catch { return false; } };
const route = (p) => { try { return foundry.utils.getRoute(p); } catch { return `/${p}`; } };

/** an actor's creature types as Splatter reads them (RSA's public actor.getTypes; else the actor's own type) */
function creatureTypes(actor) {
  let types = [];
  try { const rsa = game.modules.get(RSA_ID); if (rsa?.active) types = rsa.API?.actor?.getTypes?.(actor) ?? []; } catch { types = []; }
  types = (Array.isArray(types) ? types : []).filter((t) => typeof t === "string" && t);
  return types.length ? types : [actor.type].filter(Boolean);
}
/** an actor that leaks oil (the bridge's OIL_TYPES: a vehicle) */
export const leaksOil = (actor) => !!actor && OIL_TYPES.includes(actor.type);
/** Splatter's colour for the actor; oil falls back to the bridge's OIL, not to Splatter's blood colour (its Blood sheet row, seeded with
    OIL by the bridge, or the token's own colour still win: what the GM set there is what the map shows) */
function colourOf(actor) {
  const tok = actor.token ?? actor.getActiveTokens?.(false, true)?.[0] ?? actor.prototypeToken;
  return pickColour({ flag: tok?.flags?.splatter?.bloodColor, useSheet: sGet("useBloodsheet") === true, sheet: sGet("BloodSheetData"),
    types: creatureTypes(actor), base: leaksOil(actor) ? OIL : sGet("bloodColor") });
}

const MASK_N = 64;
const MASKS = new Map();      // art index -> Promise<mask>: Splatter's svg drawn whole into a 64 x 64 canvas, its alpha read
function artMask(i) {
  if (!MASKS.has(i)) MASKS.set(i, new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement("canvas");
        cv.width = cv.height = MASK_N;
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, MASK_N, MASK_N);
        const px = ctx.getImageData(0, 0, MASK_N, MASK_N).data, alpha = new Uint8Array(MASK_N * MASK_N);
        for (let k = 0; k < alpha.length; k++) alpha[k] = px[k * 4 + 3];
        const m = maskFromAlpha(alpha, MASK_N);
        resolve(m.pts.length ? m : discMask());
      } catch { resolve(discMask()); }
    };
    img.onerror = () => resolve(discMask());
    img.src = route(artPath(i));
  }));
  return MASKS.get(i);
}

const CONTROLS = "input, textarea, select, button, img, svg, i, video, canvas, [contenteditable], prose-mirror, .bar";
const FREE = ".isp-splats, .isp-logo";      // our own layer; the logo is a picture, not something to read
const SCROLLERS = "section, div, ul, ol, form, article, fieldset, table, tbody";

/** every box of the window a player reads (rects in px from the window's padding box): text, fields, buttons, icons, pictures, bars, and
    every box that scrolls (its content moves under a stain that stays) */
function inkRects(win) {
  const b = win.getBoundingClientRect();
  const ox = b.left + win.clientLeft, oy = b.top + win.clientTop;
  const out = [];
  const add = (r) => { if (r.width > 0.5 && r.height > 0.5) out.push({ x: r.left - ox, y: r.top - oy, w: r.width, h: r.height }); };
  const doc = win.ownerDocument;
  const walker = doc.createTreeWalker(win, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (/\S/.test(n.nodeValue) && !n.parentElement?.closest(FREE) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const range = doc.createRange();
  const head = win.querySelector(":scope > .window-header");      // the title bar: its title and buttons, and dragging it
  if (head) add(head.getBoundingClientRect());
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { range.selectNodeContents(n); add(range.getBoundingClientRect()); }
  for (const el of win.querySelectorAll(CONTROLS)) if (!el.closest(FREE)) add(el.getBoundingClientRect());
  const view = doc.defaultView;
  /* text drawn by CSS (::before / ::after content: the vehicle sheet's empty weapons tab says "No weapons mounted..." that way): no text
     node to walk, so its box is estimated: a static block sits at the start (before) / after the last child (after) of its element's
     content box; any other kind counts the whole element */
  const px = (v) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : 0);
  for (const el of win.querySelectorAll("*")) {
    if (el.closest(FREE)) continue;
    for (const which of ["::before", "::after"]) {
      const cs = view.getComputedStyle(el, which);
      const text = /"([^"]*)"/.exec(cs.content)?.[1] ?? "";      // a quoted string ("none" / "normal": no pseudo; icon glyphs: no letters)
      if (!/[\p{L}\p{N}]/u.test(text) || cs.display === "none") continue;
      const r = el.getBoundingClientRect(), es = view.getComputedStyle(el);
      const w = px(cs.width), h = px(cs.height);
      if (cs.position !== "static" || !/^(block|flex|grid|flow-root|list-item|table)$/.test(cs.display) || !w || !h) { add(r); continue; }
      const left = r.left + el.clientLeft + px(es.paddingLeft) + px(cs.marginLeft);
      const last = which === "::after" ? el.lastElementChild : null;
      const top = (last ? last.getBoundingClientRect().bottom : r.top + el.clientTop + px(es.paddingTop)) + px(cs.marginTop);
      add({ left, top, width: w, height: h });
    }
  }
  for (const el of win.querySelectorAll(SCROLLERS)) {
    if (el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1) continue;
    if (el.closest(FREE)) continue;
    const st = view.getComputedStyle(el);
    if (/(auto|scroll)/.test(`${st.overflowY} ${st.overflowX}`)) add(el.getBoundingClientRect());
  }
  return out;
}

const STATE = new WeakMap();      // sheet element -> { share, n, plans, masks, layer, els, gen, fresh, timer, ro }
const SHEET_OF = new WeakMap();   // app -> its sheet element (for the close hook)

function stateOf(app, element) {
  SHEET_OF.set(app, element);
  let st = STATE.get(element);
  if (!st) {
    st = { share: null, n: 0, seed: null, plans: null, masks: null, layer: null, els: [], gen: 0, fresh: false, timer: 0, ro: null, app };
    STATE.set(element, st);
  }
  st.app = app;
  return st;
}

/** ask for a layout of a sheet soon (debounced); `drop`: Health just fell, the new stains land */
function schedule(element, st, { drop = false, wait = 60 } = {}) {
  st.fresh ||= drop;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => { layout(element, st).catch((err) => console.warn(`${MOD} | sheet blood`, err)); }, wait);
}

async function layout(element, st) {
  const gen = ++st.gen;
  const actor = st.app?.document;
  const share = actor ? splatShare(actor) : null;
  const n = enabled() && !element.classList.contains("minimized") ? shownSlots(share) : 0;
  const fresh = st.fresh;
  st.fresh = false;
  if (!n) { clear(st); st.n = 0; return; }
  const seed = actor.uuid;
  if (st.seed !== seed || !st.plans) {
    st.seed = seed;
    st.plans = Array.from({ length: SLOTS }, (_, i) => slotPlan(seed, i));
    st.masks = null;
  }
  st.masks ??= await Promise.all(st.plans.map((p) => artMask(p.art)));
  if (gen !== st.gen || !element.isConnected) return;      // a newer layout is on its way, or the sheet closed

  /* the layer covers the whole window (its margins round the page are where blood lands best), over the page, under nothing a
     player clicks (pointer-events: none) */
  if (!st.layer?.isConnected) {
    st.layer = element.ownerDocument.createElement("div");
    st.layer.className = "isp-splats";
    st.layer.setAttribute("aria-hidden", "true");
    st.els = [];
    element.append(st.layer);
  }
  const layer = st.layer;
  const w = element.clientWidth, h = element.clientHeight;
  const rects = inkRects(element);
  const grid = inkGrid(w, h, rects);
  const placed = placeAll(grid, st.plans, st.masks);
  cutLayer(layer, cutMask(w, h, rects));
  const c = colourOf(actor);
  layer.style.setProperty("--isp-blood", c.rgb);
  layer.style.setProperty("--isp-blood-a", String(Math.max(0.35, Math.min(1, c.a))));
  layer.classList.toggle("isp-calm", reduced(element) || photosensitive());
  layer.classList.toggle("isp-broken", share === 0);
  layer.classList.toggle("isp-oil", leaksOil(actor));

  const before = st.n;
  let landed = false;
  for (let i = 0; i < SLOTS; i++) {
    const plan = st.plans[i], spot = placed[i];
    let el = st.els[i];
    const show = i < n && !!spot;
    if (!el) {
      if (!show) continue;
      el = st.els[i] = element.ownerDocument.createElement("i");
      el.className = "isp-splat isp-gone";
      el.style.setProperty("--isp-art", `url("${route(artPath(plan.art))}")`);
      el.append(element.ownerDocument.createElement("b"));      // the blood itself (the <i> places and outlines it)
      if (plan.flip) el.classList.add("isp-flip");
      el.style.rotate = `${plan.turn}deg`;
      layer.append(el);
    }
    if (show) {
      let s = Math.min(spot.cap, sideAt(share, plan.f));
      /* smaller than its tested side, a stain's drops sit elsewhere: test the shown size too (a size that fails shrinks on) */
      while (s >= SIZE.floor && !holds(fits(grid, st.masks[i], spot.x, spot.y, s, plan.turn, plan.flip))) s = Math.floor(s * 0.9);
      if (s < SIZE.floor) { el.classList.add("isp-gone"); continue; }
      el.style.left = `${spot.x - s / 2}px`;
      el.style.top = `${spot.y - s / 2}px`;
      el.style.width = el.style.height = `${s}px`;
      if (fresh && i >= before) { land(el); landed = true; }
    }
    el.classList.toggle("isp-gone", !show);
  }
  if (fresh && !landed) {
    const last = st.els.slice(0, n).reverse().find((el) => el && !el.classList.contains("isp-gone"));
    if (last) land(last);
  }
  st.n = n;
  watch(element, st);
}

/** the layer's cut-out as its CSS mask (a PNG of the alpha raster, one px per cell, drawn at cell size: no blood over ink) */
function cutLayer(layer, cut) {
  const cv = layer.ownerDocument.createElement("canvas");
  cv.width = cut.cols;
  cv.height = cut.rows;
  const ctx = cv.getContext("2d"), img = ctx.createImageData(cut.cols, cut.rows);
  for (let k = 0; k < cut.alpha.length; k++) { img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = 255; img.data[k * 4 + 3] = cut.alpha[k]; }
  ctx.putImageData(img, 0, 0);
  const url = `url("${cv.toDataURL("image/png")}")`, size = `${cut.cols * cut.cell}px ${cut.rows * cut.cell}px`;
  for (const pre of ["", "-webkit-"]) {
    layer.style.setProperty(`${pre}mask-image`, url);
    layer.style.setProperty(`${pre}mask-size`, size);
  }
}

function land(el) {
  el.classList.remove("isp-fresh");
  void el.offsetWidth;      // restart the landing
  el.classList.add("isp-fresh");
  clearTimeout(el._ispFresh);
  el._ispFresh = setTimeout(() => el.classList.remove("isp-fresh"), 1600);
}

function clear(st) {
  for (const el of st.els) el?.classList.add("isp-gone");
}

/** re-lay the stains when the page's boxes change size (a tab switched, a card unfolded, the window resized). Only a real change of a
    box's size counts: (re)observing a box reports its size once, and the layout itself observes again, which must not loop. */
function watch(element, st) {
  const view = element.ownerDocument.defaultView;
  if (!st.ro && view.ResizeObserver) {
    const sizes = new WeakMap();
    st.ro = new view.ResizeObserver((entries) => {
      let changed = false;
      for (const e of entries) {
        const size = `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`;
        if (sizes.has(e.target) && sizes.get(e.target) !== size) changed = true;
        sizes.set(e.target, size);
      }
      if (changed) schedule(element, st, { wait: 120 });
    });
  }
  if (!st.ro) return;
  st.ro.disconnect();
  st.ro.observe(element);
  const page = element.querySelector(":scope > .window-content");
  if (!page) return;
  for (const el of page.children) st.ro.observe(el);
  for (const el of page.querySelectorAll("section.tab.active")) st.ro.observe(el);
}

function onRender(app, element) {
  try {
    if (!isSheet(element)) return;
    const st = stateOf(app, element);
    const share = app.document ? splatShare(app.document) : null;
    const drop = typeof st.share === "number" && typeof share === "number" && share < st.share;
    st.share = share;
    if (!enabled() && !st.els.length) return;
    schedule(element, st, { drop });
    if (element.dataset.ispSplatBound) return;
    element.dataset.ispSplatBound = "1";
    element.addEventListener("click", (ev) => { if (ev.target.closest?.("nav.sheet-tabs a[data-tab]")) schedule(element, st, { wait: 80 }); });
  } catch (err) { console.warn(`${MOD} | sheet blood`, err); }
}

/** every open actor sheet again (the table's option, one of Splatter's colours or one of its client options changed) */
function refreshAll() {
  try {
    for (const app of foundry.applications.instances.values()) {
      const el = app.element;
      if (!isSheet(el)) continue;
      schedule(el, stateOf(app, el), { wait: 30 });
    }
  } catch (err) { console.warn(`${MOD} | sheet blood`, err); }
}

function registerSettings() {
  try {
    if (game.settings.settings.has(`${MOD}.${KEY}`)) return;
    game.settings.register(MOD, KEY, { name: tr("name"), hint: tr("hint"), scope: "world", config: false, type: Boolean, default: true, onChange: refreshAll });
  } catch (err) { console.warn(`${MOD} | sheet blood setting`, err); }
}

let started = false;
export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);
  run("init", registerSettings);
  Hooks.on("renderApplicationV2", onRender);
  Hooks.on("closeApplicationV2", (app) => {      // (the window's element is gone by then: the sheet's state is found by its app)
    const el = SHEET_OF.get(app);
    const st = el ? STATE.get(el) : null;
    if (!st) return;
    clearTimeout(st.timer);
    st.ro?.disconnect();
    STATE.delete(el);
    SHEET_OF.delete(app);
  });
  const onSetting = (s) => { if (String(s?.key ?? "").startsWith(`${SPLATTER}.`)) refreshAll(); };
  Hooks.on("updateSetting", onSetting);
  Hooks.on("createSetting", onSetting);
  /* Splatter's client options are not Setting documents: Foundry calls clientSettingChanged (key, value) for them */
  Hooks.on("clientSettingChanged", (key) => { if (String(key ?? "").startsWith(`${SPLATTER}.`)) refreshAll(); });
}
