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
   - Where (decision 8, «Na kartę», and decision 10, «Zezwól na wchodzenie krwi pod tekst»): anywhere on the window, the comic frame and the
     card alike, UNDER the text: the whole layer is blended onto the sheet with multiply (mix-blend-mode), so it tints the paper, the panels
     and the frame's art, and every dark letter, line and field stays as dark as it was, drawn on top of the blood; it never takes a click.
     One stain per cell of a GRID.cols x GRID.rows grid over the window (so the twelve spread over it, corners and frame included), in a
     seeded order and at a seeded place in its cell (fractions of the window: they follow a resized window by CSS alone, and stay put over
     re-renders and while they grow). Quarter turns and mirrors only.
   - Readable (decision 10): dark text must stay readable on the blood, so a stain's strength is capped (inkSafeAlpha) where the blood over
     white paper keeps black text at CONTRAST or better; a dark colour (oil, old blood) is drawn thinner instead of hiding the text. Broken
     (Health 0) the blood darkens (BROKEN_DARK), within the same cap.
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
/** the stain grid: one stain per cell (COLS x ROWS = SLOTS), so they spread over the whole window */
export const GRID = Object.freeze({ cols: 4, rows: 3 });
export const SLOTS = GRID.cols * GRID.rows;
export const SIZE = Object.freeze({ min: 130, max: 360 });   // px, the side of a stain's square (its art fills about a third)
export const DEFAULT_COLOUR = Object.freeze({ rgb: "#a51414", a: 0.85 });   // Splatter's own default ("#a51414d8")
const artPath = (i) => `modules/${SPLATTER}/bloodsplats/blood${i}.svg`;

const STR = {
  en: { name: "Blood on sheets (Splatter)", hint: "With the Splatter module active, character sheets bleed as Health drops, in Splatter's blood colour; vehicle sheets leak oil. Under the text, which stays readable on top. Nothing without Splatter, or for a player who turned off Splatter's blood splatter or token blood." },
  pl: { name: "Krew na kartach (Splatter)", hint: "Gdy moduł Splatter jest aktywny, karty postaci krwawią, gdy spada Zdrowie, w kolorze krwi ze Splattera; na kartach pojazdów zostają plamy oleju. Pod tekstem, który zostaje czytelny na wierzchu. Bez Splattera nic, także u gracza, który wyłączył w Splatterze rozbryzgi krwi lub krew na żetonie." }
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

/** a sheet's stains (seed = the actor's uuid), in the order they appear: which art, its quarter turn and mirror, its size factor and its
    spot (x, y: fractions of the window, somewhere in its own grid cell; the cells in a seeded order, so the first wounds land anywhere) */
export function sheetPlans(seed) {
  const order = Array.from({ length: SLOTS }, (_, k) => k), r0 = rng(`${MOD}.sheetSplatter:${seed}`);
  for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(r0() * (k + 1)) % (k + 1); [order[k], order[j]] = [order[j], order[k]]; }
  return order.map((cell, i) => {
    const r = rng(`${MOD}.sheetSplatter:${seed}:${i}`);
    const plan = { art: Math.floor(r() * ART_COUNT) % ART_COUNT, turn: Math.floor(r() * 4) * 90, flip: r() < 0.5, f: 0.72 + r() * 0.28 };
    const c = cell % GRID.cols, w = Math.floor(cell / GRID.cols);
    plan.x = (c + r()) / GRID.cols;
    plan.y = (w + r()) / GRID.rows;
    return plan;
  });
}

/** px: the stain's box at a Health share, centred on its spot (CSS: a fraction of the window less half its side) */
export function stainBox(plan, share) {
  const s = sideAt(share, plan.f);
  return { left: `calc(${(plan.x * 100).toFixed(3)}% - ${s / 2}px)`, top: `calc(${(plan.y * 100).toFixed(3)}% - ${s / 2}px)`, side: s };
}

/** "#rrggbb" -> its channels 0..255, else null */
const channels = (rgb) => /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(rgb))?.slice(1).map((h) => parseInt(h, 16)) ?? null;
/** WCAG relative luminance of channels 0..255 */
export function luminance([r, g, b]) {
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** "#rrggbb" darkened by k (0..1) per channel */
export function darken(rgb, k) {
  const c = channels(rgb);
  return c ? `#${c.map((v) => Math.round(v * k).toString(16).padStart(2, "0")).join("")}` : rgb;
}
/** black text on the blood over white paper reads at least this well (WCAG 4.5:1, normal text) */
export const CONTRAST = 4.5;
/** broken (Health 0): the blood darkens by this (per channel), oil a little */
export const BROKEN_DARK = Object.freeze({ blood: 0.78, oil: 0.9 });
/** the paper under a stain of colour rgb at strength t, multiplied over white (255 - t * (255 - channel)) */
export const overPaper = (rgb, t) => (channels(rgb) ?? [255, 255, 255]).map((v) => 255 - t * (255 - v));
/** black text's contrast on that paper */
export const textContrast = (rgb, t) => (luminance(overPaper(rgb, t)) + 0.05) / 0.05;
/** a stain's strength: the colour's own alpha a, capped where black text on the blood (over white paper) still reads at CONTRAST */
export function inkSafeAlpha(rgb, a) {
  if (!channels(rgb) || textContrast(rgb, a) >= CONTRAST) return a;
  let lo = 0, hi = a;
  for (let k = 0; k < 20; k++) { const mid = (lo + hi) / 2; if (textContrast(rgb, mid) >= CONTRAST) lo = mid; else hi = mid; }
  return lo;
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

const STATE = new WeakMap();      // sheet element -> { share, n, seed, plans, layer, els, fresh, timer, app }
const SHEET_OF = new WeakMap();   // app -> its sheet element (for the close hook)

function stateOf(app, element) {
  SHEET_OF.set(app, element);
  let st = STATE.get(element);
  if (!st) {
    st = { share: null, n: 0, seed: null, plans: null, layer: null, els: [], fresh: false, timer: 0, app };
    STATE.set(element, st);
  }
  st.app = app;
  return st;
}

/** ask for a layout of a sheet soon (debounced); `drop`: Health just fell, the new stains land */
function schedule(element, st, { drop = false, wait = 60 } = {}) {
  st.fresh ||= drop;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => { try { layout(element, st); } catch (err) { console.warn(`${MOD} | sheet blood`, err); } }, wait);
}

function layout(element, st) {
  if (!element.isConnected) return;      // the sheet closed
  const actor = st.app?.document;
  const share = actor ? splatShare(actor) : null;
  const n = enabled() ? shownSlots(share) : 0;
  const fresh = st.fresh;
  st.fresh = false;
  if (!n) { clear(st); st.n = 0; return; }
  if (st.seed !== actor.uuid || !st.plans) {
    st.seed = actor.uuid;
    st.plans = sheetPlans(st.seed);
  }

  /* the layer covers the whole window, blended onto it (multiply: under every dark letter), under nothing a player clicks
     (pointer-events: none); hidden while the window is minimized (CSS) */
  if (!st.layer?.isConnected) {
    st.layer = element.ownerDocument.createElement("div");
    st.layer.className = "isp-splats";
    st.layer.setAttribute("aria-hidden", "true");
    st.els = [];
    element.append(st.layer);
  }
  const layer = st.layer, oil = leaksOil(actor), broken = share === 0;
  const c = colourOf(actor), rgb = broken ? darken(c.rgb, oil ? BROKEN_DARK.oil : BROKEN_DARK.blood) : c.rgb;
  layer.style.setProperty("--isp-blood", rgb);
  layer.style.setProperty("--isp-blood-a", inkSafeAlpha(rgb, Math.max(0.35, Math.min(1, c.a))).toFixed(3));
  layer.classList.toggle("isp-calm", reduced(element) || photosensitive());
  layer.classList.toggle("isp-broken", broken);
  layer.classList.toggle("isp-oil", oil);

  const before = st.n;
  let landed = false;
  for (let i = 0; i < SLOTS; i++) {
    const plan = st.plans[i];
    let el = st.els[i];
    const show = i < n;
    if (!el) {
      if (!show) continue;
      el = st.els[i] = element.ownerDocument.createElement("i");
      el.className = "isp-splat isp-gone";
      el.style.setProperty("--isp-art", `url("${route(artPath(plan.art))}")`);
      el.append(element.ownerDocument.createElement("b"));      // the blood itself (the <i> places it)
      if (plan.flip) el.classList.add("isp-flip");
      el.style.rotate = `${plan.turn}deg`;
      layer.append(el);
    }
    if (show) {
      const box = stainBox(plan, share);
      el.style.left = box.left;
      el.style.top = box.top;
      el.style.width = el.style.height = `${box.side}px`;
      if (fresh && i >= before) { land(el); landed = true; }
    }
    el.classList.toggle("isp-gone", !show);
  }
  if (fresh && !landed) {
    const last = st.els.slice(0, n).reverse().find((el) => el && !el.classList.contains("isp-gone"));
    if (last) land(last);
  }
  st.n = n;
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

function onRender(app, element) {
  try {
    if (!isSheet(element)) return;
    const st = stateOf(app, element);
    const share = app.document ? splatShare(app.document) : null;
    const drop = typeof st.share === "number" && typeof share === "number" && share < st.share;
    st.share = share;
    if (!enabled() && !st.els.length) return;
    schedule(element, st, { drop });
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
    STATE.delete(el);
    SHEET_OF.delete(app);
  });
  const onSetting = (s) => { if (String(s?.key ?? "").startsWith(`${SPLATTER}.`)) refreshAll(); };
  Hooks.on("updateSetting", onSetting);
  Hooks.on("createSetting", onSetting);
  /* Splatter's client options are not Setting documents: Foundry calls clientSettingChanged (key, value) for them */
  Hooks.on("clientSettingChanged", (key) => { if (String(key ?? "").startsWith(`${SPLATTER}.`)) refreshAll(); });
}
