/* scripts/splash/stage-place.mjs -- where the table's block stands on a seat: the canonical seat (snap cell, zoom step), the plan view, the
   shift of a block or a part, the board-in-view tests, the shared
   obstacles of a screen moment and a seat panel's weight.
   Moved unchanged out of stage.mjs by cleanup C7 (IPU-27). Only declarations that hold no state and read none of stage.mjs's state (the
   letters engine, the layer, the window area, the memos and logs stay there), so a test that loads a fresh stage.mjs?query instance still
   gets a fresh state; stage.mjs imports this file and re-exports every name it exported before. */
import * as LP from "./letter-plan.mjs";
import * as SP from "../same-picture.mjs";
import { toClient, GRID_VH, docOf, docBox, grow, noteBox, sameTok } from "./stage-measure.mjs";
import { BADGE_W, zoneBadges, UI_WEIGHT, projBox, liveProj, starAvoid } from "./stage-avoid.mjs";

/* SPLASHBLOCK (the owner: the GM and the players see the same picture at the same moment; KOSAME, repeated real fights on two seats: the
   reaction word's size or place differed in 11 of 16, traced to the roll's screen block standing in another shape and place per seat).
   The cause, read off the fights' logs and captured inputs: a screen moment by its roller was the table's block (tableFrame) placed by
   LP.seatPlace on THIS seat's live view: its pan (the users' own views differ by ~190 px by the map's design, the action camera drifts while
   it holds a shot), its own panels (the GM's scene list and desk) and the documents as that instant's view projected them. On a crowded
   board nothing is clean, the least-covering search is chaotic in those inputs, and two seats drew two arrangements (joined at the bottom on
   the GM, split round the fighters on the player).
   Now the seat's block is decided in two steps:
   1. the table's block placed on the CANONICAL seat of this seat's view (canonSeat): a window of this size at this zoom (in ZOOM_STEP
      steps) with the roller at the middle of the SNAP px cell he stands in, and nothing of this seat in it: no panels, no sidebar state, no
      px of camera drift. From documents, the zoom step, the window's size and the roller's cell alone, so seats whose views agree to within
      a cell and a zoom step get one block. LP.seatPlace as before (the table's arrangement, sides, order and one factor: SPLASHSAME);
   2. that block on THIS seat: moved with the roller by the few px he stands off his cell's middle (the usual case), else shifted as ONE
      piece into the seat's view (LP.seatPlace rigid: a few px of view give a few px of shift, never another arrangement), and only when
      that covers more than the canonical block does or lands on the seat's own panel, the seat's own search (as before: farther but
      clean, then smaller).
   The zoom and the roller's place are read off the view the moment is SHOWN on (planView): the action camera's shot while it is parked
   away (the same shot on every seat of one window size; the live view drifts while a shot is held and differs per seat by the users' own
   views once it goes home), else the live view. Seats that look at the board differently (another zoom, another window, another part of
   the map) still place the one table block each on what they see: provisional SPLASHBLOCK-1 */
export const SNAP = 64;
export const CANON_FREE = 0.01, CANON_COVER = 0.03, CELL_HOLD = 12;
export const SHARE_REACH = SNAP / 2 + CELL_HOLD;   // SPLASHSEAT: how far a seat's roller may stand off his cell's middle (canonSeat)
export const RIM_W = 0.1;   // SPLASHSEAT: a told box's rim, per px2 (a fifth of the box itself: a corner of it, 1600 px2, still passes as clean)
export const ZOOM_STEP = 1.025;
export const quantZoom = (z) => { const s = Math.log(ZOOM_STEP); return Math.exp(Math.round(Math.log(Math.max(0.02, Number(z) || 1)) / s) * s); };
/* the view a screen moment is laid out on: { x, y, scale, shot } (scene point in the middle of the window, zoom) */
export function planView() {
  const C = globalThis.canvas, st = C?.stage;
  try {
    const mm = globalThis.game?.modules?.get?.('moinen-maps'), d = mm?.active ? mm.api?.directorStage?.status?.() : null, p = d?.parked;
    if (p && d.home && [p.x, p.y, p.scale].every(Number.isFinite) && p.scale > 0 && st?.position && Number.isFinite(st.position.x)) return { x: p.x, y: p.y, scale: p.scale, shot: true };
  } catch (e) { /* no map, no shot */ }
  const z = Number(st?.scale?.x) || 1;
  return st?.pivot && Number.isFinite(st.pivot.x) ? { x: st.pivot.x, y: st.pivot.y, scale: z } : { x: 0, y: 0, scale: z };
}
/* a scene point on the plan view, client px (the live view: the stage's own transform) */
export function planClient(q, pv) {
  if (!pv?.shot) return toClient(q);
  try { const r = canvas.app.view.getBoundingClientRect(), o = canvas.stage.position; return { x: r.left + o.x + (q.x - pv.x) * pv.scale, y: r.top + o.y + (q.y - pv.y) * pv.scale }; } catch (e) { return toClient(q); }
}
/* the canonical seat of a zoom step, a window size and the roller's cell (client px of this window; at = the roller's middle on the plan
   view): { hero, safe, avoid, proj, zoom, W, H, ox, oy, scene(q) } */
export function canonSeat(hero, targets, star, zq, W, H, at, keep = null, sh = null) {
  const C = globalThis.canvas, gs = C?.dimensions?.size ?? C?.grid?.size ?? 100;
  /* keep: the cell this moment was laid out in a moment ago (seen live: the roller on a cell's edge, 445.9 and 448.9 px on two layouts of
     one moment, 448 the edge: the moment's block jumped between two arrangements on one seat). It stays in that cell while the roller is
     within CELL_HOLD px past its edge */
  const held = keep && keep.zq === zq && Math.abs(at.x - keep.x) <= SNAP / 2 + CELL_HOLD && Math.abs(at.y - keep.y) <= SNAP / 2 + CELL_HOLD;
  const hb = docBox(hero, gs), cx = held ? keep.x : (Math.floor(at.x / SNAP) + 0.5) * SNAP, cy = held ? keep.y : (Math.floor(at.y / SNAP) + 0.5) * SNAP;
  const proj = (b) => ({ x: ((b.l + b.r) / 2 - hb.x) * zq + cx, y: ((b.t + b.b) / 2 - hb.y) * zq + cy, l: (b.l - hb.x) * zq + cx, t: (b.t - hb.y) * zq + cy, r: (b.r - hb.x) * zq + cx, b: (b.b - hb.y) * zq + cy });
  const win = { l: 2, t: 2, r: W - 2, b: H - 2 };
  const band = { l: Math.max(win.l, SP.RESERVE.l), t: Math.max(win.t, SP.RESERVE.t), r: Math.min(win.r, W - SP.RESERVE.r), b: Math.min(win.b, H - SP.RESERVE.b) };
  if (band.r - band.l < 0.4 * W || band.b - band.t < 0.4 * H) Object.assign(band, win);      // a tiny window: the whole of it (seatBand)
  const cv = { proj, zoom: zq, W, H, ox: 0, oy: 0 };
  /* SPLASHSEAT: the table's list (every seat's panels, windows and chat column: seat-share.mjs) as zones of this window: each box as told
     (OWN_W) and a rim round it SHARE_REACH wide (RIM_W). The block goes with the roller, who stands up to SHARE_REACH off his cell's
     middle on a seat, while a panel stays where the window has it: a block clean of the rim here is off the panel itself on every seat of
     the cell. The rim weighs little: where nothing is clean the block rather stands in a rim than on a bystander */
  const zones = (sh?.rects ?? []).flatMap((q) => [{ ...q, w: OWN_W, at: 'seat' }, { l: q.l - SHARE_REACH, t: q.t - SHARE_REACH, r: q.r + SHARE_REACH, b: q.b + SHARE_REACH, w: RIM_W, at: 'seat', rim: true }]);
  return { ...cv, cell: { zq, x: cx, y: cy }, hero: proj(hb), safe: band, avoid: [...sharedScreenAvoid(hero, false, targets, star, cv), ...zones], scene: (q) => ({ x: hb.x + (q.x - cx) / zq, y: hb.y + (q.y - cy) / zq }) };
}
/* SPLASHBLOCK: what a block really draws, part by part (the layout's px): each part's letters' boxes and their standing ink. The block's
   outline (rect) is the union of its parts with their entrance room: a split block's outline spans whatever its parts frame (live: the
   roll's critical framed the fighters, word above and caption below, and its outline covered the struck token and most of the view) */
/* SPLASHSEAT: a placed block moved in one piece (its items, its parts, its outline, its gauge) */
export const NUDGE = 16, NUDGE_MAX = 128, PART_NUDGE_MAX = 192;
export function shiftPart(lay, i, dx, dy) {
  const mv = (q) => ({ ...q, l: q.l + dx, t: q.t + dy, r: q.r + dx, b: q.b + dy });
  const parts = lay.parts.map((q, j) => (j === i ? mv(q) : q));
  return { ...lay, items: lay.items.map((it, n) => (lay.pi[n] === i && it.x != null ? { ...it, x: it.x + dx, y: it.y + dy } : { ...it })), parts,
    rect: { ...lay.rect, l: Math.min(parts[0].l, parts[1].l), t: Math.min(parts[0].t, parts[1].t), r: Math.max(parts[0].r, parts[1].r), b: Math.max(parts[0].b, parts[1].b) },
    ...(lay.gauge && lay.gpi === i ? { gauge: { ...lay.gauge, x: lay.gauge.x + dx, y: lay.gauge.y + dy } } : {}),
    ...(Array.isArray(lay.d) && lay.d.length === 2 ? { d: lay.d.map((d, j) => (j === i ? { dx: d.dx + dx, dy: d.dy + dy } : d)) } : {}) };
}
export function shiftLay(lay, dx, dy) {
  const mv = (q) => (q && Number.isFinite(q.l) ? { ...q, l: q.l + dx, t: q.t + dy, r: q.r + dx, b: q.b + dy } : q);
  return { ...lay, items: lay.items.map((it) => (it.x == null ? { ...it } : { ...it, x: it.x + dx, y: it.y + dy })), rect: mv(lay.rect), ...(lay.parts ? { parts: lay.parts.map(mv) } : {}),
    ...(lay.gauge ? { gauge: { ...lay.gauge, x: lay.gauge.x + dx, y: lay.gauge.y + dy } } : {}), ...(Array.isArray(lay.d) ? { d: lay.d.map((d) => ({ dx: d.dx + dx, dy: d.dy + dy })) } : {}) };
}
export function partBoxes(lay) {
  if (!lay?.items?.length) return lay?.rect && Number.isFinite(lay.rect.l) ? [{ ...lay.rect }] : [];
  const parts = lay.parts?.length === 2 ? lay.parts : [lay.rect], out = parts.map(() => ({ l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }));
  const near = (x, y) => { let bi = 0, bd = Infinity; parts.forEach((q, i) => { const dd = Math.hypot(Math.max(0, q.l - x, x - q.r), Math.max(0, q.t - y, y - q.b)); if (dd < bd) { bd = dd; bi = i; } }); return bi; };
  const pi = parts.length === 2 && lay.pi?.length === lay.items.length ? lay.pi : null;
  for (let n = 0; n < lay.items.length; n++) {
    const it = lay.items[n];
    if (!(it.w > 0) || it.x == null) continue;
    const r = out[pi ? pi[n] : near(it.x, it.y)], st = it.room?.stand ?? { l: 2, r: 2, u: 2, d: 2 };
    r.l = Math.min(r.l, it.x - it.w / 2 - st.l); r.r = Math.max(r.r, it.x + it.w / 2 + st.r); r.t = Math.min(r.t, it.y - it.h / 2 - st.u); r.b = Math.max(r.b, it.y + it.h / 2 + st.d);
  }
  if (lay.gauge) { const g = lay.gauge, r = out[pi && lay.gpi != null ? lay.gpi : near(g.x + g.w / 2, g.y + g.h / 2)]; r.l = Math.min(r.l, g.x); r.t = Math.min(r.t, g.y); r.r = Math.max(r.r, g.x + g.w); r.b = Math.max(r.b, g.y + g.h); }
  return out.filter((r) => Number.isFinite(r.l));
}
export function sharedTokenBox(tok) { try { const C = globalThis.canvas, gs = C?.dimensions?.size ?? C?.grid?.size ?? 100; return projBox(docBox(tok, gs)); } catch (e) { return null; } }
/* CRITPEAK: is a token's document box (not its swaying mesh) inside the standard view of this view by at least half of it? */
export function mapScaleOk() {
  const C = globalThis.canvas, gs = C?.dimensions?.size ?? C?.grid?.size ?? 100;
  const zoom = Math.max(0.02, Number(C?.stage?.scale?.x) || 1), m = GRID_VH * gs * zoom / SP.REF_VH;
  return m >= LP.MAP_BAND[0] && m <= LP.MAP_BAND[1];
}
export function boardInView(tok) {
  const q = sharedTokenBox(tok);
  if (!q) return false;
  const s = SP.standardRect(window.innerWidth, window.innerHeight);
  const ix = Math.max(0, Math.min(q.r, s.r) - Math.max(q.l, s.l)), iy = Math.max(0, Math.min(q.b, s.b) - Math.max(q.t, s.t));
  return ix * iy >= 0.5 * Math.max(1, (q.r - q.l) * (q.b - q.t));
}
export function standardSafe(p = null) { return SP.standardRect(window.innerWidth, window.innerHeight, p); }   // p: the client point the moment describes

export function sharedScreenAvoid(hero, full, targets = [], star = null, cv = null) {
  const out = [];
  const C = globalThis.canvas, gs = C?.dimensions?.size ?? C?.grid?.size ?? 100;
  /* SPLASHBLOCK: cv = the canonical seat (canonSeat): its projection of a scene box, its zoom and its window; else this seat's live view */
  const projBox = cv?.proj ?? liveProj, W = cv?.W ?? window.innerWidth, H = cv?.H ?? window.innerHeight, zoomNow = cv?.zoom ?? (C?.stage?.scale?.x || 1);
  const sharedTokenBox = (tok) => { try { return projBox(docBox(tok, gs)); } catch (e) { return null; } };
  /* CAPSTAR: on this seat's screen the engine sizes the cut-in by THIS window's short side */
  if (star) { const q = sharedTokenBox(star.tok); const s = q && starAvoid(star, q, Math.max(q.r - q.l, q.b - q.t), Math.min(window.innerWidth, window.innerHeight)); if (s) out.push(s); }
  for (const t of C?.tokens?.placeables ?? []) {
    /* CRITPEAK (ADVX 3: the critical's caption lines across the target's face): the roll's target weighs as much as the hero, every other
       token is heavy too (a pin may give way, a token never) */
    try { const d = docOf(t); if (!d || d.hidden || sameTok(t, hero)) continue; const q = projBox(grow(docBox(t, gs), 0.06 * gs)); if (q) out.push({ ...q, w: targets.includes(t.id) ? LP.TARGET_W : LP.OTHER_W }); } catch (e) { /* one token */ }
  }
  for (const n of C?.notes?.placeables ?? []) { try { if (!docOf(n)) continue; const q = projBox(noteBox(n, gs)); if (q) out.push(q); } catch (e) { /* one pin */ } }
  for (const b of zoneBadges(zoomNow).shared) { const q = projBox(b); if (q) out.push({ ...q, w: BADGE_W }); }   // SPLASHCLEAR: the zone badges every seat sees
  for (const z of SP.panelZones(W, H)) out.push({ ...(cv ? { ...z, l: z.l + cv.ox, t: z.t + cv.oy, r: z.r + cv.ox, b: z.b + cv.oy } : z), w: UI_WEIGHT });   // the party panel's corner, the same zone on every seat
  if (full && hero) { const h = sharedTokenBox(hero); if (h) out.push({ ...grow(h, Math.max(10, 0.15 * (h.r - h.l))), w: 50 }); }   // the drawn art (hair, a fist) reaches past the token's box; the hero weighs most
  return out;
}

/* SPLASHCLEAR: a seat's own panel weighs OWN_W per px2 (a token 10 / 50, a pin 1): a panel is big, so any real overlap still is not clean and
   moves the block, but where nothing is clean a bystander's art is spared first (tried 2: the crowded board's pushed result moved from the
   party cards onto a bystander, 23 % -> 31 % of its box).
   Tokens hidden from the players (and zone badges shown to the GM only) are NOT obstacles of the GM's seat: tried, they moved the GM's block
   off the place every player kept (samepic S2: the GM's and the player's picture must be one), and the block's side on the GM's screen would
   still tell nothing to a player, but the table's one picture is the contract. Provisional SPLASHCLEAR-3 (combat-questions) */
export const OWN_W = 0.5;
