/* scripts/splash/stage-avoid.mjs -- what a moment keeps clear of: the map's zone badges, the shared frame, the interface panels, resting dice
   (the dice canvas z-index), the star of the impact cut-in.
   Moved unchanged out of stage.mjs by cleanup C7 (IPU-27). Only declarations that hold no state and read none of stage.mjs's state (the
   letters engine, the layer, the window area, the memos and logs stay there), so a test that loads a fresh stage.mjs?query instance still
   gets a fresh state; stage.mjs imports this file and re-exports every name it exported before. */
import * as LP from "./letter-plan.mjs";
import * as SP from "../same-picture.mjs";
import { toClient, GRID_VH, MAPSEAT_WIDE, docOf, docBox, grow, noteBox, sameTok } from "./stage-measure.mjs";

/* SPLASHCLEAR (ADVS2 D4: the critical's word over the map's numbered zone badges 2 and 5): the map's zone badges (moinen-maps public zones API,
   as tokenreact reads them, CROWDKO): a badge stands on its zone's label point at a fixed size ON SCREEN (moinen-maps display: radius
   min(19, max(8, 0.8 r zoom)) CSS px, a shaped badge up to 1.2 of that). zoom: the scale the badge is drawn at (a seat's, or the table's
   reference scale). -> { shared: [scene boxes] }: shown to every seat = a shared obstacle (a pin's weight). Badges shown to the GM only are
   not read (like his hidden tokens they would move the GM's picture off the players': SPLASHCLEAR-3). A badge shown under the pointer only
   is not read (no fixed place) */
/* a badge is a number the table reads: it weighs a few pins (a 15 px graze of it is not clean on any window) */
export const BADGE_W = 3;
export function zoneBadges(zoom = 1) {
  const shared = [];
  try {
    const mod = globalThis.game?.modules?.get?.('moinen-maps'), api = mod?.active ? mod.api?.zones : null;
    const Z = api?.zones?.(), lk = api?.look?.();
    if (!Z?.zones?.length || !lk || lk.numbers !== 'always' || lk.who !== 'all') return { shared };
    /* a badge in the zone's corner (the comic looks' default; the live Warehouse): its point as moinen-maps places it (display.mjs follow:
       geometry.cornerPoint(zone, min(0.9 label r, 0.55 grid)), on the public API's geometry) */
    const corner = lk.place === 'corner', cp = api?.geometry?.cornerPoint, g = globalThis.canvas?.dimensions?.size ?? globalThis.canvas?.grid?.size ?? 100;
    if (corner && typeof cp !== 'function') return { shared };
    const z = Math.max(0.02, Number(zoom) || 1);
    for (const q of Z.zones) {
      const l = q?.label;
      if (!l || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
      let p = l;
      if (corner) { try { p = cp(q, Math.min((Number(l.r) || 40) * 0.9, g * 0.55)); } catch (e) { p = null; } }
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const r = Math.min(19, Math.max(8, (Number(l.r) || 40) * 0.8 * z)) * 1.2 / z;
      shared.push({ l: p.x - r, t: p.y - r, r: p.x + r, b: p.y + r });
    }
  } catch (e) { /* no map, no badges */ }
  return { shared };
}
/* the shared frame of a map moment (scene px) */
export function sharedFrame(hero, targets = [], star = null) {
  const C = globalThis.canvas, gs = C?.dimensions?.size ?? C?.grid?.size ?? 100;
  const zoom = Math.max(0.02, Number(C?.stage?.scale?.x) || 1);   // this view's zoom: for inspection and the seat's readability test only
  const token = docBox(hero, gs);
  const sr = C?.dimensions?.sceneRect;
  const ins = 0.1 * gs;
  const scene = sr ? { l: sr.x + ins, t: sr.y + ins, r: sr.x + sr.width - ins, b: sr.y + sr.height - ins }
    : { l: token.x - 40 * gs, t: token.y - 40 * gs, r: token.x + 40 * gs, b: token.y + 40 * gs };
  /* MAPSEAT: the block is laid out inside the BOARD WINDOW (same-picture.mjs boardWindow: the reference view centred on the roller at the
     board's reference scale), cut by the scene; one rectangle on every seat, whatever its view. A roller at the scene's edge keeps at least
     the part of the window inside the scene */
  /* a roller near the scene's edge: the window slides into the scene (it keeps its size where the scene allows), as a seat's view would */
  const inScene = (w) => { const d = SP.shiftInto(w, scene); return meet(scene, { l: w.l + d.dx, t: w.t + d.dy, r: w.r + d.dx, b: w.b + d.dy }); };
  const q = inScene(SP.boardWindow(token, GRID_VH * gs / SP.REF_VH));
  const safe = q.r - q.l > 2 * gs && q.b - q.t > 2 * gs ? q : scene;
  /* the wider window a crowded board searches before the block lies on a token (LP.composeMoment, MAPSEAT_WIDE x the board window) */
  const wq = inScene(SP.boardWindow(token, MAPSEAT_WIDE * GRID_VH * gs / SP.REF_VH)), wide = wq.r - wq.l > safe.r - safe.l || wq.b - wq.t > safe.b - safe.t ? wq : null;
  const avoid = [];
  for (const t of C?.tokens?.placeables ?? []) {
    const d = docOf(t);
    if (!d || sameTok(t, hero) || d.hidden) continue;   // a hidden token is not on every seat's board: it never moves the block
    avoid.push({ ...grow(docBox(t, gs), 0.06 * gs), w: targets.includes(t.id) ? LP.TARGET_W : LP.OTHER_W });   // CRITPEAK: the roll's target weighs most
  }
  for (const n of C?.notes?.placeables ?? []) { try { if (docOf(n)) avoid.push(noteBox(n, gs)); } catch (e) { /* a pin without a place */ } }
  for (const q of zoneBadges(SP.REF_VH / (GRID_VH * gs)).shared) avoid.push({ ...q, w: BADGE_W });   // SPLASHCLEAR: the zone badges every seat sees (at the board's scale)
  const vh = GRID_VH * gs;
  /* CAPSTAR: the star's cut-in on the board, as a seat at the board's reference scale draws it (its view's short side = the board height vh):
     one scene box on every seat (the block is the board's; a seat at another zoom sees the cut-in at its own share of its view) */
  if (star) { try { const b = docBox(star.tok, gs), s = starAvoid(star, b, Math.max(b.r - b.l, b.b - b.t), vh); if (s) avoid.push(s); } catch (e) { /* no star */ } }
  /* CRITPEAK: nothing of this seat's view sizes the block (SAMEPIC: one scene place and one scene size on every seat, whatever its zoom):
     the ranks' sizes are shares of the board height (vh). A seat zoomed so far out that the board word is a speck plays the moment on its
     screen layer instead (playLetters, LP.MAP_READ) */
  return { vh, freeW: vh * 16 / 9, safe, wide, token, avoid, gap: Math.round(0.12 * gs), focus: { x: token.x, y: token.y }, zoom };
}
/* the bars and panels that are not at an edge: the party cards, the map's VRAM meter and pins panel, the GM's desk, the tactics dock */
/* SPLASHSEAT (live, the GM's seat: twelve rows of his scene list that are not drawn, visibility hidden with their folded menu, were kept
   off as panels: 33 "own" boxes, the left third of his view, so his block went another way than a player's): only what is really shown
   counts as a panel */
export const seenEl = (e) => { try { return typeof e.checkVisibility === 'function' ? e.checkVisibility({ visibilityProperty: true }) : true; } catch (x) { return true; } };
export const UI_AVOID = ['#invincible-party li', '.mm-vram', '#mm-filter', '#invincible-tactics-desk:not(.igd-collapsed) .igd', '#ich-dock'];
export function uiAvoid() {
  const out = [];
  for (const sel of UI_AVOID) {
    try {
      for (const e of document.querySelectorAll(sel)) {
        const q = e.getBoundingClientRect();
        if (q && q.width > 0 && q.height > 0 && seenEl(e)) out.push({ l: q.left - 6, t: q.top - 6, r: q.right + 6, b: q.bottom + 6, w: UI_WEIGHT });
      }
    } catch (e) { /* a selector this Foundry does not know */ }
  }
  return out;
}
/* FXI-SPLASH (ADVI 11: the critical's word over the VRAM panel): a panel weighs as much as a bar would: the block shrinks (to 0.4) before
   it lies on a panel; it gives way only where nothing at all is free */
export const UI_WEIGHT = 20;
/* Dice So Nice's dice still lying on the table (client px): the screen layer draws over them, so the block keeps off them (ADVD2 3:
   the die inside the M of BAM!). Read from its dice box (each die's position projected by its camera); nothing while it is hidden. */
export const DIE_R = 0.06;   // a resting die's half-size as a share of the dice canvas height
export function diceRects() {
  try {
    if (diceZ() <= 0) return [];
    const box = globalThis.game?.dice3d?.box, cam = box?.camera, cv = document.getElementById(DICE_CANVAS);
    if (!box || !cam || !cv) return [];
    const r = cv.getBoundingClientRect(), list = box.diceList;
    const arr = Array.isArray(list) ? list : (list?.values ? [...list.values()] : []);
    const R = DIE_R * (r.height || window.innerHeight), out = [];
    for (const m of arr) {
      try {
        const p = m?.position?.clone?.();
        if (!p?.project) continue;
        m.getWorldPosition?.(p);
        p.project(cam);
        if (!(Math.abs(p.x) <= 1.2 && Math.abs(p.y) <= 1.2)) continue;
        const x = r.left + (p.x + 1) / 2 * r.width, y = r.top + (1 - p.y) / 2 * r.height;
        out.push({ l: x - R, t: y - R, r: x + R, b: y + R });
      } catch (e) { /* one die */ }
    }
    return out;
  } catch (e) { return []; }
}
/* SAMEPIC (owner, binding: the GM and the players see the SAME moment; ADVX 1: with one view at one instant the block stood right of the
   heroes on the GM's seat and lower-left on the player's, at another size). The screen block is laid out from what every seat shares
   (same-picture.mjs): the token's DOCUMENT box (not its animated mesh, which tips and sways per seat), the tokens nobody hides and the map
   pins as documents (not what this seat's vision or permissions draw: a GM saw the hidden ones and avoided them), the reference height
   SP.REF_VH (not this window's), the standard view (Foundry's bars reserved alike, the sidebar as if open). Not avoided any more by the
   shared layout: this seat's resting dice (they rest at another time on each seat) and its own panels (the GM's desk): on the screen
   layer the words are drawn over both; on the layers under the interface this seat's own guard (localScreen) moves the block only where it
   would really be hidden. */
export const projBox = (b) => { const a = toClient({ x: b.l, y: b.t }), c = toClient({ x: b.r, y: b.b }); return a && c ? { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, l: a.x, t: a.y, r: c.x, b: c.y } : null; };
export const liveProj = projBox;

/* the star's cut-in box: c = its centre, size = its drawn size, u = the view's short side (one unit); weighed STAR_W, marked star */
export const starAvoid = (st, c, size, u) => { const b = st && c ? LP.starBox(c, size, u, st.step, st.max, st.fig) : null; return b ? { ...b, w: LP.STAR_W, star: true } : null; };

export const meet = (a, b) => ({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });

/* FXLD (ADVD 9): Dice So Nice raises its dice canvas over the windows (its "auto" mode climbs with the windows' z-index), so the dice
   still lying on the table covered the lettering for 1-2 s: our layer goes just over the dice canvas (never over tooltips) */
const DICE_CANVAS = 'dice-box-canvas';
/* Dice So Nice (live, lane 20): its canvas sits in <body> at z 0, raised to ApplicationV2._maxZ + 1 (101) while dice are shown, or
   1000 with its "over" option, and fades out about 2 s after they stop. The screen layer (5000) is above either; the ui layer (80,
   under the windows) is not, so for a moment with dice up it goes one over them; a map layer is the board itself, under any HTML,
   so a lettered map moment waits for the dice to go (diceClear, main.mjs). ADVD 9: the dice drew over the words for 1-2 s. */
export function diceZ() {
  try {
    const c = document.getElementById(DICE_CANVAS);
    if (!c) return 0;
    const cs = getComputedStyle(c);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity ?? '1') < 0.1) return 0;
    const z = parseInt(cs.zIndex, 10);
    return Number.isFinite(z) ? z : 0;
  } catch (e) { return 0; }
}
