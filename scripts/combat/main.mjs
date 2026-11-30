/* Combat notifications, part of Invincible - Plus Ultra. Started from scripts/module.js by a guarded dynamic import (start() below), the same
   way as the splash and the Challenges HUD: a file added to module.json would need a server restart, an import from an already registered
   script does not. What it does: a banner slides in from the top of the screen when a combat starts, when the round changes and when the
   combat ends. Every client renders its own banner from the hooks below. The DOM / motion layer is banner.mjs.

   WHICH HOOKS (core evidence, client/documents/combat.mjs and client/hooks.mjs, Foundry 14):
     - "combatStart" / "combatRound" / "combatTurn" are NOT used: hooks.mjs documents them as firing "on the initiating client before any
       database update occurs", i.e. only on the client of the GM who clicked, and before the data changed.
     - "updateCombat" fires on EVERY client after the database update (the Document update dispatch); startCombat() updates {round: 1, turn: 0},
       nextRound() / previousRound() update {round, turn}. So `changes.round` is the one signal for start (0 -> 1), round up and round down.
       combat.round already holds the new value; the OLD one is kept here per combat id (combat.previous is only filled after the hook).
     - "deleteCombat" fires on every client when the encounter is ended (endCombat() -> this.delete()); a combat that was started has round > 0.
     - "createCombat" seeds the remembered round (a new combat is at round 0, "not started").
     - A "started: false" transition does not exist as a field (Combat#started is `round > 0`); round going back to 0 from above is treated as
       an end anyway, in case another module does it.
   WHICH COMBAT IS SHOWN (relevant()): the combat that belongs to the scene this client is viewing (combat.scene === canvas.scene), or the
   combat this client has as game.combat (the active / viewed one, also for a combat that has no scene), and only while it is active or
   viewed (an inactive encounter the GM is preparing in the tracker stays silent). A combat on a scene nobody is viewing never shows.
   DEDUPE: the remembered round per combat id (an update that does not change the round is ignored) plus a last-event key per combat
   (kind + round + direction) that ignores an identical event within 1.5 s. MERGE: start carries "Round 1" in the same banner; a round event
   while a round banner is up updates that banner in place; anything else waits in one pending slot (banner.mjs). */
import { role, setting, scope, atPhase } from "../sync-local.mjs";
import * as Banner from "./banner.mjs";
import * as ChatPark from "./chat-park.mjs";   // FXX (U185): the popped-out chat parks in the right column while a fight is shown
import * as Bar from "./bar.mjs";   // the initiative bar (bar.mjs): hooks and settings are registered below, next to the banners'
import { t } from "./lang.mjs";
import { KEY as YZE_KEY } from "../yze.mjs";
import * as Sides from "./sides.mjs";   // api.sides (version 1): the side of a combatant for other modules (Talking Heads' VS screen)
import * as Gate from "./spectacle-gate.mjs";   // Talking Heads' VS screen replaces the start banner when it plays (spectacle-gate.mjs)
import { MOD } from "../util.mjs";

const SYSTEM = "invincible";
const LOG = `${MOD} (combat banner) |`;
const KEY = { enabled: "combatBannerEnabled", size: "combatBannerSize", rounds: "combatBannerRounds" };
const DEDUPE_MS = 1500;

let started = false, ready = false;
const hookBag = scope("combat");      // cleanup C6 (IPU-12): every Hooks.on made here, so stop() can take them off (sync-local.mjs)
const known = new Map();     // combat id -> the round this client last saw
const lastEvent = new Map(); // combat id -> { key, at }
const heard = new Set();     // sweep S035: scene-less combats this client last found relevant (deleteCombat runs after game.combat moved on)
let onResize = null, raf = 0;

const get = (key) => setting(key);      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)
const enabled = () => get(KEY.enabled) !== false;
const edgesOnly = () => get(KEY.rounds) === "edges";

/* ---------- settings (GMGOVERN: the table's: world scope, the GM chooses in the table settings window; registered in init) ---------- */
function registerSettings() {
  const has = (key) => game.settings.settings.has(`${MOD}.${key}`);
  if (!has(KEY.enabled)) game.settings.register(MOD, KEY.enabled, {
    name: t("ICB.Settings.Enabled.Name"), hint: t("ICB.Settings.Enabled.Hint"), scope: "world", config: false, type: Boolean, default: true,
    onChange: (v) => { if (!v) Banner.clear(); }
  });
  if (!has(KEY.size)) game.settings.register(MOD, KEY.size, {
    name: t("ICB.Settings.Size.Name"), hint: t("ICB.Settings.Size.Hint"), scope: "world", config: false, type: String, default: "normal",
    choices: { small: t("ICB.Settings.Size.small"), normal: t("ICB.Settings.Size.normal"), large: t("ICB.Settings.Size.large") },
    onChange: (v) => Banner.setSize(v)
  });
  if (!has(KEY.rounds)) game.settings.register(MOD, KEY.rounds, {
    name: t("ICB.Settings.Rounds.Name"), hint: t("ICB.Settings.Rounds.Hint"), scope: "world", config: false, type: String, default: "all",
    choices: { all: t("ICB.Settings.Rounds.all"), edges: t("ICB.Settings.Rounds.edges") }
  });
  // the initiative bar (bar.mjs)
  if (!has(Bar.KEY.enabled)) game.settings.register(MOD, Bar.KEY.enabled, {
    name: t("ICB.Settings.BarEnabled.Name"), hint: t("ICB.Settings.BarEnabled.Hint"), scope: "world", config: false, type: Boolean, default: true,
    onChange: () => Bar.refresh()
  });
  if (!has(Bar.KEY.size)) game.settings.register(MOD, Bar.KEY.size, {
    name: t("ICB.Settings.BarSize.Name"), hint: t("ICB.Settings.BarSize.Hint"), scope: "world", config: false, type: String, default: "normal",
    choices: { small: t("ICB.Settings.Size.small"), normal: t("ICB.Settings.Size.normal"), large: t("ICB.Settings.Size.large") },
    onChange: (v) => Bar.setSize(v)
  });
  if (!has(Bar.KEY.res)) game.settings.register(MOD, Bar.KEY.res, {
    name: t("ICB.Settings.BarRes.Name"), hint: t("ICB.Settings.BarRes.Hint"), scope: "world", config: false, type: String, default: "both",
    choices: { both: t("ICB.Settings.BarRes.both"), health: t("ICB.Settings.BarRes.health"), none: t("ICB.Settings.BarRes.none") },
    onChange: () => Bar.schedule()
  });
  if (!has(Bar.KEY.players)) game.settings.register(MOD, Bar.KEY.players, {   // WORLD: every client re-renders when the GM changes it
    name: t("ICB.Settings.BarPlayers.Name"), hint: t("ICB.Settings.BarPlayers.Hint"), scope: "world", config: true, type: String, default: "friendly",
    choices: { friendly: t("ICB.Settings.BarPlayers.friendly"), all: t("ICB.Settings.BarPlayers.all"), none: t("ICB.Settings.BarPlayers.none") },
    onChange: () => Bar.schedule()
  });
  // Year Zero Engine Combat adaptations (scripts/yze.mjs yzeOn()): action pips on the bar, the Challenges and the party cards
  if (!has(YZE_KEY)) game.settings.register(MOD, YZE_KEY, {
    name: t("ICB.Settings.Yze.Name"), hint: t("ICB.Settings.Yze.Hint"), scope: "world", config: true, type: Boolean, default: true,
    onChange: () => Bar.schedule()
  });
}

/* ---------- which combat is mine ---------- */
function relevant(combat) {
  try {
    if (!combat) return false;
    const onMyScene = !!combat.scene && combat.scene.id === canvas?.scene?.id;
    const mine = game.combat?.id === combat.id;
    if (!onMyScene && !mine) return false;
    return !!(combat.active || combat.isView || mine);
  } catch { return false; }
}

/* ---------- from a hook to a banner ---------- */
function emit(combat, ev) {
  try {
    const key = `${ev.kind}:${ev.round ?? ev.rounds ?? ""}:${ev.back ? "b" : ""}`;
    const now = performance.now();
    const last = lastEvent.get(combat.id);
    if (last && last.key === key && now - last.at < DEDUPE_MS) return;
    lastEvent.set(combat.id, { key, at: now });
    if (lastEvent.size > 40) lastEvent.delete(lastEvent.keys().next().value);
    Banner.show({ ...ev, id: combat.id });
  } catch (e) { console.warn(LOG, "emit failed", e); }
}

/* Year Zero Engine: Combat (resetEachRound) updates the combat several times per round: setHistory (flags), the initiative reset, the redraw
   (turn: 0, diff: false) and only then core's {round, turn}. None of the first ones carries `round`, so the guard below already makes the round
   banner fire exactly once, on the final update; the start banner comes after the duplicates and the first draw (startCombat() awaits them). */
function onUpdateCombat(combat, changes) {
  try {
    if (!combat || changes?.round === undefined) return;
    const to = Number(combat.round) || 0;
    const from = known.has(combat.id) ? known.get(combat.id) : (to === 1 ? 0 : to);   // an unseen combat: only a jump to round 1 is a start
    known.set(combat.id, to);
    if (!combat.scene) { if (relevant(combat)) heard.add(combat.id); else heard.delete(combat.id); }
    // the bar mounts first (same tick), so the start banner already finds its bottom edge (--icbar-bottom) and lands under it
    if (from === 0 && to >= 1) { Bar.syncNow({ loud: true, prefer: combat }); groupStarts(combat, true); }   // ANSH: the start refresh runs here (every client, groupStarts keeps it to the active GM); combatStart fires only on the clicking client
    if (from === to || !ready || !enabled() || !relevant(combat)) return;
    if (from === 0 && to >= 1) {
      const ev = { kind: "start", round: to, count: combat.combatants?.filter?.((c) => Bar.seen(c)).length ?? 0 };   // sweep S034: only the ones this client may see
      const vs = Gate.expected(combat);   // Talking Heads' VS screen for this start: it replaces the banner; no VS after all -> the banner, late
      if (!vs) return emit(combat, ev);
      Gate.waitStart(combat, vs.deadlineMs).then((r) => { if (r !== "start" && ready && enabled() && relevant(combat)) emit(combat, ev); });
      return;
    }
    if (to === 0 && from > 0) return emit(combat, { kind: "end", rounds: from });
    if (edgesOnly()) return;
    emit(combat, { kind: "round", round: to, back: to < from });
  } catch (e) { console.warn(LOG, "updateCombat failed", e); }
}

function onDeleteCombat(combat) {
  try {
    if (!combat) return;
    known.delete(combat.id);
    Bar.removed(combat.id);
    const rounds = Number(combat.round) || 0;
    const was = !combat.scene && heard.delete(combat.id);   // a scene-less combat: relevant when its last round change was (game.combat may already be another one)
    const show = ready && enabled() && rounds > 0 && (relevant(combat) || was);
    if (show) emit(combat, { kind: "end", rounds });
    setTimeout(() => lastEvent.delete(combat.id), DEDUPE_MS * 2);
  } catch (e) { console.warn(LOG, "deleteCombat failed", e); }
}

function on(name, fn) { hookBag.on(name, fn); }

function registerHooks() {
  if (hookBag.size) return;   // registered once
  on("createCombat", (combat) => { try { known.set(combat.id, Number(combat.round) || 0); } catch { /* ignore */ } });
  on("updateCombat", onUpdateCombat);
  on("deleteCombat", onDeleteCombat);
  on("canvasTearDown", () => { Banner.clear(true); Bar.setDown(true); });   // another scene: a banner / the bar of this one must not follow
  on("collapseSidebar", () => { Banner.relayout(); setTimeout(Banner.relayout, 320); Bar.relayout(false); setTimeout(() => Bar.relayout(false), 320); });
  registerBarHooks();
}

/* ---------- the initiative bar: every hook ends in Bar.schedule() (one 60 ms debounced pass; bar.mjs decides what it shows) ---------- */
const MOVE_ONLY = new Set(["x", "y", "elevation", "rotation", "sort", "_id", "_stats", "movementHistory", "level"]);   // token changes that cannot touch a tile
function registerBarHooks() {
  on("canvasReady", () => { Bar.setDown(false); Bar.schedule(); });
  on("createCombat", () => Bar.schedule());
  on("updateCombat", () => Bar.schedule());
  on("createCombatant", () => Bar.schedule(true));
  on("updateCombatant", () => Bar.schedule(true));
  on("deleteCombatant", () => Bar.schedule(true));
  on("renderCombatTracker", () => Bar.schedule());   // the tracker may have switched the viewed combat
  on("updateScene", (scene) => { if (scene === canvas?.scene) Bar.schedule(); });
  on("updateToken", (td, changes) => {
    /* U101: a token shown again has no tile to be touched (hiding took it off the bar): a change of `hidden` always counts */
    if (!Bar.touchesToken(td) && !(changes && "hidden" in changes)) return;
    if (Object.keys(changes ?? {}).every((k) => MOVE_ONLY.has(k))) return;   // dragging a token must not cost a pass per step
    Bar.schedule();
  });
  on("updateToken", (td, changes) => { if (changes && "disposition" in changes) Bar.schedule(); });   // S036: a Secret token turned visible has no tile to be touched
  on("updateActor", (actor, changes) => { if (Bar.touchesActor(actor) || (changes && "ownership" in changes)) Bar.schedule(); });   // S036: raised ownership can unhide a secret tile
  const effect = (e) => { try { if (e?.parent?.documentName === "Actor" && Bar.touchesActor(e.parent)) Bar.schedule(); } catch { /* ignore */ } };
  on("createActiveEffect", effect);   // the defeated status lives on an effect
  on("deleteActiveEffect", effect);
  on("controlToken", () => Bar.paintSelection());
  on("hoverToken", (token, hovered) => Bar.echo(token, hovered));
  for (const hk of ["changeSidebarTab", "renderChatLog", "closeChatLog"]) on(hk, () => { Bar.relayout(false); setTimeout(() => Bar.relayout(false), 300); });      // FXR (U185): also the chat popped out or back in
  on("createCombatant", (cb) => groupStarts(cb?.parent));      // ANSH (A8C-2)
}

/* ANSH (A8C-2, the user 2026-11-12: the bar of a minion group shows how many stand against how many stood at the start, "4/6"): the
   active GM writes on each group's combatant how many stood when it joined the fight, and again when the fight starts. Only that client
   writes; everyone reads it (bar.mjs read). A group of no known count is left alone. */
const groupMembers = (cb) => { const a = cb?.actor; if (a?.type !== "minions") return null; const v = Number(a.system?.derived?.health?.value); return Number.isFinite(v) ? Math.max(0, Math.round(v)) : null; };
function groupStarts(combat, all = false) {
  try {
    if (!combat || !role.isWriter()) return;      // cleanup C6 (IPU-1): the active GM's client
    const up = [];
    for (const cb of combat.combatants ?? []) {
      const n = groupMembers(cb), had = cb.flags?.[MOD]?.groupStart;
      if (n != null && (all || !Number.isFinite(had)) && had !== n) up.push({ _id: cb.id, [`flags.${MOD}.groupStart`]: n });
    }
    if (up.length) combat.updateEmbeddedDocuments("Combatant", up).catch((e) => console.warn(LOG, "group start failed", e));      // async: a combat deleted meanwhile must not leave an unhandled rejection
  } catch (e) { console.warn(LOG, "group start failed", e); }
}

function onReady() {
  try {
    ready = true;
    known.clear();
    for (const c of game.combats ?? []) known.set(c.id, Number(c.round) || 0);
    heard.clear(); for (const c of game.combats ?? []) if (!c.scene && relevant(c)) heard.add(c.id);
    Banner.setSize(get(KEY.size));
    Bar.setSize(get(Bar.KEY.size));
    Bar.setReady(true);
    Bar.setDown(!canvas?.scene);
    Bar.schedule();
    for (const c of game.combats ?? []) groupStarts(c);      // ANSH (A8C-2): a fight already running gets its counts once
    onResize =() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; Banner.relayout(); Bar.relayout(false); }); };
    window.addEventListener("resize", onResize);
    window.addEventListener(ChatPark.MOVED, onResize);   // FXX (U185): the popped-out chat parked, was dragged or closed
    ChatPark.start({ fight: () => Bar.isShowing() });
    const mod = game.modules.get(MOD);
    if (mod) mod.api = { ...(mod.api ?? {}), combatBanner: { preview, clear: () => Banner.clear(true), stop }, sides: Sides.api };
    console.debug(`${LOG} ready`);
  } catch (e) { console.warn(LOG, "ready failed", e); }
}

/* game.modules.get("invincible-plus-ultra").api.combatBanner.preview("start" | "round" | "back" | "end", n): a banner without a combat */
function preview(kind = "round", n = 2) {
  const id = "preview";
  const ev = kind === "start" ? { kind: "start", round: 1, count: 4 }
    : kind === "end" ? { kind: "end", rounds: n }
    : { kind: "round", round: n, back: kind === "back" };
  Banner.show({ ...ev, id });
}

/* ---------- start / stop (called from module.js; both idempotent) ----------
   phases = { init, setup, ready }: the Foundry start-up phases already passed when the dynamic import finished (module.js records them from its
   first line). A phase that has passed runs at once, the others wait for their hook. */
export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);      // cleanup C6 (IPU-18): the one phase runner (sync-local.mjs)
  run("init", () => {
    if (game.system.id !== SYSTEM) return;
    registerSettings();
    registerHooks();
    run("ready", onReady);
  });
}

export function stop() {
  hookBag.dispose();
  if (onResize) { window.removeEventListener("resize", onResize); window.removeEventListener(ChatPark.MOVED, onResize); onResize = null; }
  cancelAnimationFrame(raf); raf = 0;
  Banner.destroy();
  Bar.destroy();
  known.clear(); lastEvent.clear(); heard.clear();
  ready = false; started = false;
}
