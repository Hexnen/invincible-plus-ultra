/* EFFECTS TAB, part of Invincible - Plus Ultra (the owner, 2026-12-07): two fixes for the system's Effects tab (system 2.1.x), installed from
   scripts/module.js. Every lookup is guarded: a changed system degrades to "the system's own behaviour", never to an error.

   1. "New Effect" in the Temporary group made a PASSIVE effect. The system's button carries data-duration.rounds="1" and its createDoc
      handler copies every data-* attribute into the creation data as a STRING ({duration: {rounds: "1"}}). Foundry v14 replaced the old
      duration fields (rounds / turns / seconds) with {value, units, expiry}; its migration of the old shape moves a legacy unit only when
      it is a NUMBER (BaseActiveEffect #migrateDuration: typeof duration[unit] === "number"), so the string is dropped, duration.value stays
      null and ActiveEffect#isTemporary (expiry set or a finite value) is false. Fix: before the button is clicked, the legacy attribute
      is rewritten to the v14 shape (data-duration.value + data-duration.units; NumberField casts the string). Done on every Invincible
      sheet (actor and item: both templates carry the same button), only while the button still has the legacy attribute and no
      data-duration.value, and only when the core schema has duration.value / units: the day the system fixes its template, nothing happens.

   2. Drag an effect between the groups of an actor sheet (Temporary / Passive / Inactive). The system already re-sorts an effect dropped
      on a row of its own actor (its _onSortActiveEffect); the group stayed the same. Now the drop lands the effect in the group it was
      dropped on (a row, the empty-group box or the group's header):
        -> Inactive   disabled = true (as the row's toggle)
        -> Passive    disabled = false; a duration is cleared (the effect lasts until removed)
        -> Temporary  disabled = false; an effect without a duration gets the one "New Effect" gives (1 round), started now
      Only for an effect of this actor (its own or one on its items, as the tab lists them), by a user who may update it (Foundry checks
      the update itself as well); a drop from elsewhere keeps the system's behaviour (a copy). The click toggle is untouched.
      The patch is per sheet instance (an own _onDropActiveEffect that calls the system's one first, for the sort). */
import { MOD } from "./util.mjs";

export const GROUPS = Object.freeze(["temporary", "passive", "inactive"]);
const LEGACY_UNITS = ["rounds", "turns", "seconds"];
export const TEMP_DURATION = Object.freeze({ value: 1, units: "rounds" });      // what the system's "New Effect" in Temporary means

/* ---------------------------------------------------------------- pure (sweep-checks/effects-tab.mjs) */

/** The v14 attributes for a create button's legacy duration attributes: {set: {attr: value}, remove: [attr]} or null (nothing to do). */
export function legacyDurationAttrs(attrs) {
  if (!attrs || attrs["data-duration.value"] != null) return null;
  for (const unit of LEGACY_UNITS) {
    const raw = attrs[`data-duration.${unit}`];
    if (raw == null) continue;
    const n = Number(raw);
    if (raw === "" || !Number.isFinite(n) || n < 0) return null;
    return { set: { "data-duration.value": String(Math.round(n)), "data-duration.units": unit }, remove: [`data-duration.${unit}`] };
  }
  return null;
}

/** The update that moves an effect in state {disabled, temporary} into `group`; null when it is there already (or the group is unknown). */
export function groupUpdate({ disabled = false, temporary = false } = {}, group, { expiry = null, start = null } = {}) {
  if (!GROUPS.includes(group)) return null;
  const up = {};
  if (group === "inactive") {
    if (!disabled) up.disabled = true;
  } else {
    if (disabled) up.disabled = false;
    if (group === "passive" && temporary) up.duration = { value: null, units: "seconds", expiry: null };
    if (group === "temporary" && !temporary) {
      up.duration = { ...TEMP_DURATION, expiry };
      if (start) up.start = start;
    }
  }
  return Object.keys(up).length ? up : null;
}

/** The group (temporary | passive | inactive) of the effects tab under `el`, or null. Header: li.effects-header[data-effect-type];
    its list is the next sibling ol.effect-list (rows and the empty-group box live in it). */
export function groupAt(el) {
  const header = el?.closest?.(".effects-header[data-effect-type]");
  if (header) return GROUPS.includes(header.dataset.effectType) ? header.dataset.effectType : null;
  const list = el?.closest?.("ol.effect-list");
  const head = list?.previousElementSibling;
  if (!head?.matches?.(".effects-header[data-effect-type]")) return null;
  return GROUPS.includes(head.dataset.effectType) ? head.dataset.effectType : null;
}

/* ---------------------------------------------------------------- Foundry */

const PATCHED = Symbol(`${MOD}.effectsTabDrop`);
let dragFrom = null;      // the sheet element an effect row of which is being dragged (for the drop highlight only)

function schemaHasValue() {
  try { const s = CONFIG.ActiveEffect.documentClass.schema; return !!(s.getField("duration.value") && s.getField("duration.units")); } catch { return false; }
}

function fixCreateButtons(element) {
  for (const a of element.querySelectorAll('[data-action="createDoc"][data-document-class="ActiveEffect"]')) {
    const attrs = Object.fromEntries([...a.attributes].map((x) => [x.name, x.value]));
    const fix = legacyDurationAttrs(attrs);
    if (!fix) continue;
    for (const name of fix.remove) a.removeAttribute(name);
    for (const [name, value] of Object.entries(fix.set)) a.setAttribute(name, value);
  }
}

/** the expiry Foundry gives a new effect with a numeric duration (the schema's initial), so a moved effect matches a created one */
function defaultExpiry() {
  try {
    const f = CONFIG.ActiveEffect.documentClass.schema.getField("duration.expiry");
    const v = typeof f.initial === "function" ? f.initial({ duration: { ...TEMP_DURATION } }) : f.initial;
    return v ?? null;
  } catch { return null; }
}

function patchDrop(app) {
  if (app[PATCHED] || typeof app._onDropActiveEffect !== "function") return;
  const original = app._onDropActiveEffect;
  app[PATCHED] = true;
  app._onDropActiveEffect = async function (event, dropped) {
    const result = await original.call(this, event, dropped);      // the system's own: sort on this actor, or a copy from elsewhere
    try {
      const group = groupAt(event?.target);
      const actor = this.actor ?? this.document;
      if (!group || !actor) return result;
      const Doc = CONFIG.ActiveEffect.documentClass;
      const fx = dropped instanceof Doc ? dropped : dropped?.uuid ? await foundry.utils.fromUuid(dropped.uuid) : null;
      if (!(fx instanceof Doc) || !fx.id) return result;
      if (fx.parent !== actor && fx.parent?.parent !== actor) return result;      // only this actor's own effects change group
      if (!this.isEditable || !fx.isOwner) return result;
      const start = fx.parent instanceof Actor && typeof Doc.getEffectStart === "function" ? Doc.getEffectStart() : null;
      const up = groupUpdate({ disabled: fx.disabled, temporary: fx.isTemporary }, group, { expiry: defaultExpiry(), start });
      if (up) await fx.update(up);
    } catch (err) { console.warn(`${MOD} | effects tab: moving the effect to its group failed`, err); }
    return result;
  };
}

/* the drop highlight: the group under the pointer while an effect row of the same sheet is dragged */
function bindHighlight(element) {
  if (element.dataset.ispFxDnd) return;
  element.dataset.ispFxDnd = "1";
  const clear = () => element.querySelectorAll(".isp-fx-target").forEach((el) => el.classList.remove("isp-fx-target"));
  // capture phase: Foundry's DragDrop stops the dragstart (and may stop the others) at the row
  element.addEventListener("dragstart", (ev) => { if (ev.target?.closest?.("section.tab.effects [data-effect-id]")) dragFrom = element; }, true);
  element.addEventListener("dragover", (ev) => {
    if (dragFrom !== element) return;
    const group = groupAt(ev.target);
    const header = group ? element.querySelector(`section.tab.effects .effects-header[data-effect-type="${group}"]`) : null;
    if (header?.classList.contains("isp-fx-target")) return;
    clear();
    header?.classList.add("isp-fx-target");
  }, true);
  element.addEventListener("dragleave", (ev) => { if (!element.contains(ev.relatedTarget)) clear(); }, true);
  element.addEventListener("drop", clear, true);
  element.addEventListener("dragend", () => { clear(); dragFrom = null; }, true);
}

export function installEffectsTab() {
  Hooks.on("renderApplicationV2", (app, element) => {
    try {
      if (!element?.classList?.contains("invincible") || !element.querySelector?.("section.tab.effects")) return;
      if (schemaHasValue()) fixCreateButtons(element);
      if (element.classList.contains("actor")) { patchDrop(app); bindHighlight(element); }
    } catch (err) { console.warn(`${MOD} | effects tab`, err); }
  });
}
