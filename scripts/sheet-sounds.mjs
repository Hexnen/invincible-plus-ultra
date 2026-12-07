/* SHEET SOUNDS, part of Invincible - Plus Ultra (the owner, 2026-12-07): short interface sounds on EVERY sheet of the Invincible system
   (the actor sheets: superhero, npc, minions, challenge, vehicle; the item sheet of every item type), heard ONLY by the user who acted. Started from scripts/module.js by the loader (scripts/loader.mjs), like every area.

   This is the INVINCIBLE INTEGRATION of SoundPads' interface-sound API (tabletop-audio-soundpads, api.ui v1: system-agnostic cues + play;
   another system's module brings its own cue set the same way). This file owns only the Invincible preset (which file for which action)
   and the sheet events; loading, measuring the leading silence, gain, the Interface channel and the rate limit are SoundPads'.
   Soft integration: no static import of SoundPads. Without SoundPads (or with a sound pack missing) the cue is simply silent.

   THE PRESET (CUES): a tab switch -> "page flip" (Sounds by Zoty, module `sounds`: its six variants, random); an item dropped onto the
   sheet and created -> "equip armour 1" (WFRP4e Sounds, `wfrp4e-sounds`); an item or an effect deleted -> "unequip 3" (effects: the
   owner, 2026-12-07); every other button of the sheet ->
   "hit pierce 1". Button and drop use a level (target loudness of the file's attack: SoundPads measures the file and sets its gain);
   tab and delete use a fixed gain (their files are quiet: a level would sit at the 1.0 cap). All kept quiet: clicks are frequent. Each seat's own loudness is Foundry's Interface volume.

   WHEN. Buttons and tabs sound on pointerdown (the press, before the click lands: the earliest moment the user's intent is known), keyboard
   activation (a click with detail 0 on the focused control) sounds on that click. One press = one sound, in this order:
     tab        [data-action="tab"] / a [data-tab] in the sheet's tab bar; not the tab already open
     delete     a delete control of an Item or an ActiveEffect (data-action deleteDoc on an item or effect row; deleteBoost on a
                power's sheet, a boost or limit is an Item; deleteEffect on an item sheet): silent at the press, the deletion itself
                sounds (preDeleteItem / preDeleteActiveEffect, below), so a cancelled confirmation stays silent
     button     button, [data-action], a link, [role=button], a checkbox / radio; never a text field, select, text area or editor, never a
                disabled control, never the window's close button
   Drop: a drop on a sheet marks its actor (an item sheet: the actor owning that item, e.g. a boost dropped on a power's sheet); that
   actor's preCreateItem on this seat within DROP_MS sounds "equip" (a drop that only re-sorts the actor's own items creates nothing:
   silent). Delete: preDeleteItem / preDeleteActiveEffect under an actor (or a world item) one of whose sheets (its own or one of its
   items') this user touched within DELETE_MS (covers the context menu's and the boost's confirmation dialog). The effect lists'
   own code is not touched: the sound hangs on the deletion only. pre* hooks run only on the seat that asks for the change: nobody else hears it.
   OPTION: world "sheetSounds" (GMGOVERN: the table's, in the table settings window, Interface > Sheets); SoundPads' own world switch
   "ui:invincible-plus-ultra" (its gear) is the second, SoundPads-side off. The volume of each cue is each user's own, in SoundPads'
   gear (its client setting, under this module's row; 100% = the levels and gains below): not an option of this module. */
import { settings, atPhase } from "./sync-local.mjs";
import { MOD } from "./util.mjs";

export const KEY = "sheetSounds";
const TAS = "tabletop-audio-soundpads";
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
    use: "Sounds on every Invincible sheet (tabs, items dropped, items and effects deleted, buttons), for the person who acts only."
  },
  pl: {
    name: "Karty: dźwięki",
    hint: "Krótkie dźwięki na wszystkich kartach Invincible (postacie, wyzwania, pojazdy, przedmioty): przewracana strona przy zakładce, zbroja przy przeciągniętym na kartę przedmiocie, zdejmowanie przy usuniętym przedmiocie lub efekcie, krótkie uderzenie przy każdym innym przycisku. Słyszy je tylko osoba, która działa (przy swojej głośności Interfejsu). Wymaga Moinen's SoundPads oraz zainstalowanych paczek Sounds by Zoty i WFRP4e Sounds; bez nich cisza.",
    about: "Invincible – Plus Ultra: dźwięki kart",
    cue: { tab: "Zakładka", equip: "Upuszczenie", unequip: "Usunięcie", button: "Przycisk" },
    use: "Dźwięki na wszystkich kartach Invincible (zakładki, przeciągnięte przedmioty, usunięte przedmioty i efekty, przyciski), tylko dla osoby, która działa."
  }
};
const tr = (k) => STR[globalThis.game?.i18n?.lang === "pl" ? "pl" : "en"][k];

/* ---------------------------------------------------------------- pure (sweep-checks/sheet-sounds.mjs) */

export const TAB_SEL = '[data-action="tab"], nav.tabs [data-tab], nav.sheet-tabs [data-tab]';
export const BUTTON_SEL = 'button, [data-action], a[href], a.content-link, [role="button"], input[type="checkbox"], input[type="radio"], input[type="button"]';
const TEXTY = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), select, textarea, [contenteditable=""], [contenteditable="true"], prose-mirror, .editor-content';
const DELETE_ACTIONS = new Set(["deleteDoc", "deleteBoost", "deleteEffect"]);      // an Item or an ActiveEffect: both sound on the deletion

/** What a press on `target` inside a sheet element `root` means: "tab" | "delete" | "button" | null (nothing to play). */
export function classify(target, root) {
  if (!target?.closest || !root?.contains?.(target)) return null;
  if (target.closest(TEXTY)) return null;
  const tab = target.closest(TAB_SEL);
  if (tab && root.contains(tab)) return tab.classList?.contains("active") ? null : "tab";
  const btn = target.closest(BUTTON_SEL);
  if (!btn || !root.contains(btn)) return null;
  if (btn.disabled || btn.getAttribute?.("aria-disabled") === "true") return null;
  const action = btn.dataset?.action;
  if (action === "close") return null;
  if (DELETE_ACTIONS.has(action)) return "delete";
  return "button";
}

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
const sheetOf = (el) => el?.closest?.(SHEET_SEL) ?? null;
/** The key of what a document belongs to: an actor's uuid, or an item's owning actor's, or a world item's own. */
export const ownerKey = (doc) => (doc?.documentName === "Item" ? doc.actor?.uuid ?? doc.uuid : doc?.documentName === "Actor" ? doc.uuid : null);
/** The owner key of a sheet element's document. */
const keyOf = (sheet) => { try { return ownerKey(foundry.applications.instances.get(sheet.id)?.document); } catch { return null; } };

/** SoundPads' api.ui, or null (not installed / not active / an older SoundPads without it). */
function uiApi() {
  const mod = game.modules.get(TAS);
  return mod?.active && mod.api?.ui?.v >= 1 ? mod.api.ui : null;
}
/** Register the preset with SoundPads once it is reachable (idempotent). */
function connect(ui = uiApi()) {
  if (cues || !ui) return cues;
  // each cue named in the user's language: SoundPads' gear shows one volume slider per cue (each user's own)
  const defs = Object.fromEntries(Object.entries(CUES).map(([k, d]) => [k, { ...d, label: tr("cue")[k] }]));
  try { cues = ui.register(MOD, defs, { name: tr("about"), use: tr("use"), icon: "fa-solid fa-book-open" }); } catch (err) { console.warn(`${MOD} | sheet sounds`, err); }
  return cues;
}
function play(name, event) {
  if (!enabled()) return false;
  const set = cues ?? connect();
  return set?.play(name, { event }) ?? false;
}

function onPress(ev, keyboard = false) {
  const sheet = sheetOf(ev.target);
  if (!sheet) return;
  const key = keyOf(sheet);
  if (key) touched.set(key, performance.now());      // any press, the right button too (the context menu's Delete)
  if (!keyboard && (ev.button !== 0 || !ev.isPrimary)) return;
  const kind = classify(ev.target, sheet);
  if (kind === "tab") play("tab", ev);
  else if (kind === "button") play("button", ev);
}
function onClick(ev) {
  // keyboard activation of a focused control (Enter / Space): a click with detail 0 that the pointer did not make
  if (ev.detail !== 0 || ev.pointerType || !(ev.target instanceof HTMLElement) || document.activeElement !== ev.target) return;
  onPress(ev, true);
}
function onDrop(ev) {
  const sheet = sheetOf(ev.target);
  const key = sheet && keyOf(sheet);
  if (key) dropped.set(key, performance.now());
}
const recent = (map, uuid, ms) => { const t = map.get(uuid); return t !== undefined && performance.now() - t <= ms; };

function onPreCreateItem(item, data, options, userId) {
  if (userId !== game.user?.id) return;
  const uuid = item?.parent?.uuid;
  if (!uuid || !recent(dropped, uuid, DROP_MS)) return;
  play("equip", null);
}
function onPreDeleteItem(item, options, userId) {
  if (userId !== game.user?.id) return;
  const key = ownerKey(item?.parent);
  if (!key || !recent(touched, key, DELETE_MS)) return;
  play("unequip", null);
}
/** An effect deleted (on an actor or on an item): the same delete sound (the owner, 2026-12-07). */
function onPreDeleteEffect(effect, options, userId) {
  if (userId !== game.user?.id) return;
  const key = ownerKey(effect?.parent);
  if (!key || !recent(touched, key, DELETE_MS)) return;
  play("unequip", null);
}

function registerSettings() {
  try {
    if (game.settings.settings.has(`${MOD}.${KEY}`)) return;
    game.settings.register(MOD, KEY, { name: tr("name"), hint: tr("hint"), scope: "world", config: false, type: Boolean, default: true });
  } catch (err) { console.warn(`${MOD} | sheet sounds setting`, err); }
}

function install() {
  document.addEventListener("pointerdown", onPress, { capture: true, passive: true });
  document.addEventListener("click", onClick, { capture: true, passive: true });
  document.addEventListener("drop", onDrop, { capture: true, passive: true });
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
