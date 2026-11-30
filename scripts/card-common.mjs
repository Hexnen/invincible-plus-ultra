/* scripts/card-common.mjs -- the few helpers that module.js and its chat-card parts (damage-undo.mjs, stunts-inline.mjs) share:
   the message flag reader with the legacy namespace, the reduced-motion test, the stunt tooltip words and their escaping, and the GM's
   openable portrait. Moved here unchanged from module.js (cleanup C7, IPU-25); no state of its own except the lazy stunt-words import. */
import { MOD as MODULE_ID } from "./util.mjs";

export const LEGACY_ID = "invincible-sheet-plus";   // the id this module had before it became Plus Ultra: only read from (chat message flags), never written

/* Message flags: reads check this module's own namespace first, then the legacy one (messages saved while the module was called
   Invincible - Sheet Plus are never rewritten). Writes always go to the new namespace (see ledger writes below). */
export const msgFlag = (message, key) => message?.flags?.[MODULE_ID]?.[key] ?? message?.flags?.[LEGACY_ID]?.[key];

export const reduced = (el) => !!el.ownerDocument.defaultView?.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* Stunt descriptions on hover: { name, text } | null, in the reader's language. `sys` = the system's stunt key (STUNTS.list), or the stored
   tag text when `fromTag` (any language: stunt-words.mjs matches both). The words are our own (scripts/i18n/stunt-words.mjs = the tactical
   stunt cards' tips), for all twelve stunts. They used to be read from the system's Quickstart journal, but that text describes only seven
   stunts, is English only, and for two of them (its Extra Damage, Knockback) gives older rules than the system and the core book apply. */
const STUNT_ESC = { 38: "&amp;", 60: "&lt;", 62: "&gt;", 34: "&quot;" };   // by char code: a lone quote character here confuses the glossary scanner
const STUNT_ESC_RE = new RegExp(`[${["&", "<", ">", String.fromCharCode(34)].join("")}]`, "g");
export const stuntEsc = (s) => s.replace(STUNT_ESC_RE, (c) => STUNT_ESC[c.charCodeAt(0)]);

let STUNT_WORDS = null;
export async function stuntTip(sysOrText, { fromTag = false } = {}) {
  STUNT_WORDS ??= import("./i18n/stunt-words.mjs").catch((e) => { console.warn("invincible-plus-ultra | stunt words unavailable", e); return null; });
  const W = await STUNT_WORDS;
  const sys = fromTag ? W?.stuntKeyOf(sysOrText) : sysOrText;
  return (sys && W?.stuntWords(sys, game.i18n.lang)) || null;
}

const PORTRAIT_TXT = { en: "Double-click to open the character sheet", pl: "Dwuklik otwiera kartę postaci" };

export function openablePortrait(el, actorRef, name) {
  if (!el || !game.user?.isGM) return el;
  if (actorRef !== null && actorRef !== undefined && !actorRef) return el;   // an attacker without an id: nothing to open
  const hint = PORTRAIT_TXT[game.i18n.lang === "pl" ? "pl" : "en"];
  el.dataset.ispOpen = "1";
  if (actorRef) el.dataset.ispActor = actorRef;
  el.dataset.tooltip = hint;
  el.dataset.tooltipDirection = "UP";
  el.setAttribute("aria-label", name ? `${name}. ${hint}` : hint);
  return el;
}
