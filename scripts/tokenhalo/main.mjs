/* Token halo, part of Invincible - Plus Ultra: an irregular ring of comic halftone dots UNDER a token (hover, selection, active combat turn).
   Started from scripts/module.js by a guarded dynamic import (start() below), the same way as the splash, the Challenges HUD and the combat
   banners: a file added to module.json would need a server restart, an import from an already registered script does not.
   dots.mjs = the pure dot placement, halo.mjs = the PIXI layer (attachment, baking, ticker), this file = settings, state rules, hooks.

   STATE RULES (one variant per token, strongest wins; each needs its own setting):
     turn    the token of game.combat.combatant (core: Token#_refreshTurnMarker uses the same test)        -> accent yellow, outer bead ring
     select  token.controlled                                                                             -> disposition colour
     hover   token.hover (core sets it in PlaceableObject#_onHoverIn / Out and calls the hoverToken hook)  -> disposition colour, lighter
   Nothing is shown for a token this user cannot see (token.visible false: hidden, fogged, other level) or whose disposition is secret for them.
   Disposition colours: dots.mjs PALETTE (FRIENDLY cyan, NEUTRAL yellow, HOSTILE red-ink, SECRET violet-grey), the combat bar's palette.
   Every hook body is wrapped: a failure here logs once and never touches the canvas. */
import { setting, settings, scope, atPhase } from "../sync-local.mjs";
import * as Halo from "./halo.mjs";
import { PALETTE } from "./dots.mjs";
import { t } from "./lang.mjs";
import { yzeOn, yzeWaiting } from "../yze.mjs";
import { tacticsState, waiting as tacticsWaiting } from "../tactics/source.mjs";   // tactical combat: the module's own card initiative
import { MOD, warnOnce } from "../util.mjs";
import { warmProgram, frame } from "../shared/glwarm/index.mjs";   // the shared background program link (Data/dev-shared/moinen-glwarm, vendored)

const SYSTEM = "invincible";
const LOG = `${MOD} (token halo) |`;
const KEY = { enabled: "tokenHaloEnabled", hover: "tokenHaloHover", selected: "tokenHaloSelected", turn: "tokenHaloTurn", size: "tokenHaloSize", motion: "tokenHaloMotion", hideBorder: "tokenHaloHideBorder", hideMarker: "tokenHaloHideMarker" };
const RING = { small: 0.85, normal: 1, large: 1.2 };

let started = false, ready = false;
const hookBag = scope("token halo");      // cleanup C6 (IPU-12): every Hooks.on made here, so stop() can take them off (sync-local.mjs)
const outTimers = new Map();   // token id -> pending hover-out
/* the table settings are read for every token on each sync (wantFor: up to seven per token): through the module's settings cache (sync-local
   settings.memo, made at init; 2026-12-04: on a player's cold load the plain reads were 29 ms of the halo's 45 ms - game.settings.get finds
   a world Setting by a linear search and builds a Setting document for a default). Before init (the node checks) the plain read. */
let memo = null;
const get = (key) => (memo ? memo(`${MOD}.${key}`) : setting(key));      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)
const changed = () => { memo?.drop(); syncAll(); };      // a setting's onChange runs before the hooks the cache listens to: drop first
const on = (name, fn) => hookBag.on(name, fn);
const once = warnOnce(LOG, "a failure here never affects the canvas:");

/* ---------- settings (GMGOVERN: the table's: world scope, the GM chooses in the table settings window; registered in init) ---------- */
function registerSettings() {
  try { memo ??= settings.memo(Object.values(KEY).map((k) => `${MOD}.${k}`)); } catch (e) { memo = null; once(e); }
  const has = (key) => game.settings.settings.has(`${MOD}.${key}`);
  const bool = (key, name, hint, def) => { if (!has(key)) game.settings.register(MOD, key, { name: t(name), hint: t(hint), scope: "world", config: false, type: Boolean, default: def, onChange: changed }); };
  bool(KEY.enabled, "ITH.Settings.Enabled.Name", "ITH.Settings.Enabled.Hint", true);
  bool(KEY.hover, "ITH.Settings.Hover.Name", "ITH.Settings.Hover.Hint", true);
  bool(KEY.selected, "ITH.Settings.Selected.Name", "ITH.Settings.Selected.Hint", true);
  bool(KEY.turn, "ITH.Settings.Turn.Name", "ITH.Settings.Turn.Hint", true);
  if (!has(KEY.size)) game.settings.register(MOD, KEY.size, {
    name: t("ITH.Settings.Size.Name"), hint: t("ITH.Settings.Size.Hint"), scope: "world", config: false, type: String, default: "normal",
    choices: { small: t("ITH.Settings.Size.small"), normal: t("ITH.Settings.Size.normal"), large: t("ITH.Settings.Size.large") },
    onChange: changed
  });
  /* motion replaced the first boolean "tokenHaloAnimate". GMGOVERN: the table's, so its default is the same on every seat ("calm"); the
     GM's own older browser value (the first boolean included: false -> off) is carried once by the table's migration (table/defs.mjs) */
  if (!has(KEY.motion)) game.settings.register(MOD, KEY.motion, {
    name: t("ITH.Settings.Motion.Name"), hint: t("ITH.Settings.Motion.Hint"), scope: "world", config: false, type: String, default: "calm",
    choices: { off: t("ITH.Settings.Motion.off"), calm: t("ITH.Settings.Motion.calm"), lively: t("ITH.Settings.Motion.lively") },
    onChange: changed
  });
  bool(KEY.hideBorder, "ITH.Settings.HideBorder.Name", "ITH.Settings.HideBorder.Hint", true);
  bool(KEY.hideMarker, "ITH.Settings.HideMarker.Name", "ITH.Settings.HideMarker.Hint", true);
}

/* ---------- what a token should show right now ---------- */
function colorOf(doc) {
  const D = CONST.TOKEN_DISPOSITIONS;
  switch (doc.disposition) {
    case D.HOSTILE: return PALETTE.hostile;
    case D.NEUTRAL: return PALETTE.neutral;
    case D.SECRET: return PALETTE.secret;
    default: return PALETTE.friendly;
  }
}

/* the token that has the turn. Year Zero Engine: Combat: while the round's draw is pending (every initiative null, yzeWaiting) nobody has the turn;
   resetEachRound nulls then redraws within a few ms, so a waiting state younger than WAIT_MS keeps the last turn token (no ring flicker) and a
   re-sync follows once it has proved to be real. */
const WAIT_MS = 350;
let lastTurn = { id: null, at: 0 }, waitTimer = 0;
function turnTokenId() {
  const combat = game.combat;
  const id = combat?.combatant?.tokenId ?? null;
  let waiting = false;
  try { waiting = tacticsState(combat) ? tacticsWaiting(combat) : (yzeOn() && yzeWaiting(combat)); } catch { waiting = false; }
  if (!waiting) { lastTurn = { id, at: performance.now() }; return id; }
  if (performance.now() - lastTurn.at < WAIT_MS) {
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => { waitTimer = 0; syncAll(); }, WAIT_MS + 30);
    return lastTurn.id;
  }
  return null;
}

function wantFor(token) {
  if (!ready || get(KEY.enabled) === false || !canvas?.ready) return null;
  if (!token || token.destroyed || token.isPreview || !token.document || !token.mesh) return null;
  if (!token.visible || token.document.isSecret) return null;
  const isTurn = turnTokenId() === token.id;   // duplicates of one token share the tokenId: one ring
  let variant = null;
  if (isTurn && get(KEY.turn) !== false) variant = "turn";
  else if (token.controlled && get(KEY.selected) !== false) variant = "select";
  else if (token.hover && get(KEY.hover) !== false) variant = "hover";
  if (!variant) return null;
  return {
    variant,
    color: variant === "turn" ? PALETTE.turn : colorOf(token.document),
    ring: RING[get(KEY.size)] ?? 1,
    motion: get(KEY.motion) ?? "calm",
    hideBorder: get(KEY.hideBorder) !== false,
    hideMarker: get(KEY.hideMarker) !== false
  };
}

/* ---------- the rings' programs, linked before the first bake ----------
   Stall audit 2026-12-03: a ring is drawn with PIXI.Graphics (Foundry: SmoothGraphics) and baked; on a cold page the first bake compiled and
   linked the smooth-graphics programs on the main thread (a player's own token is controlled by core at canvasReady, so its ring was baked
   there: a 235-245 ms task). The programs PIXI draws the rings with (the direct SmoothGraphicsShader, and the "smooth" batch plugin's shader
   where a renderer has that plugin - Foundry 14's has none: the very objects, shared with core's own SmoothGraphics) are linked in the
   background by the vendored shared library moinen-glwarm (scripts/shared/glwarm/, warmProgram: link off the main thread, then ADOPTED by PIXI behind a GPU fence, no second compile), once per
   renderer, from the first scene's canvasInit (a turn later, so a warm-up started in the same hook is seen); the rings wait for that (at
   most WARM_CAP_MS; then they bake as before). A program already linking in another warm-up (moinen-maps links the direct shader at
   canvasInit; every copy of the library registers its links on the renderer, S._mmLinking) is waited for, not linked twice. Nothing is
   drawn by the warm-up: the look is untouched. */
const WARM_CAP_MS = 4000;
let gate = null;     // { r, settled, done }: the warm-up of renderer r
function smoothPrograms(r) {
  const out = [];
  try { const g = new PIXI.Graphics(); const p = g._resolveDirectShader?.(r)?.program; g.destroy(); if (p) out.push(p); } catch { /* not SmoothGraphics */ }
  try { const p = r.plugins?.smooth?._shader?.program; if (p) out.push(p); } catch { /* no batch plugin */ }
  return out;
}
async function warmOne(r, p, live) {
  const has = () => !!p.glPrograms?.[r.CONTEXT_UID];
  while (!has() && live() && r.shader?._mmLinking?.has(p)) await frame();     // another copy links it: its adoption gives it to PIXI
  return warmProgram(r, p, live, { label: `${LOG} warm` });
}
function warmGate() {
  const r = canvas?.app?.renderer;
  if (!r?.gl) return null;
  if (gate?.r === r) return gate;
  const g = gate = { r, settled: false };
  const live = () => started && gate === g && canvas?.app?.renderer === r;
  const all = Promise.all(smoothPrograms(r).map((p) => warmOne(r, p, live).catch(() => "failed")));
  g.done = Promise.race([all, new Promise((res) => setTimeout(res, WARM_CAP_MS))]).then(() => { g.settled = true; });
  return g;
}
/* the rings, once the programs are ready (a sync asked for meanwhile is this one) */
function syncWhenWarm() {
  const g = warmGate();
  if (!g || g.settled) return setTimeout(syncAll, 0);
  if (g.waiting) return;
  g.waiting = true;
  g.done.then(() => { if (gate === g && ready) syncAll(); });
}
const warm = () => { const g = warmGate(); return !g || g.settled; };

function sync(token) {
  if (!warm()) return syncWhenWarm();
  try { Halo.update(token, wantFor(token)); } catch (e) { once(e); }
}
function syncAll() {
  try {
    if (!canvas?.ready) return;
    if (!warm()) return syncWhenWarm();
    for (const token of canvas.tokens.placeables) sync(token);
  } catch (e) { once(e); }
}

/* ---------- hooks (registered once) ---------- */
function registerHooks() {
  if (hookBag.size) return;
  on("refreshToken", (token, flags) => {
    if (!ready) return;
    if (Halo.has(token.id) || flags?.refreshState || flags?.refreshTurnMarker || flags?.refreshVisibility) sync(token);
  });
  /* hover-out waits 80 ms: moving between adjacent tokens must not flash the ring off and on (the textures are cached, nothing is re-baked) */
  on("hoverToken", (token, hovered) => {
    clearTimeout(outTimers.get(token.id)); outTimers.delete(token.id);
    if (hovered) return sync(token);
    outTimers.set(token.id, setTimeout(() => { outTimers.delete(token.id); sync(token); }, 80));
  });
  on("controlToken", (token) => sync(token));
  on("destroyToken", (token) => { try { Halo.remove(token.id); } catch (e) { once(e); } });
  on("canvasTearDown", () => { try { Halo.destroyAll(false); } catch (e) { once(e); } });   // before the groups are torn down; the tokens go with the scene
  on("canvasInit", () => { setTimeout(warmGate, 0); });     // the scene's draw begins: link now (after this hook's other listeners started theirs)
  on("canvasReady", () => syncWhenWarm());
  const later = () => setTimeout(syncAll, 0);
  on("createCombat", later); on("updateCombat", later); on("deleteCombat", later); on("updateCombatant", later); on("deleteCombatant", later);
  on("createCombatant", later);
}

function onReady() {
  ready = true;
  const mod = game.modules.get(MOD);
  if (mod) mod.api = { ...(mod.api ?? {}), tokenHalo: { refresh: syncAll, info: Halo.info, stop } };
  syncWhenWarm();   // PERF: off the ready path, after the rings' programs are linked (see "the rings' programs" above)
  console.debug(`${LOG} ready`);
}

/* ---------- start / stop (called from module.js; both idempotent) ----------
   phases = { init, setup, ready }: the Foundry start-up phases already passed when the dynamic import finished. */
export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);      // cleanup C6 (IPU-18): the one phase runner (sync-local.mjs)
  run("init", () => {
    try {
      if (game.system.id !== SYSTEM) return;
      registerSettings();
      registerHooks();
      run("ready", onReady);
    } catch (e) { once(e); }
  });
}

export function stop() {
  hookBag.dispose();
  try { Halo.destroyAll(true); } catch { /* canvas gone */ }
  clearTimeout(waitTimer); waitTimer = 0;
  for (const id of outTimers.values()) clearTimeout(id);
  outTimers.clear();
  ready = false; started = false; gate = null;
}
