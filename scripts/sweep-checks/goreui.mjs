// node scripts/sweep-checks/goreui.mjs  (GOREUI, 2026-11-16. A blind review of tag tactics-integrated-161 found, live: D6 the screen
// cracks are thin lines in one corner lying over the toolbar's and the sidebar's icons and, at level 3, over a panel's header, and
// level 3 is not visibly bigger than level 2; D10 blood lies over the zone badges and a map pin, and at a far zoom (0.2) one
// knock-down's blood spans about three token widths.)
// The rule: no effect of the glass hides what a seat reads (interface, map pins, zone badges, tokens); blood keeps a sensible size
// beside its token at every zoom. (D6 was about the screen cracks; they went on 2026-12-06, owner decision 1 in
// dev-shared/proposals/moinens-screen-effects.md, so their levels, corners and pane are no longer checked here: sweep-checks/gore.mjs
// checks them ABSENT.)
// Pure (scripts/gore/plan.mjs, raster.mjs):
//   MARKS   a splash handed a zone badge and a pin as keep-outs lays no pixel on them through its whole life (before: it does);
//   FAR     a knock-down beside a one-square token at zooms 0.1 .. 2: the body never wider than the token's cap, the ink within a few
//           token widths and a few token areas at every zoom (tag 161's numbers printed beside), still a splash with drops at 0.2;
//           a token at FAR.from of the short side and up, or no token, is drawn exactly as before (pinned fingerprint);
//   UI      (runtime) every control of the page is cut out of the blood's pane by its own box (the interface is partly see-through,
//           so a blot UNDER a faded icon is still a blot over it); the boxes are read, never hit-tested.
// Runtime on a fake Foundry (scripts/gore/main.mjs): the markers a seat draws (the map's zone badges by who sees them, note pins) are
// read into its view; a splash beside a badge keeps off it and the glass is cut round it and round a control of the interface;
// api.debug({ marks: false }) is the behaviour before.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };
const dir = dirname(fileURLToPath(import.meta.url)), root = join(dir, "..");
const P = await import("../gore/plan.mjs");
const R = await import("../gore/raster.mjs");
const T = P.TICK_MS;
const g = P.grid(1600, 900, 1), m = Math.min(g.w, g.h), sf = R.surface(g.w, g.h);
const wipe = () => R.render(sf, [], 1e7);
const alphaAt = (x, y) => sf.rgba[(y * g.w + x) * 4 + 3];

/* ---------------- MARKS: a splash beside a zone badge and a pin ---------------- */
{
  const lifeOn = (p, shapes) => {
    const it = { plan: p, t0: 0 }, end = P.endOf(p);
    let on = 0, drawn = 0;
    const hit = (cx, cy) => shapes.some((d) => (d.r !== undefined ? (cx - d.x) ** 2 + (cy - d.y) ** 2 < d.r * d.r : cx > d.x0 && cx < d.x1 && cy > d.y0 && cy < d.y1));
    for (let k = 0; k * T <= end; k += k < 14 ? 1 : k * T > p.life.gone - 100 ? 1 : 9) {
      R.render(sf, [it], k * T + 1);
      const b = sf.box;
      if (!b) continue;
      for (let y = b.y0; y <= b.y1; y++) for (let x = sf.lo[y]; x <= sf.hi[y]; x++) { if (!alphaAt(x, y)) continue; if (k === 12) drawn++; if (hit(x + 0.5, y + 0.5)) on++; }
    }
    wipe();
    return { on, drawn };
  };
  let before = 0, after = 0, none = 0, undrawn = 0, cases = 0, far = 0;
  for (let i = 0; i < 48; i++) {
    const r = P.rng(`marks|${i}`), fr = [0.012, 0.03, 0.055][i % 3], near = { fx: 0.3 + 0.4 * r(), fy: 0.3 + 0.4 * r(), fr };
    const dirA = r() * Math.PI * 2, tr = fr * m, bd = Math.max(19 * 1.2 / 3, tr * 0.5);      // a badge: up to 23 CSS px of radius = 7.6 art px
    /* a zone badge right where the blood flies to, a pin beside it */
    const bx = near.fx * g.w + Math.cos(dirA) * (tr + bd + 4), by = near.fy * g.h + Math.sin(dirA) * (tr + bd + 4);
    const badge = { fx: bx / g.w, fy: by / g.h, fr: bd / m };
    const px = near.fx * g.w + Math.cos(dirA + 0.9) * (tr + 14), py = near.fy * g.h + Math.sin(dirA + 0.9) * (tr + 14);
    const pin = { l: (px - 5) / g.w, t: (py - 9) / g.h, r: (px + 5) / g.w, b: (py + 4) / g.h };
    const shapes = [{ x: bx, y: by, r: bd }, { x0: px - 5, y0: py - 9, x1: px + 5, y1: py + 4 }];
    const base = { strength: [0.4, 0.8, 1][i % 3], seed: `marks|${i}`, dir: dirA, near };
    const p0 = P.bloodPlan(g, base), p1 = P.bloodPlan(g, { ...base, keep: [badge, pin] });
    if (!p0.none && lifeOn(p0, shapes).on > 0) before++;
    cases++;
    if (p1.none) { none++; continue; }
    const L = lifeOn(p1, shapes);
    after += L.on; if (!L.drawn) undrawn++;
    if (Math.hypot(p1.cx - near.fx * g.w, p1.cy - near.fy * g.h) > tr + P.TOK_GAP + p1.R * (2.4 + P.KEEP_FAR) + 3.5) far++;
  }
  ck(`before (no markers handed over): blood lies on the badge or the pin in ${before} of ${cases} splashes`, before >= cases * 0.8);
  ck(`with the zone badge and the pin as keep-outs: no blood pixel on either through a splash's whole life (${after} px), blood still drawn beside its token (${none} without a place, ${undrawn} empty, ${far} far off)`, after === 0 && none <= 1 && undrawn === 0 && far === 0);
}

/* ---------------- FAR: a knock-down beside a token at every zoom ---------------- */
{
  /* tag 161 on these very seeds and zooms (taken before the change): [95 % of the ink within .. token widths of the rim, ink / token area] */
  const WAS = { 0.1: [13.26, 127.5], 0.15: [8.79, 56.8], 0.2: [6.56, 31.9], 0.25: [5.23, 20.4], 0.3: [4.37, 14.2], 0.4: [3.9, 10.6], 0.5: [3.76, 9.3], 0.7: [3.63, 7.7], 1: [3.19, 5.4], 1.4: [2.31, 2.9], 2: [1.59, 1.4] };
  const rows = [];
  let okSpan = true, okArea = true, okBody = true, okSplash = true, lastR = 0, mono = true, second02 = 0, far02 = [0, 0];
  const FAR02 = [100, 20];
  for (const z of [0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.7, 1, 1.4, 2]) {
    const fr = (50 * z) / 900, tr = fr * m;      // a one-square (100 px) token on a 900 px high view
    let span = 0, area = 0, ink = 0, Rm = 0, drops = 0;
    const N = 16;
    for (let i = 0; i < N; i++) {
      const p = P.bloodPlan(g, { strength: 1, seed: `far|${i}`, dir: i * 0.9, near: { fx: 0.5, fy: 0.5, fr }, hold: 1 });
      R.render(sf, [{ plan: p, t0: 0 }], 1500);
      const ds = [];
      for (let y = sf.box.y0; y <= sf.box.y1; y++) for (let x = sf.lo[y]; x <= sf.hi[y]; x++) if (alphaAt(x, y)) ds.push(Math.hypot(x + 0.5 - g.w / 2, y + 0.5 - g.h / 2));
      wipe();
      ds.sort((a, b) => a - b);
      span += (ds[Math.floor(ds.length * 0.95)] - tr) / (2 * tr) / N; area += ds.length / (Math.PI * tr * tr) / N; ink += ds.length / N; Rm += p.R / N; drops += (p.sats.length + p.tendrils.length) / N;
      if (p.R > Math.max(P.R_FLOOR, P.NEAR_K * tr) + 1e-9) okBody = false;
      if (p.second && p.second.plan.R > Math.max(P.R_FLOOR, P.FAR.second * Math.max(P.R_FLOOR, P.NEAR_K * tr)) + 1e-9) okBody = false;
      if (z === 0.2 && p.second) second02++;
    }
    if (z <= 1 && span > (z < 0.15 ? 4.5 : 3.4)) okSpan = false;
    if (z >= 0.15 && area > 6.5) okArea = false;
    if (z === 0.2) far02 = [Math.round(ink), Math.round(drops)];
    if (z === 0.2 && (ink < FAR02[0] || drops < FAR02[1])) okSplash = false;
    if (z === 0.1 && ink < 60) okSplash = false;
    if (Rm < lastR - 1e-9) mono = false; lastR = Rm;
    rows.push(`${z}: ${span.toFixed(1)} / ${area.toFixed(1)} (was ${WAS[z][0].toFixed(1)} / ${WAS[z][1].toFixed(1)})`);
  }
  console.log(`  a knock-down beside a one-square token, by zoom: 95 % of its ink within N token widths of the rim / its ink in token areas: ${rows.join("; ")}`);
  ck("at every zoom the body is no wider than the token's cap (NEAR_K token radii, never under R_FLOOR art px); a second blow at most FAR.second of that", okBody);
  ck("at every zoom up to 1 the splash stays within 3.4 token widths of its token (4.5 at the pixel floor, zoom 0.1; tag 161: 6.6 at zoom 0.2, 13.3 at 0.1)", okSpan);
  ck("from zoom 0.15 up its ink is at most 6.5 token areas (tag 161: 32 at zoom 0.2)", okArea);
  ck(`at zoom 0.2 it is still a splash with drops (${far02[0]} px of ink, ${far02[1]} drops or spikes; at least ${FAR02[0]} and ${FAR02[1]}), at 0.1 still seen`, okSplash);
  ck("a closer zoom never draws a smaller body", mono);
  ck(`at zoom 0.2 a knock-down has no second blow beside its first (${second02} of 16)`, second02 === 0);
  /* where the far rule does not reach nothing changed: goreclear.mjs's plans with no token or a token at 9 % of the short side, whole
     (second blow included), fingerprint taken on tag 161 */
  const h = createHash("sha1");
  for (const [vw, vh] of [[1920, 1080], [1366, 768], [1600, 900]]) {
    const ge = P.grid(vw, vh, 1);
    for (let i = 0; i < 60; i++) {
      if (i % 3 === 1) continue;
      const s = [0.25, 0.5, 0.8, 1, 1.25][i % 5];
      const near = i % 3 === 0 ? null : { fx: 0.08 + 0.84 * ((i * 37) % 100) / 100, fy: 0.08 + 0.84 * ((i * 61) % 100) / 100, fr: 0.09 };
      h.update(JSON.stringify(P.bloodPlan(ge, { strength: s, seed: `fp|${i}`, dir: i % 4 === 0 ? null : i * 0.7, near, at: i % 7 === 3 ? { fx: 0.3, fy: 0.6 } : null, hold: 1 })));
    }
  }
  ck("a token drawn at FAR.from of the short side or larger, or no token: the splash is exactly tag 161's (120 plans, pinned fingerprint)", h.digest("hex") === "b4757598ec4b0d4f2122ce4c31b8c85d20449a1b");
  { const at = (fr) => P.bloodPlan(g, { strength: 1, seed: "edge", dir: 1, near: { fx: 0.5, fy: 0.5, fr }, hold: 1 });
    const a = at(P.FAR.from + 0.0005), b2 = at(P.FAR.from - 0.0005);
    ck(`the far rule sets in without a jump (body ${a.R.toFixed(2)} -> ${b2.R.toFixed(2)} art px across FAR.from)`, Math.abs(a.R - b2.R) < 0.5 && !!a.second && !!b2.second); }
  const free = P.bloodPlan(g, { strength: 1, seed: "nf", dir: 1 });
  ck("a splash with no token (a public call) is not touched by the far rule (its second blow as before: 0.67 of the first)", !!free.second && Math.abs(free.second.plan.R / free.R - 0.6714) < 0.01);
}

/* ---------------- runtime on a fake Foundry ---------------- */
{
  const hooks = {}, values = {}, settings = new Map();
  let clock = 1000;
  globalThis.performance = { now: () => clock };
  const timers = [];
  globalThis.setTimeout = (fn, ms) => { const t = { fn, at: clock + (ms ?? 0), id: timers.length + 1 }; timers.push(t); return t.id; };
  globalThis.clearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.fn = null; };
  const rafs = [];
  globalThis.requestAnimationFrame = (fn) => { rafs.push(fn); return 1; };
  globalThis.cancelAnimationFrame = () => { rafs.length = 0; };
  const advance = (ms) => { const end = clock + ms; while (clock < end) { const step = Math.min(end, clock + 20); for (;;) { const t = timers.filter((x) => x.fn && x.at <= step).sort((a, b) => a.at - b.at)[0]; if (!t) break; clock = Math.max(clock, t.at); const fn = t.fn; t.fn = null; fn(); } clock = step; for (const fn of rafs.splice(0)) fn(); } };
  globalThis.window = { innerWidth: 1600, innerHeight: 900, devicePixelRatio: 1, addEventListener() {} };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.ImageData = class { constructor(d, w, h) { this.data = d; this.width = w; this.height = h; } };
  const puts = {};
  const made = [];
  const el = () => { const e = { style: {}, setAttribute() {}, appendChild() {}, after(c) { made.push([`after ${e.id}`, c.id]); }, remove() {}, isConnected: true, getBoundingClientRect: () => ({ width: 40, height: 40 }), getContext: () => ({ putImageData(img) { puts[e.pane ?? "?"] = img; }, clearRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4).fill(0) }) }) }; return e; };
  /* a canvas made for a pane remembers which pane it is in (its wrap gets the id after it is made) */
  const wraps = [];
  const board = { ...el(), id: "board", after(c) { made.push(["after board", c.id]); } };
  /* the interface of this seat: rects (client px) that take the pointer; everywhere else the board does */
  let ui = [];
  /* (the page: the board, then the interface, a container as large as the window whose controls are the rects of `ui`; the glass
     READS the controls' boxes, it runs no hit tests: a page without elementFromPoint, as here, is served the same) */
  const rectOf = (q) => ({ left: q.x, top: q.y, right: q.x + q.w, bottom: q.y + q.h, width: q.w, height: q.h });
  const iface = { id: "interface", tagName: "DIV", getBoundingClientRect: () => rectOf({ x: 0, y: 0, w: 1600, h: 900 }), querySelectorAll: () => ui.map((q) => ({ getBoundingClientRect: () => rectOf(q) })) };
  const body = el(); body.children = [board, iface];
  globalThis.document = { getElementById: (id) => (id === "board" ? board : null), body, documentElement: {},
    createElement: (tag) => { const e = el(); if (tag === "div") { wraps.push(e); e.appendChild = (c) => { Object.defineProperty(c, "pane", { get: () => e.id }); }; } return e; } };
  globalThis.getComputedStyle = () => ({ zIndex: "0" });
  globalThis.Hooks = { on: (k, fn) => ((hooks[k] ??= []).push(fn), 1), once: (k, fn) => ((hooks[k] ??= []).push(fn), 1), callAll: (k, ...a) => { for (const fn of hooks[k] ?? []) fn(...a); } };
  const user = { isGM: false, id: "P1" };
  /* the map module: three zones with numbered badges (the corner place asks its geometry for the point) */
  const look = { numbers: "always", who: "all", place: "label" };
  const zones = [{ id: 0, label: { x: 1000, y: 450, r: 40 } }, { id: 1, label: { x: 300, y: 300, r: 40 } }, { id: 2, label: { x: 5000, y: 5000, r: 40 } }];
  const maps = { active: true, api: { zones: { zones: () => ({ zones }), look: () => look, geometry: { cornerPoint: (q) => ({ x: q.label.x - 60, y: q.label.y - 60 }) } } } };
  globalThis.game = { user, settings: { settings, register: (mm, k, o) => { settings.set(`${mm}.${k}`, o); if (!(`${mm}.${k}` in values)) values[`${mm}.${k}`] = o.default; }, get: (mm, k) => { if (!settings.has(`${mm}.${k}`)) throw new Error("not registered"); return values[`${mm}.${k}`]; } },
    modules: new Map([["invincible-plus-ultra", {}], ["moinen-maps", maps]]), socket: { on() {}, emit() {} }, combats: new Map() };
  settings.set("invincible-plus-ultra.tokenReactEnabled", {}); values["invincible-plus-ultra.tokenReactEnabled"] = false;
  const scene = { id: "S" };
  const mkTok = (id, x, y) => { const actor = { id: `A${id}`, type: "character", system: { derived: { health: { value: 6, max: 6 }, resolve: { value: 6, max: 6 } } }, testUserPermission: () => true, getActiveTokens: () => [tok] }; const tok = { id, name: id, actor, scene, visible: true, isVisible: true, document: { hidden: false }, center: { x, y }, w: 100, h: 100 }; return tok; };
  const toks = [mkTok("T1", 800, 450)];
  /* a note pin drawn 30 x 44 world px above its point, one this seat is not shown */
  const mkNote = (id, x, y, o = {}) => ({ document: { id, x, y, iconSize: 40 }, visible: o.visible ?? true, renderable: true, scale: { x: 1 }, getLocalBounds: () => ({ x: -15, y: -40, width: 30, height: 44 }) });
  const notes = [mkNote("N1", 800, 300), mkNote("N2", 600, 600, { visible: false })];
  /* the view: 1600 x 900, the scene drawn 1:1 from the window's corner (zoom(z) keeps world (800, 450) in the middle) */
  const stage = { scale: { x: 1, y: 1 }, pivot: { x: 800, y: 450 }, position: { x: 800, y: 450 } };
  globalThis.canvas = { ready: true, scene, stage, dimensions: { size: 100 }, app: { view: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } }, tokens: { get: (id) => toks.find((t) => t.id === id), get placeables() { return toks; } }, notes: { get placeables() { return notes; } } };
  globalThis.MoinenLetters = { engine: () => ({ impact: { busy: false } }) };
  const M = await import("../gore/main.mjs?goreui");
  M.start({ init: true, ready: true });
  await new Promise((r) => r());
  const api = game.modules.get("invincible-plus-ultra").api.gore;
  const later = () => { clock += M.MARK_MS + 600; };      // the markers and the board's origin are read again
  const reset = () => { api.clear({ quick: true }); api.log({ clear: true }); ui = []; for (const t of toks) { t.actor.system.derived.health.value = 6; t.actor.system.derived.resolve.value = 6; } for (const fn of hooks.canvasReady ?? []) fn(); later(); };
  const hurt = (tok, stat, to) => { tok.actor.system.derived[stat].value = to; for (const fn of hooks.updateActor ?? []) fn(tok.actor, { system: { derived: { [stat]: { value: to } } } }, { modifiedTime: 900 + to }); };
  const k = g.w / 1600;
  const on = (pane, shape) => { const a = puts[pane]?.data; let c = 0; if (a) for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { if (!a[(y * g.w + x) * 4 + 3]) continue; const cx = (x + 0.5) / k, cy = (y + 0.5) / k; if (shape.r !== undefined ? Math.hypot(cx - shape.x, cy - shape.y) < shape.r : cx > shape.x0 && cx < shape.x1 && cy > shape.y0 && cy < shape.y1) c++; } return c; };
  const shown = (pane) => { const a = puts[pane]?.data; let c = 0; if (a) for (let j = 3; j < a.length; j += 4) if (a[j]) c++; return c; };

  /* the panes */
  api.blood({ strength: 0.5, seed: "panes" });
  ck("the blood's pane and the shade right after #board: both under the interface, none on the body; no cracks' pane any more",
    made.some(([w, id]) => w === "after board" && id === "ipu-gore") && made.some(([w, id]) => w === "after board" && id === "ipu-gore-shade") && !made.some(([, id]) => id === "ipu-gore-cracks")
    && wraps.every((w) => w.style.zIndex === "0" && w.style.pointerEvents === "none") && M.CRACK_Z === undefined);
  reset();

  /* the markers of this seat */
  const mk = () => api.keepOuts().marks;
  const badge = (id) => mk().find((q) => q.id === `zone:${id}`), pin = (id) => mk().find((q) => q.id === `note:${id}`);
  ck("a zone badge shown to everyone is a disc at its label point, its size the map's (0.8 x label radius x zoom, 8..19 CSS px, x 1.2)", (() => { const b = badge(0); return !!b && Math.abs(b.fx - 1000 / 1600) < 1e-9 && Math.abs(b.fy - 0.5) < 1e-9 && Math.abs(b.fr * 900 - 19 * 1.2) < 1e-9 && M.badgeCss(40, 0.2) === 8 * 1.2 && M.badgeCss(40, 0.5) === 16 * 1.2; })());
  ck("a badge outside the view is not a marker of this seat; a pin is the box of what it draws; a pin this seat is not shown is none", !badge(2) && !!badge(1) && (() => { const q = pin("N1"); return !!q && Math.abs(q.l - 785 / 1600) < 1e-9 && Math.abs(q.r - 815 / 1600) < 1e-9 && Math.abs(q.t - 260 / 900) < 1e-9 && Math.abs(q.b - 304 / 900) < 1e-9; })() && !pin("N2"));
  look.who = "gm"; later();
  const playerSees = mk().filter((q) => q.id.startsWith("zone:")).length;
  user.isGM = true; later();
  ck("badges shown to the GM only: markers on the GM's seat, none on a player's", playerSees === 0 && mk().filter((q) => q.id.startsWith("zone:")).length === 2);
  user.isGM = false; look.who = "all"; look.numbers = "hover"; later();
  ck("badges shown only under the pointer have no place to keep clear of", mk().filter((q) => q.id.startsWith("zone:")).length === 0);
  look.numbers = "always"; look.place = "corner"; later();
  ck("badges in the zone's corner: where the map's geometry puts them", Math.abs(badge(0).fx - 940 / 1600) < 1e-9 && Math.abs(badge(0).fy - 390 / 900) < 1e-9);
  look.place = "label";
  /* the camera: zoom 0.5 round the view's middle */
  stage.scale.x = stage.scale.y = 0.5; later();
  ck("the markers follow the camera (zoom 0.5: the badge half as far from the middle, 16 x 1.2 CSS px; the pin half the size)", Math.abs(badge(0).fx - 900 / 1600) < 1e-9 && Math.abs(badge(0).fr * 900 - 19.2) < 1e-9 && Math.abs((pin("N1").r - pin("N1").l) * 1600 - 15) < 1e-9);
  stage.scale.x = stage.scale.y = 1; later();

  /* blood beside a badge: the struck token at (800, 450), the blood flies right, the badge of zone 0 moved right beside it */
  zones[0].label = { x: 900, y: 450, r: 40 };
  const B0 = { x: 900, y: 450, r: 19 * 1.2 }, N1 = { x0: 785, y0: 260, x1: 815, y1: 304 };
  reset();
  api.debug({ marks: false });
  api.blood({ strength: 1, token: toks[0], seed: "badge", dir: 0 });
  advance(900);
  const was = api.log()[0], wasOn = on("ipu-gore", B0);
  ck(`before (the take's switch off): a knock-down's blood lies on the zone badge beside its token (${wasOn} px shown on it)`, !!was && was.marks === 0 && wasOn > 20);
  api.debug({ marks: true });
  reset();
  api.blood({ strength: 1, token: toks[0], seed: "badge", dir: 0 });
  advance(100);
  const e0 = api.log()[0];
  ck("after: laid out clear of the badge and the pin (the log counts the markers, none of its ink on one), blood on the glass", !!e0 && e0.marks === 3 && e0.how === "clean" && e0.onMark === 0 && e0.ink > 300 && api.state().live === 1);
  let worst = 0, most = 0;
  for (let i = 0; i < 60; i++) { advance(100); most = Math.max(most, shown("ipu-gore")); worst = Math.max(worst, on("ipu-gore", B0) + on("ipu-gore", N1)); }
  ck(`... through six seconds of it: blood shown (${most} px at most), none on the badge or the pin (${worst})`, most > 300 && worst === 0);
  /* the camera moves a badge under a splash that stands: cut at once */
  reset();
  zones[0].label = { x: 3000, y: 3000, r: 40 }; later();
  api.blood({ strength: 1, token: toks[0], seed: "badge", dir: 0 });
  advance(900);
  const freeInk = shown("ipu-gore");
  { const a = puts["ipu-gore"].data; let bx = 0, by = 0, best = 0; for (let y = 6; y < g.h - 6; y += 2) for (let x = 6; x < g.w - 6; x += 2) { let c = 0; for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) if (a[((y + v) * g.w + x + u) * 4 + 3]) c++; if (c > best) { best = c; bx = x; by = y; } }
    zones[0].label = { x: bx / k, y: by / k, r: 40 }; }
  later(); advance(100);
  const Bm = { x: zones[0].label.x, y: zones[0].label.y, r: 19 * 1.2 };
  ck(`a badge comes to lie under a splash on the glass: no blood is drawn over it (${on("ipu-gore", Bm)} px), the splash stays (${shown("ipu-gore")} of ${freeInk} px)`, on("ipu-gore", Bm) === 0 && shown("ipu-gore") > freeInk * 0.5 && api.log()[0].masked > 0);
  zones[0].label = { x: 1000, y: 450, r: 40 };

  /* a control of the interface comes to lie over a standing splash (the interface is partly see-through): no blood under it */
  {
    const run = (marks, btn) => {
      reset(); api.debug({ marks }); ui = btn ? [btn] : [];
      api.blood({ strength: 1, token: toks[0], seed: "uicut", dir: 0 });
      advance(900);
      if (!btn) return { a: Uint8ClampedArray.from(puts["ipu-gore"].data) };
      /* counted inside the control less one art px (3 CSS px) all round: on() maps art px to CSS px by the grid's width alone */
      const box = { x0: btn.x + 3, y0: btn.y + 3, x1: btn.x + btn.w - 3, y1: btn.y + btn.h - 3 };
      let worst = 0, most = 0;
      for (let i = 0; i < 60; i++) { advance(100); most = Math.max(most, shown("ipu-gore")); worst = Math.max(worst, on("ipu-gore", box)); }
      return { worst, most, log: api.log()[0] };
    };
    /* the densest spot of the splash as laid out (the layout does not ask the interface: a control only cuts the glass; no badge near
       it, so the layout is the same with the take's switch off) */
    zones[0].label = { x: 3000, y: 3000, r: 40 }; later();
    const { a } = run(true, null);
    let bx = 0, by = 0, best = 0;
    for (let y = 6; y < g.h - 6; y += 2) for (let x = 6; x < g.w - 6; x += 2) { let c = 0; for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) if (a[((y + v) * g.w + x + u) * 4 + 3]) c++; if (c > best) { best = c; bx = x; by = y; } }
    const btn = { x: bx / k - 14, y: by / k - 14, w: 28, h: 28 };
    const off = run(false, btn), onn = run(true, btn);
    ck(`a control over a splash: before ${off.worst} px of blood under it, after none through six seconds (${onn.worst}), the splash still drawn (${onn.most} px), the log counts the control`, off.worst > 10 && onn.worst === 0 && onn.most > 300 && onn.log.ui >= 1 && onn.log.masked > 0);
    zones[0].label = { x: 1000, y: 450, r: 40 };
    reset();
  }
  ui = [];
}

/* ---------------- source pins ---------------- */
{
  const src = readFileSync(join(root, "gore", "main.mjs"), "utf8");
  ck("no pane has a stacking place of its own over the interface (no CRACK_Z, nothing appended to the body), no cracks' pane", !/CRACK_Z\s*=/.test(src) && !/document\.body[^\n]*appendChild/.test(src) && !/ipu-gore-cracks/.test(src));
  ck("the glass is drawn again in the camera's own step while blood shows (canvasPan)", /canvasPan[\s\S]{0,200}if \(!CLEAR \|\| !G\.items\.length\) return;/.test(src));
}

console.log(`sweep goreui: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
