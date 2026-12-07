/* SHEET SOUNDS, part of Invincible - Plus Ultra (the owner, 2026-12-07): short interface sounds on EVERY sheet of the Invincible system
   (the actor sheets: superhero, npc, minions, challenge, vehicle; the item sheet of every item type), heard ONLY by the user who acted. Started from scripts/module.js by the loader (scripts/loader.mjs), like every area.

   This is the INVINCIBLE INTEGRATION of SoundPads' interface-sound API (moinens-soundpad, before 1.0.0 tabletop-audio-soundpads; api.ui v2: system-agnostic cues + play +
   AREAS; another system's module brings its own cue set the same way). This file owns only the Invincible preset (which file for which
   action) and what a press on a sheet means; loading, measuring the leading silence, gain, the Interface channel, the rate limit AND the
   listening are SoundPads': its ONE click dispatcher (ui-press.mjs: one capture listener for the whole document, for every module) asks
   the innermost registered area what a press means, so a press plays exactly one cue. This file has NO document listener of its own.
   Soft integration: no static import of SoundPads. Without SoundPads (or an older one without areas, api.ui v < 2, or with a sound pack
   missing) the cue is simply silent.

   TWO AREAS, two owners in SoundPads (each its own row, world switch and volume sliders in SoundPads' gear):
     "invincible-plus-ultra"     the system's sheets (SHEET_SEL, priority 10): the preset below
     "invincible-plus-ultra-ui"  this module's own interface (UI_SEL: its windows and dialogs, the challenges bar, combat bar and banner,
                                 party panel, tactics dock / desk / chase, turn tray and message, the table settings, lettering windows,
                                 the chat cards it restyles): ONE plain click on every control (the owner, 2026-12-07: «rudimentary, only
                                 the plain click»). Its only switch is SoundPads' (no client options here: GMGOVERN).
   Everything else in Foundry gets SoundPads' own "Foundry" click (its fallback area); the sheets' richer cues are never doubled by it.

   THE PRESET (CUES): a tab switch -> "page flip" (Sounds by Zoty, module `sounds`: its six variants, random); an item dropped onto the
   sheet and created -> "equip armour 1" (WFRP4e Sounds, `wfrp4e-sounds`); an item or an effect deleted -> "unequip 3" (effects: the
   owner, 2026-12-07); every other button of the sheet ->
   "hit pierce 1". Button and drop use a level (target loudness of the file's attack: SoundPads measures the file and sets its gain);
   tab and delete use a fixed gain (their files are quiet: a level would sit at the 1.0 cap). All kept quiet: clicks are frequent. Each seat's own loudness is Foundry's Interface volume.

   WHEN (SoundPads' dispatcher): on pointerdown (the press, the earliest moment the user's intent is known); keyboard activation (a click
   with detail 0 on the focused control) on that click; a control inside a draggable row (an item row: a press may start a drag, which
   must be silent) on its click. Text fields, selects, editors, disabled controls and the window's close button are never a press (the
   dispatcher's rule, shared by every area). One press = one sound, in this order:
     tab        [data-action="tab"] / a [data-tab] in the sheet's tab bar; not the tab already open
     delete     a delete control of an Item or an ActiveEffect (data-action deleteDoc on an item or effect row; deleteBoost on a
                power's sheet, a boost or limit is an Item; deleteEffect on an item sheet): silent at the press, the deletion itself
                sounds (preDeleteItem / preDeleteActiveEffect, below), so a cancelled confirmation stays silent
     button     every other control (the dispatcher's: button, [data-action], a link, [role=button], a checkbox / radio, ...)
   Drop: a drop on a sheet marks its actor (an item sheet: the actor owning that item, e.g. a boost dropped on a power's sheet); that
   actor's preCreateItem on this seat within DROP_MS sounds "equip" (a drop that only re-sorts the actor's own items creates nothing:
   silent). Delete: preDeleteItem / preDeleteActiveEffect under an actor (or a world item) one of whose sheets (its own or one of its
   items') this user touched within DELETE_MS (covers the context menu's and the boost's confirmation dialog). The effect lists'
   own code is not touched: the sound hangs on the deletion only. pre* hooks run only on the seat that asks for the change: nobody else hears it.
   A confirmation dialog's or context menu's click is held by the dispatcher for one macrotask: the deletion's "unequip" (played in that
   click's own microtasks) cancels it, so the confirming press is heard once, as the deletion.
   OPTION: world "sheetSounds" (GMGOVERN: the table's, in the table settings window, Interface > Sheets); SoundPads' own world switch
   "ui:invincible-plus-ultra" (its gear) is the second, SoundPads-side off. The volume of each cue is each user's own, in SoundPads'
   gear (its client setting, under this module's row; 100% = the levels and gains below): not an option of this module. */
import { settings, atPhase } from "./sync-local.mjs";
import { MOD } from "./util.mjs";

export const KEY = "sheetSounds";
/* SoundPad's id since its 1.0.0 rename, and the old id (used while only the old module is active; with both active the new one stays
   passive). The hook tabletopAudioUiReady has the same name under both. */
const TAS = "moinens-soundpad", TAS_OLD = "tabletop-audio-soundpads";
const DROP_MS = 4000;
const DELETE_MS = 15000;

/* the Invincible preset: SoundPads api.ui defs (module = the sound pack's module id, files inside it) */
export const CUES = Object.freeze({
  tab: { module: "sounds", files: [1, 2, 3, 4, 5, 6].map((n) => `assets/actions/page-flip/page-flip-0${n}.ogg`), gain: 0.75, minGapMs: 80, voices: 2 },      // fixed 0.75 (-2.5 dB): lowered at the owner's request, 2026-12-07 (was level -34, which the quiet flips hit at the 1.0 cap)
  equip: { module: "wfrp4e-sounds", files: ["sounds/item/equip_armour_1.ogg"], level: -31, minGapMs: 150, voices: 2 },
  unequip: { module: "wfrp4e-sounds", files: ["sounds/item/unequip_3.ogg"], gain: 0.75, minGapMs: 150, voices: 2 },      // fixed 0.75 (-2.5 dB): lowered at the owner's request, 2026-12-07 (was level -31 = gain 1.0, capped)
  button: { module: "wfrp4e-sounds", files: ["sounds/hit/hit_pierce_1.ogg"], level: -34, duration: 0.45, minGapMs: 60, voices: 3 }      // -34: raised 3 dB at the owner's request, 2026-12-07 (was -37); no fadeOut: the cut at 0.45 s lands on the file's -75 dB floor, and a fade would schedule an extra timer node per click
});

const STR = {
  en: {
    name: "Sheets: sounds",
    hint: "Short sounds on every Invincible sheet (characters, challenges, vehicles, items): a page flip on a tab, armour on an item dropped onto a sheet, unequipping on an item or effect deleted, a short hit on every other button. Only the person who acts hears them (at their Interface volume). Needs Moinen's SoundPads and the sound packs Sounds by Zoty and WFRP4e Sounds installed; without them, silence.",
    about: "Invincible – Plus Ultra: sheet sounds",
    cue: { tab: "Tab", equip: "Drop", unequip: "Delete", button: "Button" },
    use: "Sounds on every Invincible sheet (tabs, items dropped, items and effects deleted, buttons), for the person who acts only.",
    uiAbout: "Invincible – Plus Ultra: its windows and HUDs",
    uiUse: "A plain click on the buttons of this module's own windows, dialogs and HUDs (challenges, combat bar, party, tactics, turn, table settings, chat cards), for the person who acts only.",
    uiCue: "Click"
  },
  pl: {
    name: "Karty: dźwięki",
    hint: "Krótkie dźwięki na wszystkich kartach Invincible (postacie, wyzwania, pojazdy, przedmioty): przewracana strona przy zakładce, zbroja przy przeciągniętym na kartę przedmiocie, zdejmowanie przy usuniętym przedmiocie lub efekcie, krótkie uderzenie przy każdym innym przycisku. Słyszy je tylko osoba, która działa (przy swojej głośności Interfejsu). Wymaga Moinen's SoundPads oraz zainstalowanych paczek Sounds by Zoty i WFRP4e Sounds; bez nich cisza.",
    about: "Invincible – Plus Ultra: dźwięki kart",
    cue: { tab: "Zakładka", equip: "Upuszczenie", unequip: "Usunięcie", button: "Przycisk" },
    use: "Dźwięki na wszystkich kartach Invincible (zakładki, przeciągnięte przedmioty, usunięte przedmioty i efekty, przyciski), tylko dla osoby, która działa.",
    uiAbout: "Invincible – Plus Ultra: okna i panele",
    uiUse: "Zwykły klik na przyciskach własnych okien, dialogów i paneli modułu (wyzwania, pasek walki, drużyna, taktyka, tura, ustawienia stołu, karty czatu), tylko dla osoby, która działa.",
    uiCue: "Klik"
  }
};
const tr = (k) => STR[globalThis.game?.i18n?.lang === "pl" ? "pl" : "en"][k];

/* this module's own interface: one plain click (owner "invincible-plus-ultra-ui"). Game Audio Bundle 1 "Button_On_Off_064": one short
   push-button click (~22 ms above -40 dB; its small pre-click sits under SoundPads' leading-silence threshold and is skipped), another
   click than the Foundry-wide one (a switch) so the module's own panels are told apart by ear; its file peaks at +1.1 dBFS, a fixed
   0.18 puts the peak near -14 dBFS like the sheets' button and the Foundry click. */
export const UI_OWNER = `${MOD}-ui`;
export const UI_CUES = Object.freeze({
  click: { module: "gAudioBundle-1", files: ["src/Buttons And Switches/Button_On_Off_064.ogg"], gain: 0.18, duration: 0.2, minGapMs: 50, voices: 2 }
});

/* ---------------------------------------------------------------- pure (sweep-checks/sheet-sounds.mjs) */

export const TAB_SEL = '[data-action="tab"], nav.tabs [data-tab], nav.sheet-tabs [data-tab]';
const DELETE_ACTIONS = new Set(["deleteDoc", "deleteBoost", "deleteEffect"]);      // an Item or an ActiveEffect: both sound on the deletion

/**
 * What a press means inside a sheet element `root`: "tab" | "delete" | "button" | null (nothing to play). `control` is the control the
 * dispatcher found (SoundPads ui-press.mjs controlOf: text fields, disabled controls and close buttons are already null).
 */
export function classify(target, control, root) {
  if (!target?.closest || !root?.contains?.(target)) return null;
  const tab = target.closest(TAB_SEL);
  if (tab && root.contains(tab)) return tab.classList?.contains("active") ? null : "tab";
  if (!control || !root.contains(control)) return null;
  if (DELETE_ACTIONS.has(control.dataset?.action)) return "delete";
  return "button";
}

/* this module's own interface roots (the plain click's area). The system's sheets are the sheets' area (priority 10 wins where both match). */
export const UI_SEL = [
  ".invincible-plus-ultra",                                                                  // its ApplicationV2 windows (base, chargen, log, session, stats, pickers)
  ".ipb-dialog", ".ipc-dialog", ".ipl-dialog", ".ips-dialog", ".itn-dialog",                  // its dialogs
  ".ipt-app", ".ipu-tka-app", ".letr-app",                                                   // table settings, token animations, lettering windows
  "#invincible-challenges", "#invincible-challenges-umenu", "#invincible-combat-bar", "#invincible-combat-banner", "#invincible-party",
  "#invincible-tactics-dock", "#invincible-tactics-desk", "#invincible-tactics-chase", "#invincible-turn-tray", "#invincible-turn-message",
  "#ipl-session-toast",
  ".chat-message"                                                                            // the chat cards it restyles
].join(", ");

/* ---------------------------------------------------------------- Foundry */

let started = false, cues = null;
const touched = new Map();      // actor uuid -> performance.now() of this user's last press on its sheet
const dropped = new Map();      // actor uuid -> performance.now() of the last drop on its sheet

/* the option is read on every press: through the module's settings memo (a plain game.settings.get of a world setting searches every
   Setting and may build a document each time; stall audit 2026-12-03), dropped by the memo itself when the setting changes */
let memo = null;
const enabled = () => { memo ??= settings.memo([`${MOD}.${KEY}`]); return memo(`${MOD}.${KEY}`, true) !== false; };
/* every sheet of the system: its actor sheets carry the classes "invincible actor", its item sheet "invincible item" */
export const SHEET_SEL = ".application.invincible.actor, .application.invincible.item";
/** The key of what a document belongs to: an actor's uuid, or an item's owning actor's, or a world item's own. */
export const ownerKey = (doc) => (doc?.documentName === "Item" ? doc.actor?.uuid ?? doc.uuid : doc?.documentName === "Actor" ? doc.uuid : null);
/** The owner key of a sheet element's document. */
const keyOf = (sheet) => { try { return ownerKey(foundry.applications.instances.get(sheet.id)?.document); } catch { return null; } };

/** SoundPads' api.ui with areas, or null (not installed / not active / an older SoundPads: api.ui v < 2). */
function uiApi() {
  const cur = game.modules.get(TAS), old = game.modules.get(TAS_OLD);
  const mod = cur?.active && !old?.active ? cur : old;
  return mod?.active && mod.api?.ui?.v >= 2 ? mod.api.ui : null;
}
/** The sheets' area: what a press means is classify's; any press (the right button too: the context menu's Delete) marks the sheet's
 *  actor as touched, a drop marks it as dropped on. */
const SHEET_AREA = Object.freeze({
  id: "sheets", selector: SHEET_SEL, priority: 10,
  press: ({ target, control, root }) => {
    if (!enabled()) return null;
    const kind = classify(target, control, root);
    return kind === "tab" || kind === "button" ? kind : null;      // "delete": silent at the press, the deletion sounds
  },
  touch: (_ev, root) => { const key = keyOf(root); if (key) touched.set(key, performance.now()); },
  drop: (_ev, root) => { const key = keyOf(root); if (key) dropped.set(key, performance.now()); }
});
/** Register both cue sets and their areas with SoundPads once it is reachable (idempotent). */
function connect(ui = uiApi()) {
  if (cues || !ui) return cues;
  // each cue named in the user's language: SoundPads' gear shows one volume slider per cue (each user's own)
  const defs = Object.fromEntries(Object.entries(CUES).map(([k, d]) => [k, { ...d, label: tr("cue")[k] }]));
  try {
    cues = ui.register(MOD, defs, { name: tr("about"), use: tr("use"), icon: "fa-solid fa-book-open" });
    cues.area(SHEET_AREA);
    const plain = ui.register(UI_OWNER, { click: { ...UI_CUES.click, label: tr("uiCue") } }, { module: MOD, name: tr("uiAbout"), use: tr("uiUse"), icon: "fa-solid fa-mask" });
    plain.area({ id: "ui", selector: UI_SEL, cue: "click" });
  } catch (err) { console.warn(`${MOD} | sheet sounds`, err); }
  return cues;
}
function play(name) {
  if (!enabled()) return false;
  const set = cues ?? connect();
  return set?.play(name, { event: null }) ?? false;
}
const recent = (map, uuid, ms) => { const t = map.get(uuid); return t !== undefined && performance.now() - t <= ms; };

function onPreCreateItem(item, data, options, userId) {
  if (userId !== game.user?.id) return;
  const uuid = item?.parent?.uuid;
  if (!uuid || !recent(dropped, uuid, DROP_MS)) return;
  play("equip");
}
function onPreDeleteItem(item, options, userId) {
  if (userId !== game.user?.id) return;
  const key = ownerKey(item?.parent);
  if (!key || !recent(touched, key, DELETE_MS)) return;
  play("unequip");
}
/** An effect deleted (on an actor or on an item): the same delete sound (the owner, 2026-12-07). */
function onPreDeleteEffect(effect, options, userId) {
  if (userId !== game.user?.id) return;
  const key = ownerKey(effect?.parent);
  if (!key || !recent(touched, key, DELETE_MS)) return;
  play("unequip");
}

function registerSettings() {
  try {
    if (game.settings.settings.has(`${MOD}.${KEY}`)) return;
    game.settings.register(MOD, KEY, { name: tr("name"), hint: tr("hint"), scope: "world", config: false, type: Boolean, default: true });
  } catch (err) { console.warn(`${MOD} | sheet sounds setting`, err); }
}

function install() {
  Hooks.on("preCreateItem", onPreCreateItem);
  Hooks.on("preDeleteItem", onPreDeleteItem);
  Hooks.on("preDeleteActiveEffect", onPreDeleteEffect);
  // SoundPads builds its api on its own "ready" (after awaits) and says so with this hook; it may also be there already
  Hooks.on("tabletopAudioUiReady", (ui) => connect(ui));
  connect();
}

export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);
  run("init", registerSettings);
  run("ready", install);
}
