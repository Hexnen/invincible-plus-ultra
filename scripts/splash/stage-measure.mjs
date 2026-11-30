/* scripts/splash/stage-measure.mjs -- the measuring helpers of a lettered moment (the memo key, the measured box, the engine's options), the
   scene boxes of documents (tokens, notes) the shared layout reads, and the scene <-> client point conversions.
   Moved unchanged out of stage.mjs by cleanup C7 (IPU-27). Only declarations that hold no state and read none of stage.mjs's state (the
   letters engine, the layer, the window area, the memos and logs stay there), so a test that loads a fresh stage.mjs?query instance still
   gets a fresh state; stage.mjs imports this file and re-exports every name it exported before. */
import * as S from "./splash.mjs";
import * as LP from "./letter-plan.mjs";

export function toScene(p) {
  try { const r = canvas.app.view.getBoundingClientRect(), q = canvas.stage.toLocal({ x: p.x - r.left, y: p.y - r.top }); return { x: Math.round(q.x), y: Math.round(q.y) }; } catch (e) { return null; }
}
export function toClient(q) {
  try { const r = canvas.app.view.getBoundingClientRect(), g = canvas.stage.toGlobal(q); return { x: r.left + g.x, y: r.top + g.y }; } catch (e) { return null; }
}

/* CRITLATE: a key that only equal inputs share (non-finite numbers kept apart; functions, DOM nodes and tokens make the input unkeyable: null) */
export function memoKey(v) {
  let bad = false;
  const s = JSON.stringify(v, (k, x) => {
    if (typeof x === 'number') return Number.isFinite(x) ? (Object.is(x, -0) ? '§-0' : x) : `§n:${x}`;
    if (x === undefined) return '§u';
    if (typeof x === 'function' || typeof x === 'symbol' || typeof x === 'bigint') { bad = true; return null; }
    if (x && typeof x === 'object' && !Array.isArray(x) && Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null) { bad = true; return null; }
    return x;
  });
  return bad ? null : s;
}

export const measureFn = (it, S) => (it._m ? { w: it._m.w * S, h: it._m.h * S, grow: it._m.grow ?? 1, ...LP.roomOf(it._m, S) } : LP.estimateBox(it, S));
export function engineOpts(it, base, hands) {
  const o = {
    mood: it.mood, sound: it.sound, hold: it.hold, rotation: it.rotation || 0, reduced: S.isReduced(), magnitude: it.magnitude,
    seed: LP.seedOf(base.seed, it.role), avoid: hands.slice(), anchor: 'center'
  };
  if (Number.isFinite(base.from) && it.from != null) o.from = base.from;
  else if (Number.isFinite(it.from)) o.from = it.from;
  if (it.colors) o.colors = it.colors.slice();
  if (it.hand) o.hand = { ...it.hand };
  /* MAPSEAT (ADVX 18, the map word low in contrast among the map's drawings): NOT solved here. The engine's paper rim (look.outline
     "sticker") was tried on the board's sound words: it separates them from dark and mid ground, but the engine strokes it OVER the word's
     coloured duplicate block, which then vanishes (offline render, 2026-11-15), against the owner's look ruling (a word is set off by its
     duplicated block more often than by a light outline). Engine request: a light rim painted UNDER the duplicate (MAPSEAT-4).
     CALLERS: answered by engine 1.9.12 (RIMUNDER): every invincible WORLD word now gets an ink rim under its whole lettering by default
     (look.rim "auto" = ink in world space, none on the screen), so the map block's words have it without an option here; the rim is not
     in the measured hold box (about 0.07 of the cap + the keyline): the block's pad holds it (check-callers M). */
  for (const k of ['in', 'out', 'holdKind']) if (it[k]) o[k] = it[k];
  if (it.kind) o.kind = it.kind;   // WORDPOOL2: the engine's motion row of the word's own sound (letter-plan kindOf); the same on every seat
  return o;
}
export const SIDE_FROM = { above: 90, below: -90, right: 180, left: 0, focus: 90 };

/* ---- FXLD2 (ADVD2 1, 3): ONE moment for the table.
   On a map layer the block is laid out in SCENE units from what every seat shares: the hero token's document (not its animated mesh),
   the scene rectangle, the grid size, the other tokens nobody hides and the map note pins. Nothing of this seat's window (size, zoom,
   pan, bars, chat card, the engine's or our client Scale) enters that layout, so the GM and every player see the block at the same
   scene position and size. One seat's bars are not avoided there: they differ per seat, and on the map the block is part of the board
   (it pans and zooms with it).
   On the screen layers what is shared is the content (the same words in the same hand: seeded by the message), the timing (the shared
   start, beat.mjs, and the table's Duration) and the size class (a share of the window height); the place follows each seat's own
   view: by the token where that seat sees it, off that seat's bars, panels, neighbours, pins and resting dice. */
/* a map moment is sized as on a window GRID_VH grid squares tall: a mid roll's word is about half a square tall, a critical's more than
   a square (live, The Warehouse: a 350 px grid seen at zoom 0.75 shows about 4 squares in 1080 px; 10.8 made the words 2.6x too big) */
export const GRID_VH = 4.5;   // live 2026-11-13: 5 left no clean place by a roller with neighbours and a pin round him
export const MAPSEAT_WIDE = 3;   // MAPSEAT (provisional MAPSEAT-3): how much wider than the board window a crowded board looks for room
export const docOf = (t) => t?.document ?? null;
export function docBox(t, gs) {
  const d = docOf(t) ?? {};
  const x0 = d.x ?? t.x ?? 0, y0 = d.y ?? t.y ?? 0, w = (d.width ?? 1) * gs, h = (d.height ?? 1) * gs;
  const k = Math.max(1, Math.abs(d.texture?.scaleX ?? 1), Math.abs(d.texture?.scaleY ?? 1));
  const cx = x0 + w / 2, cy = y0 + h / 2;
  return { x: cx, y: cy, l: cx - w / 2 * k, t: cy - h / 2 * k, r: cx + w / 2 * k, b: cy + h / 2 * k };
}
export const grow = (b, p) => ({ ...b, l: b.l - p, t: b.t - p, r: b.r + p, b: b.b + p });
export function noteBox(n, gs = 100) {
  const d = docOf(n) ?? n, s = Number(d.iconSize) > 0 ? Number(d.iconSize) : 40;
  const q = { l: d.x - s * 0.6, t: d.y - s * 0.6, r: d.x + s * 0.6, b: d.y + s * 1.1 };   // the icon and its label under it
  /* a moinen-maps pin stands on the note's point and rises about 1.1 grid squares above it, 0.8 square wide (live, The Warehouse,
     350 px grid: the head and stem about 275 x 375 px; its container, 457 x 497 px, also holds the faint ground ripple, which a word
     may cross; the icon size said 40). Read from the document, not from the drawing: a seat that does not draw the pin must still
     lay the block out the same way. */
  if (d.flags?.['moinen-maps']?.pin) { q.l = Math.min(q.l, d.x - 0.42 * gs); q.r = Math.max(q.r, d.x + 0.42 * gs); q.t = Math.min(q.t, d.y - 1.15 * gs); q.b = Math.max(q.b, d.y + 0.1 * gs); }
  return q;
}
export const sameTok = (a, b) => !!a && !!b && (a === b || (a.id != null && a.id === b.id));
