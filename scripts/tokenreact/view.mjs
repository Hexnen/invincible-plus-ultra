/* scripts/tokenreact/view.mjs -- the view in screen px (world <-> screen, the safe rect, other tokens), the plan of a reaction's words, their
   measuring, following and play, the impact cut-in, the ink of the roll's block and what ends a word this seat may no longer see.
   Moved unchanged out of main.mjs by cleanup C7 (IPU-28); main.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Its state (the view's cache and frame) lives here; the maps it reads (playing, ...) stay in main.mjs and are shared by import. */
import * as P from "./pure.mjs";
import * as Lay from "./layout.mjs";
import { t } from "./lang.mjs";
import * as TokAnim from "../tokenanim/main.mjs";
import { standardRect, panelZones, dockZone, REF_VW, REF_VH } from "../same-picture.mjs";
import * as Dir from "../direct.mjs";
import { KEY, LAYERS, QUEUE_MAX, REACT_HOOK, engine, seen, playing, get, once, seatOf, entry, LATE_MAX, shared, isCaptioned, reduced, shrink } from "./main.mjs";

/* ---------- the view in screen px (client px, as getBoundingClientRect): world <-> screen, the safe rect, other tokens ---------- */
/* SAMEPIC (live, lane 5, 2026-11-14): #chat-notifications and #invincible-party are transparent regions as tall as the window (the chat
   column 1236..1536 with the sidebar closed, 936..1236 with it open; the party region 0..240 or 96..336 x 488..790 by the user's peek
   state); read whole they cut the view or pushed the word on one seat only (KA-THOOM!! smaller on the player with the sidebar open). Only
   what is drawn there counts: a chat card popped up, the party's cards */
const CARD_SEL = ["#chat-notifications .chat-log > li", "#chat-notifications .chat-message"];
const BARS_SEL = ".mm-cin > div";      // the map's cinematic letterbox bars (the action camera's shot)
const COVER_SEL = ["#sidebar", "#hotbar", "#players", "#scene-controls", "#controls", "#scene-navigation", "#navigation", ...CARD_SEL, "#chat-message",
  "#ui-bottom #chat-form", "#invincible-tactics-dock", "#invincible-combat-bar", BARS_SEL];
/* floating panels that do not hug an edge (cutting the view by them would waste half of it): a side that lands on one costs like a
   token's face, so the word takes another side (seen in the FXLT recording: a fall's "BĘC!" ran under the challenge cards) */
const PANEL_SEL = ["#ich-dock", "#invincible-turn-tray", ...CARD_SEL,
  /* FXLT2 (ADVT2 6): the map's VRAM meter and pins / filter panel, the party cards, the GM's desk (the splash's own list, splash/stage.mjs) */
  ".mm-vram", "#mm-vram", "#mm-filter", ".mm-filter", "#invincible-party li", "#invincible-tactics-desk:not(.igd-collapsed) .igd",
  /* CROWDKO (live take L: a crowd's word stood on the party panel's title on the 1366 x 768 seat): the party panel's title and button */
  "#invincible-party .ipt-handle", "#invincible-party .ipb-party-btn"];
/* CROWD2: may a pin only the GM may open move a reaction on the GM's seat? No (the same picture on every seat; a pin hides nothing); a switch
   for the owner's answer to CROWD2-1 */
export const SEAT_ONLY_PINS = false;
/* CROWD2 (live probe, lane 5: the KA "-2" over Omni-Man shrank to 0.52 and slid left on the GM only, the crowd's word to 0.92): the map's VRAM
   meter is the GM's own (moinen-maps client setting vramMeter, "auto" = shown to the GM), folded at its default spot under the scene controls,
   and the GM's local guard moved what it covered. Its folded default place (as on the reference window, measured live) is now a shared zone
   on every seat, as the party cards and the challenges' panel are: a word keeps off it everywhere, so the GM's guard finds nothing left to
   move. A meter dragged away or unfolded still moves the word on the GM's seat only (CROWD2-6) */
const METER_ZONE = Object.freeze({ l: 92, t: 88, r: 364, b: 148 });
/* SPLASHBLOCK (repeated real fights on two seats with equal windows on one camera shot: once the roll's block no longer squeezed the blow's
   word to 0.35 of its size, the word took the side the table chose, right of the struck token, on the player's seat, and on the GM's seat
   the GM's own guard moved it above: 4 of 6 fights): the GM's desk is the GM's own, open through a fight under the challenges' panel, and
   with the GM's sidebar folded (the lane's GM; the desk hugs the window's edge) its left end stands DESK_ZONE.w px inside the standard view
   (live: 1194..1542 x 300..491 on 1600 x 900, the standard view ending at 1244). That end, as measured, is a shared zone on every seat
   while a fight is on (body.ita-tactics), as the map meter's place is (CROWD2): a word keeps off it everywhere, so the GM's guard finds
   nothing left to move. A desk grown by a card's rows, or one beside an open sidebar, still moves the word on the GM's seat only.
   Provisional SPLASHBLOCK-5 */
export const DESK_ZONE = Object.freeze({ w: 52, gap: 19, h: 192 });
export function deskZone(dock, on) { return on && dock ? { l: dock.r - DESK_ZONE.w, t: dock.b + DESK_ZONE.gap, r: dock.r, b: dock.b + DESK_ZONE.gap + DESK_ZONE.h } : null; }
export const view = {
  at: 0, cache: null,
  ok: () => !!globalThis.canvas?.stage?.toGlobal && !!canvas.app?.view?.getBoundingClientRect,
  rect() { const r = canvas.app.view.getBoundingClientRect(); return { l: Math.max(0, r.left), t: Math.max(0, r.top), r: Math.min(globalThis.innerWidth ?? r.right, r.right), b: Math.min(globalThis.innerHeight ?? r.bottom, r.bottom), ox: r.left, oy: r.top }; },
  /* the safe rect, measured at most every 100 ms (the letterbox bars slide in over ~0.4 s) */
  safe() {
    /* KOSAME: a moment planned on the user's own view (planFrame) does not count the action camera's letterbox bars (they come and go with
       the shot, on each seat at its own instant); follow() still keeps the drawn word out from under them, live */
    const t = Date.now(), home = !!this.frame;
    if (home ? this.cacheH && t - this.atH < 100 : this.cache && t - this.at < 100) return home ? this.cacheH : this.cache;
    const v = this.rect(), covers = [];
    for (const sel of COVER_SEL) for (const el of home && sel === BARS_SEL ? [] : document.querySelectorAll?.(sel) ?? []) {
      try { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && getComputedStyle?.(el)?.visibility !== "hidden") covers.push({ x: r.left, y: r.top, w: r.width, h: r.height }); } catch { /* skip */ }
    }
    const s = P.safeRect(v, covers);
    if (home) { this.atH = t; this.cacheH = s; } else { this.at = t; this.cache = s; }
    return s;
  },
  panelsCached() { const t = Date.now(); if (!this.pc || t - this.pat > 250) { this.pc = this.panels(); this.pat = t; } return this.pc; },
  panels() { return [...this.blocks(), ...this.zones(), ...this.ownPanels()]; },      // SAMEPIC: the shared zones too, so every seat's follow clamps alike
  /* FIN-CALLERS (FXIT-S2): the roll splash's moments standing now (its own blocks, asked on REACT_HOOK): a word does not go under them.
     SAMEPIC: the splash lays its block out from shared data, so its block counts as shared */
  blocks() {
    const out = [];
    /* SPLASHBLOCK: the splash tells its blocks part by part (what its letters cover, not the outline round a split block) and, where it has
       one, each block's SCENE rect as every seat shares it (`scene`, alongside `blocks`) */
    const scene = [];
    try { const blocks = []; Hooks.callAll(REACT_HOOK, { phase: "place", blocks, scene }); blocks.forEach((b, i) => { if (b && b.r > b.l && b.b > b.t) { const sc = scene[i]; out.push({ x: b.l, y: b.t, w: b.r - b.l, h: b.b - b.t, k: P.SLOT_K.panel, ...(sc && sc.r > sc.l && sc.b > sc.t ? { sc } : {}) }); } }); } catch { /* no splash */ }
    /* KOSAME (seen live: the GM's block and the player's stood ~200-500 px apart on the same moment): a map moment's block is its scene block
       projected on this seat's LIVE view (the action camera's). A moment laid out on another view (planFrame) takes it through the scene
       into that view, as its token is */
    if (this.frame && out.length) {
      const v = this.rect(), was = this.frame;
      return out.map(({ sc, ...q }) => {
        /* SPLASHBLOCK (seen live: the two seats' screen blocks, a few to some hundred px apart on their screens, gave the reaction another
           side and size per seat): a block with a shared scene rect is planned round THAT, the same on every seat; this seat's own block
           (shifted into its view, moved off its panel) still pushes the drawn word live (follow) */
        const a = sc ? { x: sc.l, y: sc.t } : canvas.stage.toLocal({ x: q.x - v.ox, y: q.y - v.oy }), c = sc ? { x: sc.r, y: sc.b } : canvas.stage.toLocal({ x: q.x + q.w - v.ox, y: q.y + q.h - v.oy });
        const A = P.frameScreen(a, was, canvas.stage.position), C = P.frameScreen(c, was, canvas.stage.position);
        return { ...q, x: v.ox + A.x, y: v.oy + A.y, w: C.x - A.x, h: C.y - A.y };
      });
    }
    return out.map(({ sc, ...q }) => q);
  },
  /* SAMEPIC: the corner panels' shared zones (same-picture.mjs PANEL_ZONES: the party cards, as on the reference window), the same on
     every seat with this view */
  zones() {
    try {
      const W = globalThis.innerWidth ?? 1600, H = globalThis.innerHeight ?? 900, zs = panelZones(W, H);
      /* the challenges' panel moves with the sidebar (live: a word over Mauler B took 0.7 of its size on the seat whose sidebar was open) */
      const el = document.querySelector?.("#ich-dock"), d = el ? dockZone(W, H, el.getBoundingClientRect()) : null;
      if (d) zs.push(d);
      const dk = deskZone(d, !!document.body?.classList?.contains?.("ita-tactics"));
      if (dk) zs.push(dk);
      const ox = W / 2 - REF_VW / 2, oy = H / 2 - REF_VH / 2;
      zs.push({ l: ox + METER_ZONE.l, t: oy + METER_ZONE.t, r: ox + METER_ZONE.r, b: oy + METER_ZONE.b });
      return zs.map((z) => ({ x: z.l, y: z.t, w: z.r - z.l, h: z.b - z.t, k: P.SLOT_K.panel, push: true }));      // CROWD2: follow() pushes off it on every seat
    } catch { return []; }
  },
  /* this seat's own floating panels (the GM's desk, the party cards, the map's meters): a word is never hidden under them, but they move it
     on this seat only (SAMEPIC tier 3) */
  ownPanels() {
    const out = [];
    for (const sel of PANEL_SEL) for (const el of document.querySelectorAll?.(sel) ?? []) {
      try { const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && getComputedStyle?.(el)?.visibility !== "hidden") out.push({ x: r.left, y: r.top, w: r.width, h: r.height, k: P.SLOT_K.panel }); } catch { /* skip */ }
    }
    return out;
  },
  /* CROWD (ADVX 12: "-9" and a Resolve word on a map note pin): the scene's note pins (the map's pins are notes too). A pin every player may
     open is a shared obstacle (pure pinPublic: its data is on every seat, drawn there or not); a pin only the GM may open moves the word on
     a seat that draws it (local) */
  pins() {
    const shared = [], local = [];
    if (!this.ok()) return { shared, local };
    try {
      for (const n of canvas.notes?.placeables ?? []) {
        const d = n.document; if (!d) continue;
        const b = n.bounds, z = this.zoom();
        let r;
        if (b && b.width > 0 && b.height > 0) { const a = this.toScreen({ x: b.x, y: b.y }); r = { x: a.x, y: a.y, w: b.width * z, h: b.height * z }; }
        else { const s = (Number(d.iconSize) || 40) * z, a = this.toScreen({ x: d.x, y: d.y }); r = { x: a.x - s / 2, y: a.y - s / 2, w: s, h: s }; }
        const acc = d.page ?? d.entry;
        const pub = P.pinPublic({ ownership: acc?.ownership ?? null, hasEntry: !!acc, authorGM: d._source?.author == null ? false : d.author?.isGM ?? true });
        const q = { ...r, k: P.PIN_K, id: `note:${d.id}` };
        if (pub) shared.push(q); else if (n.visible !== false && n.renderable !== false) local.push(q);
      }
    } catch (err) { once(err); }
    return { shared, local };
  },
  /* CROWDKO (ADVS2 D4: an enemy's "-2" stood on a zone's numbered badge): the map's zone badges (moinen-maps), read from its public zones
     API: a badge stands on its zone's label point at a fixed size on screen (display.mjs: radius min(19, max(8, 0.8 r zoom)) CSS px, a
     shaped badge up to ~1.2 of that). Shown to every seat -> shared; shown to the GM only -> the GM seat's own. Badges shown only under the
     pointer are not read (no fixed place) */
  badges() {
    const shared = [], local = [];
    if (!this.ok()) return { shared, local };
    try {
      const api = game.modules.get("moinen-maps")?.active ? game.modules.get("moinen-maps").api?.zones : null;
      const Z = api?.zones?.(), lk = api?.look?.();
      if (!Z?.zones?.length || !lk || lk.numbers !== "always" || (lk.who !== "all" && lk.who !== "gm")) return { shared, local };
      /* SPLASHCLEAR: a badge in the zone's corner (the comic looks' default, the live Warehouse) where moinen-maps places it (display.mjs:
         geometry.cornerPoint(zone, min(0.9 label r, 0.55 grid)), on the public API) */
      const corner = lk.place === "corner", cp = api?.geometry?.cornerPoint, g = canvas.dimensions?.size ?? canvas.grid?.size ?? 100;
      if (corner && typeof cp !== "function") return { shared, local };
      const z = this.zoom();
      for (const q of Z.zones) {
        const l = q?.label; if (!l || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
        let p = l;
        if (corner) { try { p = cp(q, Math.min((Number(l.r) || 40) * 0.9, g * 0.55)); } catch (e2) { p = null; } }
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        const r = Math.min(19, Math.max(8, (Number(l.r) || 40) * 0.8 * z)) * 1.2, a = this.toScreen(p);
        (lk.who === "all" ? shared : local).push({ x: a.x - r, y: a.y - r, w: 2 * r, h: 2 * r, id: `zone:${q.id}` });
      }
    } catch (err) { once(err); }
    return { shared, local };
  },
  /* SAMEPIC: the standard view: the canvas view minus Foundry's bars as the same fixed band on every seat (same-picture.mjs RESERVE) */
  std(tr = null) { const r = canvas.app.view.getBoundingClientRect(), p = tr ? { x: tr.x + tr.w / 2 - r.left, y: tr.y + tr.h / 2 - r.top } : null, s = standardRect(r.width || globalThis.innerWidth || 1600, r.height || globalThis.innerHeight || 900, p); return { l: s.l + r.left, t: s.t + r.top, r: s.r + r.left, b: s.b + r.top }; },
  /* KOSAME: the view a moment is PLANNED on (null = the live one). See planFrame */
  frame: null,
  zoom: () => view.frame?.scale ?? (canvas.stage.scale?.x || 1),
  toScreen(p) { const v = this.rect(); if (this.frame) { const q = P.frameScreen(p, this.frame, canvas.stage.position); return { x: v.ox + q.x, y: v.oy + q.y }; } const g = canvas.stage.toGlobal(p); return { x: v.ox + g.x, y: v.oy + g.y }; },
  toWorld(p) { const v = this.rect(); if (this.frame) return P.frameWorld({ x: p.x - v.ox, y: p.y - v.oy }, this.frame, canvas.stage.position); return canvas.stage.toLocal({ x: p.x - v.ox, y: p.y - v.oy }); },
  tokRect(tok) { const a = this.toScreen({ x: tok.x, y: tok.y }), z = this.zoom(); return { x: a.x, y: a.y, w: (tok.w ?? 100) * z, h: (tok.h ?? 100) * z }; }
};
/* KOSAME (pure frameScreen): the view a moment is laid out on. While the map's action camera is away from the user's view (moinen-maps
   directorStage.status().home: where it goes back to) that view, not the camera's view of this instant (seats had the same view and still got
   another size and side: the camera went to the blow on one seat and not on the other, or was halfway). Else the live view. */
export function planFrame(items = []) {
  let base = null;
  try {
    const mm = game.modules?.get?.("moinen-maps");
    base = mm?.active ? P.cleanFrame(mm.api?.directorStage?.status?.()?.home) : null;
  } catch (err) { once(err); }
  base ??= liveFrame();
  /* KOSAME (seen live on lane 5, both seats panned alike before the attack: the director then moved the GM's own view to keep the acting
     token in sight, ~190 screen px, and the word took another side there): the users' own views may differ by the map's design (each seat's
     follow mode). A moment whose tokens stand well inside this seat's view is laid out with them in the middle of the view (pure
     centredFrame, at this seat's zoom), the same on every such seat; follow() still keeps the drawn word inside this seat's live view and
     off its panels. A moment near this seat's edge keeps this seat's view (its word goes inward). */
  try {
    const pts = [];
    for (const it of items) for (const t of it.cluster ? (it.members ?? []).map((m) => m.tok) : [it.tok]) { const c = t && !t.destroyed ? t.center : null; if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) pts.push(c); }
    if (base && pts.length) {
      const c = { x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length };
      const v = view.rect();
      return P.centredFrame(base, c, canvas.stage.position, v.r - v.l, v.b - v.t);
    }
  } catch (err) { once(err); }
  return base;
}
/* the live view as a frame (a plan remembers what it was laid out on: measure() fits the drawn word in the same view) */
const liveFrame = () => { try { const s = canvas.stage; return s?.pivot && s?.scale ? P.cleanFrame({ x: s.pivot.x, y: s.pivot.y, scale: s.scale.x }) : null; } catch { return null; } };
/* run fn laid out on the view f (null: the live view); never left set across an await */
export function inFrame(f, fn) {
  const was = view.frame;
  view.frame = f ?? null;
  try { return fn(); } finally { view.frame = was; }
}
/* CROWDKO: the tokens hidden from the players (GM seat: kept clean of by lettering only the GM's seat shows) */
export function hiddenRects() {
  const out = [];
  if (!view.ok()) return out;
  try { for (const t of canvas.tokens?.placeables ?? []) if (t.document?.hidden === true) out.push({ ...view.tokRect(t), id: t.id, kind: "tok" }); } catch (err) { once(err); }
  return out;
}
/* the tokens this seat sees near the moment (their faces count against a side) */
export function tokenRects(skip) {
  if (!view.ok()) return [];
  const out = [];
  /* PRIV (seen live on lane 5: beside a token the GM had hidden, the GM's word took another side and a smaller fit than the player's): a
     token hidden from the players is not an obstacle on any seat, so the word stands alike on the GM's seat and a player's */
  /* SAMEPIC (ADVX 9): every token nobody hides, whether THIS seat's vision shows it or not (the GM sees through every wall, a player does not:
     the same blow took another side per seat). As in the map splash's shared frame: a token hidden from the players never counts */
  try { for (const t of canvas.tokens?.placeables ?? []) if (!skip.has(t.id) && t.document?.hidden !== true) out.push({ ...view.tokRect(t), id: t.id, k: P.SLOT_K.token }); } catch (err) { once(err); }
  /* CROWD (seen in the crowd check: a token the GM hid, hit with a crowd, pushed the crowd's word aside on the GM's seat only): a hidden token
     lettered in this moment is no obstacle either (its own word still keeps off the others) */
  for (const id of skip) { const t = canvas.tokens?.get(id); if (t && view.ok() && t.document?.hidden !== true) out.push({ ...view.tokRect(t), id, k: P.SLOT_K.token }); }
  return out;
}

/* the size of one word on screen (FXLT, review 5): the kind's target, handed to the engine's own model as a scale */
/* SAMEPIC (ADVX 9: one hit 1.8x bigger on the player's seat): the engine's "legible" size model clamps every world word by THIS seat's window
   height, its usable width (the sidebar) and the number of world words alive here (the GM's seat has the numbers a player may not see, and
   more words alive shrink the ceiling): the words are now sized "screen" (cap height in CSS px, from the shared target alone), the engine's own
   Scale (a client setting) divided out, and the zoom handled here (follow) */
const engineK = (L) => { const k = Number(L?.prefs?.scale); return k > 0 ? k : 1; };
/* SIZEDEAD: ... and put back as part of the TABLE's size, where the layout counts it (the word's box, its ceilings, its place): the
   lettering's Size is the table's since engine 1.9.16 (one value on every seat), so it no longer breaks the one picture. An older engine
   (its Size each screen's own) keeps the old rule: divided out, not counted */
const tableScaleOf = (L) => { try { const k = Number(L?.table?.scale); return typeof L?.setTable === "function" && k > 0 ? k : 1; } catch { return 1; } };
const tableSizeOf = (L) => P.tableSize(get(KEY.size, "normal"), tableScaleOf(L));
/* SIZEDEAD (seen live, lane 5: with the table's size counted, a knock-down drew 61 px at "small", 43 at "normal", 37 at "large"): the
   scale's lower stop (0.2 of the engine's own size: the legible floor, ~80 px for a loud word on the reference view) held every loud
   word at ONE drawn size whatever the table chose, and only where it was drawn: its box, its ceilings and its place were those of the
   smaller size asked for, so the word stood up to a quarter bigger than the box the layout judged, and a bigger choice of the table
   (a bigger box, the same word) was shrunk harder by the layout. The floor is now part of a WORD's planned size (planOf: it moves with
   the table's size and stays under the ceilings), so a word is drawn at the size it was planned, judged and placed at; a number keeps
   the stop where it is drawn (held = true), moved with the table's size */
const naturalPx = (L, text, opts) => {
  try {
    const s = L.sizeOf?.(text, { ...opts, scale: 1, fit: "screen" });
    return s && Number.isFinite(s.natural) && Number.isFinite(s.sizeK) ? s.natural * s.sizeK : 0;
  } catch { return 0; }
};
function scaleFor(L, text, opts, targetPx, u = 1, held = true) {
  const px0 = naturalPx(L, text, opts);
  return px0 > 0 ? P.wordScale(targetPx / px0, u, held) / engineK(L) : 1;
}
/* SAMEPIC: the reference window (same-picture.mjs), not this one: two windows show the word at one size against its token */
export const vh = () => P.REF_VH;
const vw = () => P.REF_VW;
const ZOOM_FLOOR_PX = 15;      // a standing word shrinks with a zoom-out no further than this cap height (the engine's legible floor's minimum)
/* what one reaction draws and where: the cap heights, the scales, the group box (word + numbers + room for the motion) */
/* the screen box a reaction stands by, now: its token's, or a cluster's (CROWD: the box round all its members) */
function rectOf(it) {
  if (!view.ok()) return { x: 0, y: 0, w: 100, h: 100 };
  if (!it.cluster) return view.tokRect(it.tok);
  const rs = it.members.filter((m) => m.tok && !m.tok.destroyed).map((m) => view.tokRect(m.tok));
  if (!rs.length) return view.tokRect(it.tok);
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y)), x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, tokPx: Math.max(...rs.map((r) => Math.max(r.w, r.h))) };
}
export function planOf(L, it) {
  const tok = it.tok, lk = it.lk;
  /* SIZEDEAD: the table's size (the reactions' step x the lettering's Size): the word's wanted size, its floor and its ceilings */
  const user = tableSizeOf(L);
  const tokRect = rectOf(it);
  const tokPx = tokRect.tokPx ?? Math.max(tokRect.w, tokRect.h);
  const word = it.mode === "full" || it.mode === "mark";
  /* PRIV: a "mark" (a crowd's small word for a reaction whose number not every seat may show) keeps this seat's own number beside it: the
     word is the same on every seat, the number is the seat's (before, a reader's seat had the number alone where another seat had the word) */
  /* CROWDKO-2: a crowd's word holds up to FOLD.max tags of its members' folded numbers */
  const nMax = it.cluster && it.roomOf?.length ? Lay.FOLD.max : 2;
  const nums = it.mode === "silent" ? [] : (isCaptioned(tok.id) ? lk.numbers.filter((n) => n.stat !== "health") : lk.numbers).slice(0, nMax);
  /* a blow of a series stands a little bigger each step it has EARNED (CROWD: pure seriesStep, capped by the series' sum) */
  /* CROWD2: half of the growth for the rhythm (every blow of a series a little bigger), half for the rungs the damage earned (pure seriesGrow) */
  const grow = P.seriesGrow(lk.step ?? 0, lk.sstep ?? lk.step ?? 0);
  /* CROWD2: the growth applies to the size the series' first word stood at (after the legible floor, which swallowed a small growth: a -1's
     word stands at the floor), never over the cap */
  const ceilH = P.sizeCeil(tokPx, vh(), vw(), user).capH;
  let cap = word ? Math.min(ceilH, P.targetPx(lk.kind, lk.amt, lk.sizeWord ?? lk.word, tokPx, vh(), vw(), it.scale, user) * grow) : 0;
  /* CROWD (ADVX 17): a cluster's word is never under the crowd floor (far out the crowd reads as one event, not a heap of specks) */
  if (word && it.cluster) cap = Math.min(ceilH, Math.max(cap, P.crowdFloor(vh()) * user));
  const z0 = view.ok() ? view.zoom() : 1;
  const base = { space: "world", token: tok.document, anchor: "center", reduced: reduced(), fit: "screen", ...layer() };
  const wordOpts = word ? { ...base, mood: lk.mood, sound: lk.sound, magnitude: lk.magnitude, seed: it.seed, hold: lk.hold, rotation: lk.rotation, colors: lk.colors, ...(lk.hand ? { hand: lk.hand } : {}), ...lk.motion, ...(Number.isFinite(lk.from) ? { from: lk.from } : {}), ...(Number.isFinite(lk.dirSign) ? { dir: lk.dirSign } : {}) } : null;   // PALETTE: lk.hand = a pinned block (colour only); DIRECT: grows away from the attacker
  /* SIZEDEAD: the legible floor of a word (pure stopPx: a share of the engine's own size, times the table's size), under its ceiling */
  if (wordOpts) cap = Math.min(ceilH, Math.max(cap, P.stopPx(naturalPx(L, lk.word, wordOpts), user)));
  const numOpts = nums.map((n, i) => ({ ...base, mood: n.mood, sound: n.sound, hand: n.hand, colors: n.colors, magnitude: Math.max(0.3, lk.magnitude * 0.8), seed: `${it.seed}#n${i}`, rotation: word ? -lk.side * 3 : 0, in: n.in, holdKind: "boil", out: n.out }));
  let numCap = (word ? cap * P.SIZE_RULE.numK : P.basePx(tokPx, vh()) * P.SIZE_RULE.crowdNumK * 1.1 * user * it.scale);
  /* SIZEDEAD: a word's numbers hold their own floor in the plan too, never over their word (held where it was drawn, and moved with the
     table's size, a "-9" stood 141 px beside a 125 px word at the biggest choice). A number without a word keeps the stop where it is drawn */
  if (word && numOpts.length) numCap = Math.min(Math.max(cap, numCap), Math.max(numCap, P.stopPx(Math.max(...nums.map((n, i) => naturalPx(L, n.text, numOpts[i]))), user)));
  const aspect = word ? P.SIZE_RULE.aspect * ([...lk.word].length + 0.5) : 0;      // refined from the drawn word once it is up (follow)
  /* room for the motion: a rise leaves upward, and a power-up's letters may climb like stairs (seen in ADVT c4: "RAAA!" climbed out
     of the view by a whole cap) */
  const rising = ["rise", "grow"].includes(lk.motion.in) || lk.motion.out === "rise";
  /* PRIV: room for the numbers a reader's seat letters (it.room), so the word stands alike on every seat; this seat's own numbers fill it */
  /* (the room stays when the map's director captions this token's damage on this seat: whether it does differs per seat, seen live on lane 5,
     where the player's knock-down word stood bigger and elsewhere than the GM's) */
  /* CROWD2 (CROWD-11: a player's own number stood elsewhere than the GM's copy): the room is ALWAYS the reader's (not this seat's numbers
     when it has as many: a told number may have other digits), and each number takes the place of ITS track in that room (numIdx), so a seat
     that shows only the Resolve number puts it where every other seat has the Resolve number, not in the Health number's place */
  const room = word && (it.room?.length ?? 0) ? it.room.slice(0, nMax) : nums.map((n) => n.text);
  const gArgs = word ? { cap, aspect, nums: room, numCap, side: lk.side, up: (rising ? 0.6 : 0.4) + (lk.mood === "powerup" ? 0.6 : 0), down: lk.motion.in === "drop" ? 0.3 : 0.2 } : null;
  /* a number alone (a cluster's member, a crowd over the cap) holds the room of the numbers a reader's seat letters, as a word does (PRIV):
     the box every seat places is the same whatever numbers this seat may show (CROWD: a later unit's side must not depend on it) */
  const numRoom = !word && (it.room?.length ?? 0) ? it.room.slice(0, 2) : nums.map((n) => n.text);
  const numIdx = nums.map((n, i) => { const j = n.of && it.roomOf ? it.roomOf.slice(0, nMax).indexOf(n.of) : (it.roomStats ?? []).slice(0, 2).indexOf(n.stat); return j >= 0 ? j : Math.min(i, Math.max(0, (word ? room : numRoom).length - 1)); });
  let g = word ? P.group(gArgs)
    : P.group({ cap: numCap, aspect: 0, nums: numRoom, numCap, side: 0, up: 0.25, down: 0.15 });
  /* ALIGN (engine 1.9.1 recipe, owner: one accent): the word that gets the moment's impact does not flash on its own; the impact IS its
     accent and lands on its contact. Every seat passes the same (the event decides, not the seat), so the word's contact is one rule */
  if (wordOpts && (it.impact || it.folded)) wordOpts.flash = false;      // IMPCALL2: a folded blow's flash was the roll's
  if (wordOpts) wordOpts.scale = scaleFor(L, lk.word, wordOpts, cap, user, false);
  numOpts.forEach((o, i) => { o.scale = scaleFor(L, nums[i].text, o, numCap, user, !word); });
  const plan = { tokRect, tokPx, box: { w: g.w, h: g.h }, g, gArgs, z0, cap, numCap, user, nums, numIdx, wordOpts, numOpts, text: word ? lk.word : null, slot: "above", rect: () => rectOf(it),
    frame: view.frame ?? liveFrame() };      // KOSAME: the view it was laid out on (measure fits the drawn word in it)
  /* CROWD (ADVX 8: "THWUP!UP!": two words placed on letter-count estimates, then each re-fitted alone on its drawn box against the others'
     stale estimates): the word's drawn box is asked of the engine BEFORE it is placed (L.planFor: the same plan the word will play, with the
     table's options, reduced motion off, so every seat plans one box), so the whole moment is laid out once on real boxes and stays put */
  /* CALLERS (engine 1.9.11 L.measure): the same plan, plus the word's real entrance reach; the footprint (life + rim) pads the word's box */
  if (word && (L.measure || L.planFor)) {
    try {
      /* CALLERS2 (engine 1.9.18): measured at one device pixel per CSS px on every seat (view.dpr 1: the rim's pixel floor is the table's,
         not this screen's density); the size itself stays this seat's (a view without vw / vh / zoom keeps them) */
      const ro = { ...wordOpts, reduced: false, view: { dpr: 1 } };
      const m = L.measure ? L.measure(lk.word, ro) : null;
      const pl = m?.plan ?? L.planFor(lk.word, ro)?.plan;
      const hb = pl?._holdBox;
      if (hb && hb.w > 0 && hb.h > 0) {
        plan.gArgs = { ...gArgs, aspect: hb.w, tall: hb.h, pad: P.footPad(m, hb) };      // CALLERS2: the engine's standing footprint (m.stand)
        if (m?.reach && m.unit > 0) plan.reach = { l: m.reach.l / m.unit, r: m.reach.r / m.unit, u: m.reach.u / m.unit, d: m.reach.d / m.unit };
        g = P.group(plan.gArgs); plan.g = g; plan.box = { w: g.w, h: g.h };
        const f = P.fitDrawn({ cap, hbW: hb.w, hbH: hb.h, tokenPx: tokPx, vh: vh(), vw: vw(), u: user });
        if (f < 0.98) shrink(plan, f);
        plan.measured = true; plan.pre = true;
      }
    } catch (err) { once(err); }
  }
  return plan;
}
/* the world point of one member of a reaction's group, every frame: from its token's place now, on the side chosen at the start,
   pushed into the safe rect while the token is on screen (reviews 1, 7, 14) */
/* once the word is drawn its real shape replaces the letter-count estimate (the engine's plan of the word, contract h.plan; its hold box
   in cap heights): the numbers then stand right at its end, not over it (seen live: "-1" sat on the M of a wide WHAM!) */
function measure(plan, tok = null) {
  if (plan.measured || !plan.gArgs) return;
  const hb = plan.wordH?.plan?._holdBox;
  if (!hb || !(hb.w > 0) || !(hb.h > 0)) return;
  plan.measured = true;
  if (plan.kLoc < 0.999) { shrink(plan, 1 / plan.kLoc, true); plan.kLoc = 1; }      // SAMEPIC: the guard is fitted again below on the drawn box
  /* the drawn box over the limits: the word (live, its handle's scale is read every frame) and the numbers not yet started shrink with it */
  const f = P.fitDrawn({ cap: plan.cap, hbW: hb.w, hbH: hb.h, tokenPx: plan.tokPx ?? 100, vh: vh(), vw: vw(), u: plan.user ?? 1 });
  if (f < 0.98) shrink(plan, f);      // the numbers already started (they wait for the blow's instant) shrink too
  if (!plan.gArgs.pad && engine?.measure && plan.text) {      // CALLERS2: the footprint, measured by the engine when it was not before the play
    try { const m = engine.measure(plan.text, { ...plan.wordOpts, reduced: false, view: { dpr: 1 } }); const mh = m?.plan?._holdBox; if (mh) plan.gArgs = { ...plan.gArgs, pad: P.footPad(m, mh) }; } catch (err) { once(err); }
  }
  const regroup = () => { const g = P.group({ ...plan.gArgs, aspect: hb.w, tall: hb.h }); plan.g = g; plan.box = { w: g.w, h: g.h }; };
  regroup();
  /* FXLT2 (ADVT2 6, 10): the side was chosen on the letter-count estimate; with the drawn box known (the first frame) it is chosen again,
     so a wider or taller word than estimated does not land on a neighbour, a panel or another word */
  try {
    /* FXI-TOKEN (ADVI 5): fitted again, smaller when no side is free at this size; a series keeps its side only while it still fits */
    /* KOSAME: fitted again on the view the moment was laid out on (plan.frame), not on this instant's (the action camera may be on its way
       on one seat and not on another); a plan without one (no stage to read) keeps the old rule: only while the zoom is the planned one */
    if (plan.blocked && tok && view.ok() && !plan.ck && (plan.frame || Math.abs(view.zoom() / plan.z0 - 1) < 0.02)) inFrame(plan.frame, () => {      // CROWDKO: a place the layout chose stays
      const tr0 = view.tokRect(tok), fit = P.fitSame(tr0, plan.box, view.std(tr0), view.safe(), plan.blocked, plan.mine ?? [], { keep: plan.keep ?? null });
      if (fit.k < 0.999) { shrink(plan, fit.k); regroup(); }
      plan.slot = fit.slot; plan.same = fit.same; plan.moved = fit.moved ?? null;
      /* SAMEPIC: a live probe may collect the inputs of each fit (set globalThis.__samepicFit = [] in a console); nothing is kept otherwise */
      if (Array.isArray(globalThis.__samepicFit)) globalThis.__samepicFit.push({ pass: "drawn", name: tok.name, tok: tr0, box: plan.box, std: view.std(tr0), real: view.safe(), shared: plan.blocked, mine: plan.mine ?? [], keep: plan.keep ?? null, fit });
    });
  } catch (err) { once(err); }
}
function follow(tok, plan, member) {
  let last = null;
  return () => {
    try {
      if (!tok || tok.destroyed || !view.ok()) return last;
      measure(plan, tok);
      /* FXLT2 (ADVT2 4: zooming in while a word stood blew it up to ~750 px over its token, the interface and a neighbour): zooming in
         never makes a standing word bigger on screen than it landed (its scale follows start zoom / zoom); zooming out it shrinks with
         the map like its token */
      /* SAMEPIC: sized "screen" (CSS px whatever the zoom): zooming out shrinks the group with the map, never under the legible floor;
         zooming in never grows it (before, the engine's "legible" model drew it, clamped by this seat's window) */
      const z = view.zoom(), k = Math.max(Math.min(1, z / plan.z0), Math.min(1, ZOOM_FLOOR_PX / Math.max(1, plan.cap || plan.numCap || 1)));
      const h = member < 0 ? plan.wordH : plan.numH?.[member];
      if (h?.opts && Number.isFinite(h._s0)) h.opts.scale = h._s0 * k;
      const tr = plan.rect ? plan.rect() : view.tokRect(tok), box = { w: plan.box.w * k, h: plan.box.h * k };
      let c = P.slotPoint(plan.slot, tr, box);
      const safe = view.safe(), std = plan.ownView ? safe : view.std(tr);
      /* FXLT2 (seen live on lane 5: a word pushed into the view's corner landed on the map's VRAM meter, one beside the challenge cards
         slid under them): inside the safe rect, then out of the floating panels, on the side that moves it least and stays in view.
         SAMEPIC (ADVX 13: "BAM! -2" cut by the top on the GM's seat, whole on the player's): first into the STANDARD view (the same band
         on every seat), then this seat's own limits, which leave it alone unless this seat really has less room */
      /* CALLERS: the view's edges keep the word's whole entrance reach (L.measure), so the engine's own keep-in-view (which moves a word by
         its reach on THIS seat) has nothing left to move; panels and neighbours keep the standing word's box */
      const eb0 = P.edgeBox(plan.g, plan.cap || 0, plan.reach), eb = eb0 ? { w: eb0.w * k, h: eb0.h * k } : box;
      /* CROWDKO: the clean place the layout found, as a shift from the side's own point (it scales with the map like the token) */
      if (plan.nudge) { const zr = z / (plan.z0 || z); c = { x: c.x + plan.nudge.x * zr, y: c.y + plan.nudge.y * zr }; }
      /* CROWD (ADVX 14): a token not on THIS seat's view (off screen, under the open sidebar): off-panel, at the view's edge nearest to it.
         CROWDKO: one function with the layout (layout.mjs restCentre: the same pushes), so the place the layout judged is the place drawn */
      c = Lay.restCentre(c, tr, box, eb, std, safe, view.panelsCached());
      /* DIRECT2: the whole group (the word and its numbers) is knocked along the blow (Dir.knockAt, on the word's own clock), never forward
         into its struck token (wallTravel) and kept inside this seat's view */
      if (plan.trav) {
        const q = Dir.knockAt(plan.dir, performance.now() - plan.trav.t0, plan.trav), px = (plan.cap || 0) * k;
        const w = Dir.wallTravel(c, { x: q.x * px, y: q.y * px }, eb.w / 2, eb.h / 2, tr, plan.dir);
        const d = Dir.clampTravel(c, w, eb.w / 2, eb.h / 2, safe);
        c = { x: c.x + d.x, y: c.y + d.y };
      }
      plan.at = { c, k };      // GORECLEAR: where the group stands on this seat now (inkNow)
      const off = member < 0 ? plan.g.word : plan.g.nums[member];
      last = view.toWorld({ x: c.x + off.dx * k, y: c.y + off.dy * k });
      return last;
    } catch (err) { once(err); return last; }
  };
}

export function play(L, it, queued = false) {
  try {
    const tok = it.tok, plan = it.plan;
    const seen = (t) => t?.scene && t.scene.id === canvas.scene?.id && !t.destroyed && seatOf(t).visible;
    /* seen again now: the dice or the camera may have held it for seconds (a cluster's word: while this seat sees one of its members) */
    if (it.cluster ? !it.members.some((m) => seen(m.tok)) : !seen(tok)) return;
    const pkey = it.cluster ? it.key : tok.id;      // CROWD: a cluster's word is its own entry, beside its members' (their numbers, their motion)
    /* one reaction per token at a time (review 4): a lighter one waits for a heavier one still on screen; an equal or worse one takes over */
    const pe = playing.get(pkey);
    if (pe) {
      const age = Date.now() - pe.t0, how = P.overlap(pe.sev, age, pe.span, it.sev);
      if (how === "queue" && !queued) { Promise.race([pe.done, new Promise((r) => setTimeout(r, Math.min(QUEUE_MAX, P.queueWait(age, pe.span))))]).then(() => play(L, it, true)); return; }
      /* the next blow of a series takes the last one's place at once (ADVT2 5: the second blow was drawn over the first one's shards) */
      const quick = (it.lk.step ?? 0) > 0;
      /* FXI-TOKEN: ... when the new word comes up (it starts before the blow's instant by its own entrance), not before: no empty token */
      const gone = () => { for (const h of pe.hs) try { h.stop({ quick }); } catch { /* gone */ } };
      const at = Number.isFinite(it.tHit) ? it.tHit - P.HIT_LEAD * 0.5 - performance.now() : 0;
      if (at > 15) setTimeout(gone, at); else gone();
    }
    /* a reaction that waited (queued) or comes late gets a new instant: never one in the past.
       SYNC: "late" is now LATE_MAX past the table's instant; a word a little behind joins it (its entrance starts in the past) */
    if (!Number.isFinite(it.tHit) || queued || it.tHit < performance.now() - LATE_MAX) it.tHit = performance.now() + P.HIT_LEAD;
    const tHit = it.tHit;
    const lk = it.lk, hs = [], red = plan.wordOpts?.reduced ?? reduced();
    const entry = { hs, sev: it.sev, t0: Date.now(), span: lk.hold + 600, loss: !!it.loss, card: it.card ? true : null, nums: [], done: null, addNumber: null, dropNumbers: null, slot: plan.slot, plan };
    entry.ids = it.ids ?? [tok.id];      // CROWD: the tokens this entry letters (a cluster's word: all its members; recheck)
    plan.numH = [];
    let word = null;
    playing.set(pkey, entry);
    /* FXI-TOKEN (ADVI 2, 13): the word strikes ON the blow's instant: it is started earlier by its own entrance's contact (pure contactMs; the
       engine plans the word on the call and reads its start time in the next frame, so the start is set from the plan right here) */
    let contact = 0;
    if (plan.wordOpts) {
      word = L.play(lk.word, { ...plan.wordOpts, at: follow(tok, plan, -1), startAt: tHit });
      word._s0 = plan.wordOpts.scale; hs.push(word); plan.wordH = word;
      try {
        if (word.plan?.timeline && word.opts) { contact = P.contactMs(word.plan, red || !!word.reducedMotion); word.opts.startAt = Math.max(performance.now() - LATE_MAX, tHit - contact); contact = tHit - word.opts.startAt; }      // SYNC: may start in the past (it then strikes on the table's instant)
      } catch (err) { once(err); }
    }
    const entMs = (() => { try { return (word?.plan?.timeline?.ent ?? []).reduce((a, p) => a + (p.ticks ?? 0) * (1000 / 24), 0); } catch { return 300; } })();
    /* DIRECT2: the word lands back toward the attacker on its contact, is knocked past its place, slides on and is thrown out the same way
       (follow, on the word's own clock; its numbers ride with it); a heavier blow knocks farther */
    plan.dir = it.dir ?? null;
    if (plan.dir && word?.opts && Number.isFinite(word.opts.startAt)) plan.trav = { t0: word.opts.startAt, contact, holdEnd: entMs + lk.hold, k: Dir.knockK(lk.magnitude), reduced: !!(red || word.reducedMotion) };
    const numAt = (i) => follow(tok, plan, Math.min(i, plan.g.nums.length - 1));
    const playNum = (n, o, i, late = false) => {
      if (playing.get(pkey) !== entry) return;
      if (n.stat === "health" && isCaptioned(tok.id)) return;      // the director's caption says it now (review 7)
      /* beside a word it leaves with the word; alone (a crowd) it stands as long as a word would (seen live: crowd numbers were gone
         in a second) */
      const h = L.play(n.text, { ...o, hold: word ? Math.max(700, lk.hold + entMs - contact - P.NUM_AFTER - 250) : lk.hold + 300, at: numAt(i), ...(late ? {} : { startAt: tHit + (word ? P.NUM_AFTER : it.numDelay ?? 0) }) });      // CROWD: a cluster member's tag pops after the cluster's word struck
      h.stat = n.stat; h._s0 = o.scale; plan.numH[Math.min(i, plan.g.nums.length - 1)] = h; hs.push(h); entry.nums.push(h); settle();
    };
    /* the numbers come once the word has struck (review 13), on the shared clock: NUM_AFTER the blow's instant */
    plan.nums.forEach((n, i) => playNum(n, plan.numOpts[i], plan.numIdx?.[i] ?? i));      // CROWD2: each number in its track's place
    /* ALIGN: the impact after the word and its numbers, so it can keep them readable (engine 1.9.1 `keep`) and land on the word's contact
       as the engine reads it (`blowAt: L.contactAt(word)`) */
    if (it.impact) { const mem = it.cluster ? it.members.flatMap((m) => playing.get(m.tok.id)?.nums ?? []) : []; const ih = impactOf(L, it, it.impTok ?? tok, tHit, red, word, [word, ...entry.nums, ...mem]); if (ih) hs.push(ih); }
    /* a Damage Taken card arriving late still gives a numberless reaction its told number (review 17) */
    entry.addNumber = (stat, sign, n) => {
      if (entry.nums.length || !plan.g.nums || isCaptioned(tok.id)) return;
      const nl = P.numberLook(stat, sign, n, lk.amt);
      const o = { space: "world", token: tok.document, anchor: "center", reduced: red, ...layer(), mood: nl.mood, sound: nl.sound, hand: nl.hand, colors: nl.colors, magnitude: Math.max(0.3, lk.magnitude * 0.8), seed: `${it.seed}#late`, rotation: -lk.side * 3, in: nl.in, holdKind: "boil", out: nl.out };
      o.scale = scaleFor(L, nl.text, o, plan.numCap || plan.cap * P.SIZE_RULE.numK, plan.user ?? 1, !plan.text);
      if (!plan.g.nums.length && plan.gArgs) { plan.gArgs = { ...plan.gArgs, nums: [nl.text] }; plan.measured = false; const g = P.group(plan.gArgs); plan.g = g; plan.box = { w: g.w, h: g.h }; measure(plan); }
      playNum(nl, o, 0, true);
    };
    entry.dropNumbers = (stat) => { for (const h of entry.nums) if (!stat || h.stat === stat) try { h.stop({ quick: false }); } catch { /* gone */ } };
    settle();
    tokenMoves(L, it, tok, word, tHit);
    /* the token's entry goes when every word of this reaction (the numbers too) has ended */
    function settle() {
      const n = hs.length;
      const p = Promise.allSettled(hs.map((h) => h.finished)).then(() => { if (hs.length === n && playing.get(pkey) === entry) playing.delete(pkey); });
      entry.done = p;
    }
  } catch (err) { once(err); }
}

/* WIRE1: the impact frame of a reaction, at the instant its word strikes (FXI-TOKEN: the blow's instant tHit, the same on every seat; the
   word is started so that its contact falls on it).
   The token itself is the subject (the engine draws nothing for a token this user does not see, and its picture becomes the silhouette);
   the attacker gives the blow's direction only when this seat sees him (a direction would point at a hidden one). Reduced motion is handed
   in only as true (a false would override the OS switch); nothing here touches the photosensitivity guard. */
function impactOf(L, it, tok, tHit, red, word = null, keep = []) {
  try {
    const I = L?.impact;
    if (!I?.play || !seatOf(tok).visible) return null;
    /* CROWDKO (ADVS2 D8: a knock-down outside both seats' views still flashed the whole view): the impact is the accent of a blow THIS seat
       sees happen; a token outside this seat's view gets none here (its word still letters at the view's edge). Off the view is the token's
       ring not touching the view at all (pure onView), so a seat that sees the token at its edge still gets the frame */
    /* IMPCALL2 (ADVI2 6: a seat whose view lacked the struck token got nothing for the damage while the table saw a cut): the impact then
       lands, GENTLE (the engine's local panel: no full frame, no hit-stop, no inverted scene), on the off-panel word at this view's edge that
       letters the blow (or its number), so the seat still sees that something struck there; never a flash of a whole view for an off-view
       blow (CROWDKO-6 stays) */
    const offView = view.ok() && !P.onView(view.tokRect(tok), view.safe());
    const edge = offView ? keep.find((h) => h && h.alive !== false && !h.off) ?? null : null;
    if (offView && !edge) return null;
    const { rung, ...imp } = it.impact;
    /* ALIGN (engine 1.9.1 recipe): `blowAt` = the instant the word strikes as the ENGINE reads it (L.contactAt: the word's contact pose,
       on the 24 Hz grid in stepped motion; = tHit by construction in smooth motion), and the engine starts the impact plan.peakMs before it,
       so its strongest drawing lands WITH the word (one accent). The peak comes from the full plan on every seat (a reduced seat's still
       drawing stands at the same instant: contract 1.8.2), so seats keep one instant. Replaces FIN-CALLERS' own measure of the leading
       "lines" (pure leadMs), which missed the other lead-ins the engine counts (REQUESTS FINC-E4). No word on this seat: the shared tHit. */
    let blowAt = Number.isFinite(tHit) ? tHit : performance.now();
    try { const c = word && L.contactAt ? L.contactAt(word) : null; if (Number.isFinite(c)) blowAt = c; } catch (err) { once(err); }
    /* ALIGN: a blow of a series is the engine's series too (pure withSeries: grown inside its rung) */
    /* CROWD: the step the series EARNED (pure seriesStep: capped by its sum); a cluster's impact is its heaviest member's blow */
    const by = it.impIt ?? it;
    /* CROWD2: the series' rhythm (its raw step) builds INSIDE the rung its damage earned (withSeries caps it under the next strength bound) */
    const spec = { ...P.withSeries(imp, by.lk?.step ?? 0), subject: edge ?? tok, seed: `${by.seed}|impact`, blowAt };
    if (edge) spec.gentle = true;
    /* ALIGN (engine 1.9.1 `keep`): the word and its numbers are world words IN the scene under the impact's overlay: they stay readable
       through every drawing (a hole cut round them, followed while they move); only handles that are up and alive are passed */
    const kept = keep.filter((h) => h && h.alive !== false && !h.off);
    if (kept.length) spec.keep = kept;
    const src = by.pub?.src ? canvas.tokens?.get(by.pub.src) : null;
    if (!edge && src && src.id !== tok.id && seatOf(src).visible) spec.from = src;
    /* IMPCALL: the rest of the struck crowd takes part as figures (the same id list on every seat; a token that is not on this scene is left
       out, one this seat may not see the engine draws nothing of) */
    const also = (it.impAlso ?? by.impAlso ?? []).map((id) => canvas.tokens?.get(id)).filter((t) => t && t.id !== tok.id && t !== spec.from);
    if (also.length && !edge) spec.also = also;
    if (red) spec.reduced = true;
    /* LYING: a token that lies takes part lying (tokenanim posed: its picture is read at this call) */
    return TokAnim.posed([tok, spec.from, ...(spec.also ?? [])], () => I.play(spec));
  } catch (err) { once(err); return null; }
}

/* TOKANIM: the token itself moves with its reaction (scripts/tokenanim/): the kind and amount of the shared reaction (PRIV: the same on
   every seat that sees the token), the series' step, on the word's contact instant as the engine reads it (L.contactAt; every seat the same from the same start),
   else the shared blow instant; the attacker only as a token (tokenanim gives a direction only when this seat sees him) */
function tokenMoves(L, it, tok, word, tHit) {
  try {
    if (it.cluster) return;      // CROWD: each member moves with its own reaction (its number), the cluster's word moves no token
    let at = Number.isFinite(tHit) ? tHit : performance.now();
    try { const c = word && L?.contactAt ? L.contactAt(word) : null; if (Number.isFinite(c)) at = c; } catch { /* the shared instant */ }
    /* IMPCALL2: a challenge's moments move its token as its nearest kinds (progress lifts, overcome rises, failure droops) */
    TokAnim.react(tok, { kind: it.lk.kind in P.ANIM_KIND ? P.ANIM_KIND[it.lk.kind] : it.lk.kind, amt: it.lk.amt, step: it.lk.sstep ?? it.lk.step ?? 0,      /* CROWD: the earned step */ seed: it.seed, at, from: it.pub?.src ? canvas.tokens?.get(it.pub.src) ?? null : null });
  } catch (err) { once(err); }
}

/* DIRECT: the way of a reaction's blow on the board: from its attacker (the fight's last public attack, pub.src) to the struck token, read
   from both documents (the same on every seat); none for a crowd's shared word, a blow without an attacker or one the GM hid (direct.mjs) */
export function directionOf(it) {
  try {
    if (it.cluster || !it.pub?.src || !it.tok?.document) return null;
    const src = canvas.tokens?.get(it.pub.src);
    return src ? Dir.between(src.document, it.tok.document, canvas.dimensions?.size ?? canvas.grid?.size ?? 100) : null;
  } catch (err) { once(err); return null; }
}

/* GORECLEAR (the blood on the glass lay over the word of its own blow): the standing ink of every reaction on this seat now, as boxes in
   client px (the word and its numbers as they stand: layout.mjs standAt, at the place follow() last drew them; a reaction laid out but
   not drawn yet answers with its planned place). Asked on REACT_HOOK with { phase: "ink", rects: [] }; whoever draws over the map
   (scripts/gore) keeps clear of them */
export function inkNow(rects) {
  try {
    if (!Array.isArray(rects) || !view.ok()) return;
    for (const e of playing.values()) {
      const p = e?.plan;
      if (!p?.g || !p.box) continue;
      let c = p.at?.c ?? null;
      const k = p.at?.k ?? 1;
      if (!c) {
        const tr = p.rect ? p.rect() : p.tokRect;
        if (!tr) continue;
        c = P.slotPoint(p.slot, tr, p.box);
        if (p.nudge) c = { x: c.x + p.nudge.x, y: c.y + p.nudge.y };
      }
      const r = Lay.standAt(c, p.g, k);
      if (r && r.w > 0 && r.h > 0 && Number.isFinite(r.x) && Number.isFinite(r.y)) rects.push({ x: r.x, y: r.y, w: r.w, h: r.h });
    }
  } catch (err) { once(err); }
}

/* the user's display layer, handed to the engine (contract: the world layer option) */
export const layer = () => { const v = get(KEY.layer, "overlay"); return { layer: LAYERS.includes(v) ? v : "overlay" }; };

/* a word must never outlive what this seat may see: the token deleted, hidden from a player or out of his sight ends its words at once
   (the engine follows a token without asking whether this user sees it) */
export function cut(id) { for (const h of playing.get(id)?.hs ?? []) try { h.stop({ quick: true }); } catch { /* gone */ } playing.delete(id); }
export function recheck() {
  /* CROWD: a cluster's word stays while this seat sees one of its members */
  try { for (const [id, e] of [...playing.entries()]) { if (!(e?.ids ?? [id]).some((t) => { const tok = canvas.tokens?.get(t); return tok && seatOf(tok).visible; })) cut(id); } } catch (err) { once(err); }
}
