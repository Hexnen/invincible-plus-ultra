/* Tactical combat: the ONE entry point. start() is called from a guarded dynamic import at the tail of scripts/module.js.
   init:  the settings; api.tactics (idle); then, only when tactical combat runs on this world, the module's own Combat class.
   ready: the relay, the executor's hooks (roll messages, joining and leaving combatants), the change notifications for the widgets
          (api.tactics.subscribe), the minimal prompt dialogs.
   WHEN IT RUNS [D]: the world setting `tacticsEnabled` is on AND the module's card initiative is in charge (`tacticsInitiative` on and
   Year Zero Engine: Combat not active). The round driver and the action engine work on one state, so there is no half: without the
   own initiative there is no round for the engine to act in.
   TACB (the user 2026-11-13): the setting makes tactical combat AVAILABLE; the GM chooses per fight at its start. The combat tab gets a
   yellow Tactics button above Begin Combat (combat-class.mjs startField): Tactics starts a tactical fight, Begin Combat an ordinary one,
   which carries no state and so is read as not ours by every part (source.mjs tacticsState), for every user and after a reload. The map's
   own rule mechanics are handed over only while a tactical fight is on the table (movement.mjs drive). [TACB-1..3 in combat-questions.md]
   TACDEFAULT (the owner 2026-11-16): the setting is ON by default, so a world that never touched it has tactical combat available. A
   value the GM stored (on or off) stays as stored.
   - `tacticsEnabled` off (the GM switched it off): nothing but the settings and an idle api.tactics exists. No Combat class, no socket
     listener, no hook, no executor: the module behaves exactly as before this feature, and the other parts keep reading yze-combat or
     the core tracker through scripts/yze.mjs.
   - yze-combat active: the same, whatever the setting says. The GM is told once per load only when the setting was switched on BY HAND
     (a stored value, chosen()): a world that merely has the default is not nagged about a module it uses on purpose. The same rule
     holds for the note about the card initiative being switched off.
   Everything is in try / catch: a failure here must not break the tracker. */
import { atPhase } from "../sync-local.mjs";
import * as Store from "./store.mjs";
import * as Relay from "./relay.mjs";
import * as Engine from "./engine.mjs";
import * as Klass from "./combat-class.mjs";
import * as Sys from "./system-adapter.mjs";
import * as Summons from "./summons.mjs";
import { setLive } from "./source.mjs";
import { attach, setRunning, isRunning, tacticsApi } from "./api.mjs";
import * as Mv from "./movement.mjs";
import { t } from "./lang.mjs";
import * as V from "./view-pure.mjs";
import * as Trace from "./trace-pure.mjs";

const MOD = Store.MOD;
let started = false;
const last = new Map();        // combat id -> raw state + journal strings last announced

function registerSettings() {
  const has = (key) => game.settings.settings.has(`${MOD}.${key}`);
  const reg = (key, data) => { if (!has(key)) game.settings.register(MOD, key, data); };
  const name = (key) => ({ name: t(`ITAC.Settings.${key}.Name`), hint: t(`ITAC.Settings.${key}.Hint`) });
  reg("tacticsEnabled", { ...name("tacticsEnabled"), scope: "world", config: true, type: Boolean, default: true, requiresReload: true });      // spec 17; TACDEFAULT: on by default
  reg("tacticsInitiative", { ...name("tacticsInitiative"), scope: "world", config: true, type: Boolean, default: true, requiresReload: true });
  reg("tacticsRedraw", { ...name("tacticsRedraw"), scope: "world", config: true, type: String, default: "everyRound",
    choices: { everyRound: t("ITAC.Redraw.everyRound"), firstRoundOnly: t("ITAC.Redraw.firstRoundOnly") } });      // [I2] [B2277]
  reg("tacticsPushOrder", { ...name("tacticsPushOrder"), scope: "world", config: true, type: String, default: "afterDefence",
    choices: { afterDefence: t("ITAC.PushOrder.afterDefence"), beforeDefence: t("ITAC.PushOrder.beforeDefence") } });      // [R3] [OQ-9]: read when a fight starts
  /* U53 / U57 / U58: feedback to the player. GMGOVERN: the options are the table's (world scope, the GM chooses in the table settings
     window): the first-fight hints, the summary card, the volume of the two sounds (0 = off; a seat's own Foundry interface volume
     scales it). Which hints a seat has already seen stays that seat's own memory (tacticsHintsSeen, table/defs.mjs SEAT_MEMORY). */
  reg("tacticsHints", { ...name("tacticsHints"), scope: "world", config: false, type: Boolean, default: true, onChange: (on) => { try { tacticsApi.ui?.hintsSwitched?.(on); } catch { /* the surfaces are not up */ } } });
  reg("tacticsHintsSeen", { scope: "client", config: false, type: String, default: "[]" });
  reg("tacticsSummary", { ...name("tacticsSummary"), scope: "world", config: false, type: Boolean, default: true });
  reg("tacticsSoundVolume", { ...name("tacticsSoundVolume"), scope: "world", config: false, type: Number, range: { min: 0, max: 1, step: 0.05 }, default: 0.5 });
  /* U62: the size of the dock, the desk and their cards (a slider; separate from Foundry's interface scale). GMGOVERN: the table's. */
  reg("tacticsUiScale", { ...name("tacticsUiScale"), scope: "world", config: false, type: Number, range: { min: 80, max: 140, step: 5 }, default: 100, onChange: (v) => { try { tacticsApi.ui?.rescale?.(v); } catch { /* the surfaces are not up */ } } });
}
/** TACDEFAULT: the GM stored a value of `tacticsEnabled` in this world (a Setting document exists), as opposed to the default being read */
export const chosen = () => { try { return !!game.settings.storage?.get("world")?.getSetting?.(`${MOD}.tacticsEnabled`, null); } catch { return false; } };
/** what stands in the way of tactical combat on this world: null (it runs) | "off" | "yze" | "noInitiative" */
export function blocker() {
  try {
    if (game.system.id !== Sys.SYSTEM_ID) return "off";
    if (Store.setting("tacticsEnabled", false) !== true) return "off";
    if (game.modules.get("yze-combat")?.active) return "yze";
    if (Store.setting("tacticsInitiative", true) === false) return "noInitiative";
    return null;
  } catch { return "off"; }
}

const rawOf = (combat) => { const f = combat?.flags?.[MOD]?.tactics; return `${typeof f?.state === "string" ? f.state : ""}\n${typeof f?.log === "string" ? f.log : ""}`; };
function announce(combat) {
  try {
    const raw = rawOf(combat);
    if (last.get(combat.id) === raw) return;
    last.set(combat.id, raw);
    Store.notify({ kind: "state", combat, state: Store.stateOf(combat) });
  } catch (e) { console.warn(`${MOD} | tactics announce`, e); }
}

/* RLD: the surfaces' files (ui/prompts.mjs, ui/main.mjs) are fetched and evaluated from init on, so at ready the prompts and the surfaces
   start at once. Before, both imports began only at ready, one after the other, while the scene's first frames, Dice So Nice and the map's
   reveal kept the page busy: the dock and the desk came 1-1.3 s after ready (measured, perf-notes.md "RLD"). Safe to load early: they only
   define things at load (no hook, no DOM, no read of game). What starts, and when (ready), is unchanged. A failed early fetch is asked
   again when needed; one more try after a pause: a module fetch that fails once (a busy server) must not leave a player on the fallback
   dialogs for the whole session. */
const surfacesFile = () => import("./ui/main.mjs").catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => import(`./ui/main.mjs?retry=${Date.now()}`)));
let early = null, surfaces = null;      // surfaces: the surfaces' module once loaded (the keybinding calls its keyAction)
const preload = () => { early ??= { prompts: import("./ui/prompts.mjs").catch(() => import("./ui/prompts.mjs")), ui: import("./ui/main.mjs").catch(() => surfacesFile()) }; early.ui.then((m) => { surfaces = m; }).catch(() => {}); };
/* the keybinding "Tactics: end turn" (Shift+Space, rebindable): the first press opens the question "End the turn?", the second confirms.
   Bare Space stays Foundry's (the GM's pause) except as the Yes of an open question (ui/keys-pure.mjs). Registered in init, only when
   tactical combat runs on this world; the surfaces' keyAction says false (the key is not consumed) whenever the dock does not act on it. */
const registerKeys = () => { try { if (!game.keybindings.actions.has(`${MOD}.tacticsEndTurn`)) game.keybindings.register(MOD, "tacticsEndTurn", { name: t("ITAC.Key.endTurn.Name"), hint: t("ITAC.Key.endTurn.Hint"),
  editable: [{ key: "Space", modifiers: ["Shift"] }], restricted: false, repeat: false, precedence: CONST.KEYBINDING_PRECEDENCE.NORMAL, onDown: () => { try { return !!surfaces?.keyAction?.("EndTurn"); } catch { return false; } } }); } catch (e) { console.warn(`${MOD} | tactics: keybinding not registered`, e); } };

/** ready: everything that listens. Only called when tactical combat runs on this world. */
async function startRunning() {
  /* D125: what a combatant's facts could not carry is never dropped in silence: the console on every client, a notification for the GM (trace-pure.mjs) */
  Trace.setSink((n) => { console.warn(`${MOD} | tactics: ${n.kind} (${n.area})`, n); if (Store.isStaff(game.user)) ui.notifications?.warn(t(`ITAC.warn.${n.kind}`, { who: n.who || "?", what: n.what || n.area, raw: n.raw }), { permanent: false }); });
  Relay.start();
  Engine.start();
  const Prompts = await (early?.prompts ?? import("./ui/prompts.mjs"));
  Klass.setEndSceneAsk((combat) => Prompts.sceneEnd(combat));
  Hooks.on("renderCombatTracker", (app, html) => Klass.startField(app, html));      // TACB: the Tactics button above Begin Combat, the surprise attack field (ANSG FXT-10) beside it
  try { ui.combat?.render?.(); } catch { /* not drawn yet */ }
  Store.subscribe(() => Prompts.sync());
  /* the designed surfaces (ui/main.mjs: the action dock and the GM desk); when they cannot start, the minimal dialogs above stay in charge */
  try { const UI = await (early?.ui ?? surfacesFile()); if (UI.start()) Prompts.setSurfaces(true); surfaces = UI; } catch (e) { console.warn(`${MOD} | tactics surfaces failed to start`, e); }
  Hooks.on("updateCombat", (combat, changes) => { if (changes?.flags?.[MOD] !== undefined || "round" in (changes ?? {}) || "turn" in (changes ?? {})) announce(combat); });
  Hooks.on("createCombat", (combat) => announce(combat));
  Hooks.on("deleteCombat", (combat) => { last.delete(combat.id); Store.notify({ kind: "deleted", combat, state: null }); Summons.clearCopies(combat.id); });   // D98
  Hooks.on("combatStart", () => Prompts.sync());
  Hooks.on("preCreateChatMessage", (m) => Sys.keepRollPrivate(m));       // U7: a roll for the GM alone stays so when it is pushed
  // joining and leaving (spec 3.3): the executor brings the state in line
  Hooks.on("createCombatant", (c) => Engine.scheduleRoster(c.parent));
  /* FXE3 (D204): a hidden combatant about to be deleted (the tracker, a summon dismissed, a chase's escape) is written down on the Combat
     first (view-pure hidLeftAdd; engine.mjs metaOf reads it), so the players' views keep hiding it once it is gone. Only staff delete. */
  Hooks.on("preDeleteCombatant", (cb) => { try { const c = cb?.parent; if (c && game.user?.isGM && Store.stateOf(c) && V.concealed(cb, cb.token)) Store.leaveWrite(c, "hidLeft", (now) => V.hidLeftAdd(now, cb.id)); } catch (e) { console.warn(`${MOD} | tactics hidden leave`, e); } });
  /* FXR2 (FF8-D5): one the table could see is written down with its name (view-pure leftNameAdd), so a news line about it still names it */
  Hooks.on("preDeleteCombatant", (cb) => { try { const c = cb?.parent; if (c && game.user?.isGM && Store.stateOf(c) && !V.concealed(cb, cb.token)) Store.leaveWrite(c, "leftNames", (now) => V.leftNameAdd(now, cb.id, cb.name ?? cb.actor?.name)); } catch (e) { console.warn(`${MOD} | tactics leave`, e); } });
  /* hunt-r4: a player may delete a combatant of their own (the token HUD's combat toggle); preDeleteCombatant runs on the deleting client only,
     and a player cannot write the Combat: the executor writes the leave down after the fact (the deleted document still has its name and token) */
  Hooks.on("deleteCombatant", (cb, _o, userId) => { try { const c = cb?.parent; if (!c || !Store.iAmExecutor() || !Store.stateOf(c) || game.users.get(userId)?.isGM === true) return; if (V.concealed(cb, cb.token)) Store.leaveWrite(c, "hidLeft", (now) => V.hidLeftAdd(now, cb.id)); else Store.leaveWrite(c, "leftNames", (now) => V.leftNameAdd(now, cb.id, cb.name ?? cb.actor?.name)); } catch (e) { console.warn(`${MOD} | tactics leave (player)`, e); } });
  Hooks.on("deleteCombatant", (c) => Engine.scheduleRoster(c.parent));
  Hooks.on("updateCombatant", (c, changes) => { if (changes && ("defeated" in changes || "actorId" in changes || "tokenId" in changes || changes.flags?.[MOD]?.tactics !== undefined)) Engine.scheduleRoster(c.parent); });
  Hooks.on("userConnected", () => Prompts.sync());                          // a prompt of a player who left falls to the executor
  /* U113 (view-pure.hideFollows): in a running fight the token's and the combatant's "hidden" are one switch. Carried on the client of
     the GM who flipped one (the token HUD, the tracker's eye), never by anybody else: no echo, no second writer. */
  const fighting = (c) => { try { return !!c && !!Store.stateOf(c); } catch { return false; } };
  Hooks.on("updateToken", (td, ch, _o, userId) => {
    try {
      if (userId !== game.user.id || !Store.isStaff(game.user) || !ch || !("hidden" in ch)) return;
      for (const c of game.combats ?? []) if (fighting(c)) for (const cb of c.combatants) if (cb.tokenId === td.id && cb.sceneId === td.parent?.id && V.hideFollows(ch.hidden, cb.hidden)) cb.update({ hidden: ch.hidden }).catch(() => {});
    } catch (e) { console.warn(`${MOD} | tactics: token hidden`, e); }
  });
  Hooks.on("updateCombatant", (cb, ch, _o, userId) => {
    try {
      if (userId !== game.user.id || !Store.isStaff(game.user) || !ch || !("hidden" in ch) || !fighting(cb.parent)) return;
      const td = cb.token;
      if (td && V.hideFollows(ch.hidden, td.hidden)) td.update({ hidden: ch.hidden }).catch(() => {});
    } catch (e) { console.warn(`${MOD} | tactics: combatant hidden`, e); }
  });
  for (const c of game.combats ?? []) last.set(c.id, rawOf(c));
  Prompts.sync();
  const moveHost = { ...Engine.moveHost(), request: (req) => tacticsApi.request(req) };
  Mv.install(moveHost); Hooks.on("canvasReady", () => { Mv.install(moveHost); Mv.drive(); });      // P3: step listener, the map's rules driver, cost confirmation on a dragged token
  /* TACB: the map's rules go to this module only while a tactical fight is on the table (movement.mjs drive) */
  for (const hk of ["createCombat", "updateCombat", "deleteCombat", "combatStart"]) Hooks.on(hk, () => setTimeout(() => Mv.drive(), 0));
  Store.subscribe(() => Mv.drive());
  if (Store.iAmExecutor()) {
    if (!Klass.installed()) ui.notifications.warn(t("ITAC.Note.NotInstalled"), { console: false });
    Sys.compat().then((list) => {
      const { changed, closed } = Sys.compatNotes(list);
      if (changed.length || closed.length) console.warn(`${MOD} | tactics: system compatibility`, list);
      if (changed.length) ui.notifications?.warn(t("ITAC.warn.compat", { names: changed.join(", ") }));
      if (closed.length) ui.notifications?.warn(t("ITAC.warn.packsClosed", { names: closed.join(", ") }), { permanent: false });      // U73: the server's matter, not the system's
    }).catch(() => {});
  }
}

export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);      // cleanup C6 (IPU-18): the one phase runner (sync-local.mjs)
  run("init", () => {
    try {
      if (game.system.id !== Sys.SYSTEM_ID) { setLive(false); return; }
      registerSettings();
      attach();
      const why = blocker();
      setRunning(!why); setLive(!why);
      if (!why) Klass.install({ late: !!phases.init });        // the import resolved after init: documents may already exist
      if (!why && typeof document !== "undefined") preload();
      if (!why && typeof document !== "undefined") registerKeys();      // the keybinding "Tactics: end turn" (Shift+Space)      // RLD: the surfaces' files from now on (a page only), started at ready as before
      run("ready", async () => {
        try {
          attach();
          /* D109: a GM's client writes the language it reads on its own user: a player's client says an intention (only the GMs see it, ui/board.mjs) in it */
          try { const u = game.user, lang = game.i18n?.lang; if (!why && u?.isGM && lang && typeof u.setFlag === "function" && u.getFlag(MOD, "lang") !== lang) u.setFlag(MOD, "lang", lang).catch(() => {}); } catch { /* the intention keeps the player's words */ }
          if (!why) await startRunning();
          else if (why !== "off" && game.user.isGM && chosen()) ui.notifications.warn(t(why === "yze" ? "ITAC.Note.Yze" : "ITAC.Note.NoInitiative"), { permanent: false, console: false });
        } catch (e) { console.warn(`${MOD} | tactical combat failed to start (ready)`, e); }
      });
    } catch (e) { console.warn(`${MOD} | tactical combat failed to start`, e); }
  });
}
export const running = isRunning;
/** Test helper: let start() run again (a reload of the world, as far as this file is concerned). */
export const _reset = () => { started = false; };
