/* Invincible - Plus Ultra
 * Visual layer for the Invincible actor sheet. It depends on the system's DOM (system 2.1.x): selectors below
 * are deliberately narrow and every lookup is guarded, so a changed system degrades to "no effect", not to errors.
 */

import "./i18n/early-lang.mjs";   // FIRST: the client's language before the init hooks name the settings (see the file)
import { isLabel } from "./i18n/sys-labels.mjs";
import "./letters-api.mjs";   // LETR: the comic sound-effect lettering engine (scripts/letters/, shared with moinen-maps): api.letters()
import { MOD as MODULE_ID } from "./util.mjs";
import { setting, docWrite, syncLib } from "./sync-local.mjs";      // cleanup C6: the module's one settings read and deletion; stage 3: the moinen-sync library
import { loadAreas } from "./loader.mjs";      // cleanup C6 (IPU-18): the areas loaded after this script's own code
import { reduced, stuntEsc, stuntTip, openablePortrait } from "./card-common.mjs";      // cleanup C7 (IPU-25): the helpers the chat-card parts share
import { installDamageCard, installDamageUndo } from "./damage-undo.mjs";      // cleanup C7 (IPU-25): the "Damage taken" card and the undo ledger
import { installInlineStunts } from "./stunts-inline.mjs";      // cleanup C7 (IPU-25): the stunt picker on the card

const T0 = performance.now(); // shared clock: looping animations keep their phase when the system re-renders the whole sheet
const LAST = new Map();       // `${uuid}:${kind}` -> last fill (0-100), so bars animate between values

const isSheet = (el) => !!el?.classList?.contains("invincible") && el.classList.contains("actor");
const isCharacter = (el) => !el.classList.contains("challenge") && !el.classList.contains("vehicle");
/* ---------- settings: blood, cracks, the wound flash and the bloody logo are experimental and off by default ---------- */
const EXPERIMENTAL = "experimental";

function registerSettings() {
  if (game.settings.settings.has(`${MODULE_ID}.${EXPERIMENTAL}`)) return;
  game.settings.register(MODULE_ID, EXPERIMENTAL, {
    name: "Eksperymentalne: krew i pęknięcia",
    hint: "Zakrwawienie kart przy niskim Zdrowiu, pęknięcia przy niskiej Determinacji, błysk rany i krwawe logo. Domyślnie wyłączone.",
    scope: "world",      // GMGOVERN: the table's (the GM chooses; shown in the table settings window)
    config: false,
    type: Boolean,
    default: false,
    onChange: () => foundry.applications.instances.forEach((app) => { if (isSheet(app.element)) app.render(); })
  });
}
try { if (game?.settings) registerSettings(); else Hooks.once("init", registerSettings); } catch { Hooks.once("init", registerSettings); }
Hooks.once("init", registerSettings);

/* hidden bookkeeping for the one-time copy of the settings from the old id (see scripts/migrate-id.mjs) */
function registerLegacyFlags() {
  for (const [key, scope] of [["migratedFromSheetPlus", "client"], ["migratedFromSheetPlusWorld", "world"]]) {
    if (game.settings.settings.has(`${MODULE_ID}.${key}`)) continue;
    game.settings.register(MODULE_ID, key, { scope, config: false, type: Boolean, default: false });
  }
}
Hooks.once("init", registerLegacyFlags);
/* stage 3 of the sync migration (Data/dev-shared/sync-primitives.md §12): the page election starts at init, so its settle window is over by "ready" */
Hooks.once("init", () => { try { syncLib(); } catch (e) { console.warn(`${MODULE_ID} | moinen-sync not started`, e); } });

const experimental = () => {
  return !!setting(EXPERIMENTAL, false);      // cleanup C6 (IPU-10)
};

/* ---------- bars, blood stages, cracks, wound flash ---------- */
const FILL = /(?:#ffe72a|rgb\(\s*255,\s*231,\s*42\s*\))\s+([\d.]+)%/i; // the system paints the fill as an inline gradient
const WOUND_SPOTS = [
  { pos: "right 30px top 70px", origin: "80% 22%" },
  { pos: "left 40px top 120px", origin: "14% 28%" },
  { pos: "right 90px bottom 110px", origin: "76% 72%" },
  { pos: "left 120px bottom 70px", origin: "26% 80%" }
];

function barKind(bar, index) {
  const name = bar.closest(".bar")?.querySelector("input[name]")?.name ?? "";
  if (name.endsWith("derived.health.value")) return "health";
  if (name.endsWith("derived.resolve.value")) return "resolve";
  return index === 0 ? "health" : index === 1 ? "resolve" : null;
}

function updateBars(app, element) {
  const id = app.document?.uuid ?? app.id;
  const pct = {};
  let hurt = false;
  element.querySelectorAll(".bar .inner-bar").forEach((bar, i) => {
    const kind = barKind(bar, i);
    if (!kind) return;
    const m = FILL.exec(bar.getAttribute("style") ?? "");
    if (m) bar.dataset.ispPct = m[1];
    const key = `${id}:${kind}`;
    const known = LAST.has(key);
    // If the system changes its markup the fill can no longer be read: keep the last known value, never assume 0.
    const now = Math.max(0, Math.min(100, parseFloat(bar.dataset.ispPct ?? LAST.get(key) ?? "100")));
    const prev = LAST.get(key) ?? 0;
    LAST.set(key, now);
    pct[kind] = now;
    bar.style.setProperty("--isp-from", prev / 100);
    bar.style.setProperty("--isp-to", now / 100);
    bar.classList.toggle("isp-low", now <= 34);
    bar.classList.toggle("isp-empty", now === 0);
    bar.classList.toggle("isp-gain", known && now > prev);
    bar.classList.toggle("isp-loss", known && now < prev);
    if (kind === "health" && known && now < prev) hurt = true;
    if (kind === "resolve") bar.closest(".bar")?.classList.toggle("isp-cracked-bar", now <= 50 && experimental());
  });

  const stages = isCharacter(element) && experimental();
  const h = stages ? pct.health : undefined;
  const r = stages ? pct.resolve : undefined;
  element.classList.toggle("isp-wounded", h !== undefined && h <= 50);
  element.classList.toggle("isp-bloody", h !== undefined && h <= 34);
  element.classList.toggle("isp-bloody-heavy", h !== undefined && h === 0);
  element.classList.toggle("isp-cracked", r !== undefined && r <= 50);
  element.classList.toggle("isp-cracked-heavy", r !== undefined && r <= 34);
  element.classList.toggle("isp-shattered", r !== undefined && r === 0);
  element.classList.toggle("isp-staged", (h !== undefined && h <= 50) || (r !== undefined && r <= 50));
  element.querySelector(".isp-logo")?.classList.toggle("isp-blood", experimental() && !!element.querySelector(".bar .inner-bar.isp-low"));

  // taking damage: a fresh splat slaps onto the window, fades, and the window shudders
  if (hurt && stages && !reduced(element)) {
    const spot = WOUND_SPOTS[Math.floor(Math.random() * WOUND_SPOTS.length)];
    element.style.setProperty("--isp-wound-pos", spot.pos);
    element.style.setProperty("--isp-wound-origin", spot.origin);
    for (const cls of ["isp-wound", "isp-hit"]) {
      element.classList.remove(cls);
      void element.offsetWidth; // restart
      element.classList.add(cls);
    }
    clearTimeout(element._ispWound);
    element._ispWound = setTimeout(() => element.classList.remove("isp-wound", "isp-hit"), 2500);
  }
}

/* ---------- portrait parallax: the picture lags a little behind the window while you drag the sheet ---------- */
const PX_MAX = 14;        // px, must stay below the scale margin in the CSS
const PX_LAG = 0.5;       // how much of the window's movement the picture "resists"
const PX_DECAY = 7;       // return-to-centre speed (1/s)
const PX = new WeakMap(); // sheet element -> { x, y, last, raf, t }

function pxStep(el, state, now) {
  const dt = Math.min(0.05, (now - state.t) / 1000);
  state.t = now;
  const k = Math.exp(-PX_DECAY * dt);
  state.x *= k;
  state.y *= k;
  if (Math.abs(state.x) < 0.05 && Math.abs(state.y) < 0.05) {
    state.x = state.y = 0;
    state.raf = 0;
  } else {
    state.raf = el.ownerDocument.defaultView.requestAnimationFrame((t) => pxStep(el, state, t));
  }
  el.style.setProperty("--isp-px-x", `${state.x.toFixed(2)}px`);
  el.style.setProperty("--isp-px-y", `${state.y.toFixed(2)}px`);
}

function pxWatch(app, el) {
  if (PX.has(el)) return;
  const here = () => ({ left: Number(app.position?.left), top: Number(app.position?.top) });
  const state = { x: 0, y: 0, last: here(), raf: 0, t: performance.now() };
  PX.set(el, state);
  new MutationObserver(() => {
    const now = here();
    if (!Number.isFinite(now.left) || !Number.isFinite(now.top)) return;
    const dx = now.left - state.last.left;
    const dy = now.top - state.last.top;
    state.last = now;
    if ((!dx && !dy) || reduced(el) || !Number.isFinite(dx + dy)) return;
    state.x = Math.max(-PX_MAX, Math.min(PX_MAX, state.x - dx * PX_LAG));
    state.y = Math.max(-PX_MAX, Math.min(PX_MAX, state.y - dy * PX_LAG));
    if (!state.raf) {
      state.t = performance.now();
      state.raf = el.ownerDocument.defaultView.requestAnimationFrame((t) => pxStep(el, state, t));
    }
  }).observe(el, { attributes: true, attributeFilter: ["style"] });
}

/* ---------- cards landing on the sheet: drag & drop, rolls, macros, anything that creates an Item / Effect ---------- */
const TAB_OF = {
  power: "powers", powerSource: "powers", boost: "powers", limit: "powers",
  talent: "talents", drawback: "talents", gear: "gear", criticalInjury: "injuries"
};
const LANDED = new Map();      // doc id -> { tab, type }, until a sheet has shown it (expires after 4 s)
const WAITING = new WeakMap(); // sheet element -> Map(tab -> Map(id -> type)): created while another tab was open
const PLAYED = new WeakMap();  // sheet element -> Set(id): landing already played here
const MAX_LANDINGS = 8;        // bulk creates (imports, duplicates) must not turn the sheet into confetti

const actorSheets = (actor) => [...foundry.applications.instances.values()].filter((a) => a.document === actor && isSheet(a.element));
const tabIsActive = (el, tab) => !!el.querySelector(`nav.sheet-tabs a[data-tab="${tab}"].active`);
const cardFor = (el, id) => el.querySelector(`[data-item-id="${id}"], [data-effect-id="${id}"]`);

function playLanding(card, type) {
  card.classList.add("isp-landed", `isp-landed-${type}`);
  setTimeout(() => card.classList.remove("isp-landed", `isp-landed-${type}`), 1600);
}

function pingTab(el, tab) {
  const link = el.querySelector(`nav.sheet-tabs a[data-tab="${tab}"]`);
  if (!link) return;
  link.classList.remove("isp-ping");
  void link.offsetWidth;
  link.classList.add("isp-ping", "isp-new");
  setTimeout(() => link.classList.remove("isp-ping"), 900);
}

function landCards(el) {
  const played = PLAYED.get(el) ?? new Set();
  PLAYED.set(el, played);
  let budget = MAX_LANDINGS;
  for (const [id, info] of LANDED) {
    if (played.has(id)) continue;
    const card = cardFor(el, id);
    if (!card) continue;
    played.add(id);
    if (tabIsActive(el, info.tab)) {
      if (budget-- > 0) playLanding(card, info.type);
    } else {
      const byTab = WAITING.get(el) ?? new Map();
      WAITING.set(el, byTab);
      const ids = byTab.get(info.tab) ?? new Map();
      ids.set(id, info.type);
      byTab.set(info.tab, ids);
      pingTab(el, info.tab);
    }
  }
  // a re-render replaces the tab bar, so the markers have to be put back
  WAITING.get(el)?.forEach((_ids, tab) => el.querySelector(`nav.sheet-tabs a[data-tab="${tab}"]`)?.classList.add("isp-new"));
}

function queue(doc, tab, type) {
  const actor = doc.parent;
  if (!actor || actor.documentName !== "Actor" || !tab) return;
  LANDED.set(doc.id, { tab, type });
  setTimeout(() => LANDED.delete(doc.id), 4000);
  setTimeout(() => actorSheets(actor).forEach((s) => landCards(s.element)), 300); // the sheet may already have rendered
}

Hooks.on("createItem", (item) => queue(item, TAB_OF[item.type], item.type));
Hooks.on("createActiveEffect", (effect) => queue(effect, "effects", "effect"));

/* ---------- drop zone: one set of document listeners for all sheets ---------- */
const DEPTH = new WeakMap();
const clearDrops = () => document.querySelectorAll(".invincible.sheet.actor.isp-dropping").forEach((el) => {
  DEPTH.set(el, 0);
  el.classList.remove("isp-dropping");
});
document.addEventListener("dragend", clearDrops);
document.addEventListener("drop", clearDrops, true);

/* ---------- one render hook for everything that touches the sheet's DOM ---------- */
const SEEN = new WeakSet();

Hooks.on("renderApplicationV2", (app, element) => {
  if (!isSheet(element)) return;
  const first = !SEEN.has(element);
  SEEN.add(element);
  element.style.setProperty("--isp-t", ((performance.now() - T0) / 1000).toFixed(2));

  // logo: wrap once per render (the header part is replaced by the system) so the shine can be masked to the letters
  const logo = element.querySelector("header.sheet-header > img.sheet-logo");
  if (logo && !logo.parentElement.classList.contains("isp-logo")) {
    const wrap = document.createElement("span");
    wrap.className = "isp-logo";
    wrap.style.setProperty("--isp-logo", `url("${logo.src}")`);
    const shine = document.createElement("i");
    shine.className = "isp-shine";
    shine.append(document.createElement("i"));
    logo.replaceWith(wrap);
    wrap.append(logo, shine);
  }

  updateBars(app, element); // after the logo wrapper exists: it toggles the blood class on it

  // portrait frame (parallax), focusable controls
  const img = element.querySelector("section.portrait > img.profile-img");
  if (img && !img.parentElement.classList.contains("isp-px-frame")) {
    const frame = document.createElement("div");
    frame.className = "isp-px-frame";
    img.replaceWith(frame);
    frame.append(img);
  }
  pxWatch(app, element);
  element.querySelectorAll("label.rollable, .isp-px-frame, nav.sheet-tabs a[data-action], a.effect-control, img.profile-img[data-action]").forEach((el) => {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
  });
  for (const pic of element.querySelectorAll(".isp-px-frame > img, img.profile-img[data-action]")) {
    if (!pic.alt) pic.alt = app.document?.name ?? "";
  }

  // opening the window / switching tabs fades the tab in; a plain re-render must not
  if (first) {
    element.classList.add("isp-open");
    setTimeout(() => element.classList.remove("isp-open"), 400);
    intro(element.querySelector("section.tab.active"));
  }
  landCards(element);

  if (element.dataset.ispBound) return;
  element.dataset.ispBound = "1";

  element.addEventListener("click", (ev) => {
    const link = ev.target.closest?.("nav.sheet-tabs a[data-tab]");
    if (!link) return;
    const tab = link.dataset.tab;
    link.classList.remove("isp-new");
    setTimeout(() => intro(element.querySelector(`section.tab[data-tab="${tab}"]`)), 0);
    const waiting = WAITING.get(element)?.get(tab);
    if (!waiting) return;
    WAITING.get(element).delete(tab);
    setTimeout(() => waiting.forEach((type, id) => { const card = cardFor(element, id); if (card) playLanding(card, type); }), 120);
  });

  element.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const t = ev.target;
    if (!t.matches?.("label.rollable, .isp-px-frame, nav.sheet-tabs a[data-action], a.effect-control, img.profile-img[data-action]")) return; // only when the control itself has focus, never while typing
    ev.preventDefault(); ev.stopPropagation(); // the key is ours: Foundry's own binding (Space = pause) must not fire as well
    (t.matches(".isp-px-frame") ? t.querySelector("img") : t)?.click();
  });

  const isDoc = (ev) => ev.dataTransfer?.types?.includes("text/plain");
  element.addEventListener("dragenter", (ev) => {
    if (!isDoc(ev)) return;
    DEPTH.set(element, (DEPTH.get(element) ?? 0) + 1);
    element.classList.add("isp-dropping");
  });
  element.addEventListener("dragleave", () => {
    const d = Math.max(0, (DEPTH.get(element) ?? 0) - 1);
    DEPTH.set(element, d);
    if (!d) element.classList.remove("isp-dropping");
  });
  element.addEventListener("drop", () => {
    element.classList.add("isp-thump");
    setTimeout(() => element.classList.remove("isp-thump"), 400);
  });
});

function intro(section) {
  if (!section) return;
  section.classList.add("isp-intro");
  setTimeout(() => section.classList.remove("isp-intro"), 300);
}

/* ---------- item sheets: keyboard access for the tab strip and the action links ---------- */
Hooks.on("renderApplicationV2", (app, element) => {
  if (!element.classList?.contains("invincible") || !element.classList.contains("item")) return;
  element.querySelectorAll("nav.sheet-tabs a[data-action], a[data-action], img.profile-img[data-action]").forEach((el) => {
    if (el.hasAttribute("href")) return;
    el.tabIndex = 0;
    el.setAttribute("role", "button");
  });
  const portrait = element.querySelector("img.profile-img[data-action]");
  if (portrait && !portrait.alt) portrait.alt = app.document?.name ?? "";
  if (element.dataset.ispKbd) return;
  element.dataset.ispKbd = "1";
  element.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const t = ev.target;
    if (!t.matches?.('[role="button"][data-action]')) return;
    ev.preventDefault(); ev.stopPropagation(); // the key is ours: Foundry's own binding must not fire as well
    t.click();
  });
});

/* ---------- chat cards: keyboard access for expanding a roll and for deleting / dismissing a message ---------- */
const CHAT_CONTROLS = '.chat-message .dice-roll[data-action="expandRoll"], .chat-message a.message-delete, .chat-message a.message-dismiss';

/* The bubble of a Year Zero roll says "Successes : 3" (a library string). Say it like a person would. The module has no lang files because
   Foundry reads a module's language list only when the server starts, so the two languages live here. */
function successWord(n) {
  if (game.i18n.lang === "pl") {
    if (n === 1) return "sukces";
    const few = n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14);
    return few ? "sukcesy" : "sukcesów";
  }
  return n === 1 ? "success" : "successes";
}
const noSuccess = () => (game.i18n.lang === "pl" ? "Brak sukcesów" : "No successes");

function stuntTooltips(root) {
  const items = [...root.querySelectorAll("ul.stunts li")].filter((li) => !li.dataset.tooltipHtml);
  if (!items.length) return;
  Promise.all(items.map((li) => stuntTip(li.textContent, { fromTag: true }))).then((entries) => {
    for (const [i, li] of items.entries()) {
      const entry = entries[i];
      if (!entry) continue;
      li.dataset.tooltipHtml = `<strong>${stuntEsc(entry.name)}</strong><p>${stuntEsc(entry.text)}</p>`;
      li.dataset.tooltipDirection = "LEFT";
      makeTagFocusable(li);
    }
  });
}

/* Stunt / effect tags are info, but their rules live in a tooltip: give them a tab stop and the module's tooltip class, and show the
   tooltip on keyboard focus too (Esc hides it). Pointer behaviour is Foundry's own. */
const TAG_SELECTOR = ".chat-message :is(ul.stunts, ul.effects) > li[data-tooltip-html]";
function makeTagFocusable(li) {
  if (li.querySelector(":scope > p")) return;   // power-card effects print their text, nothing to hover for
  li.tabIndex = 0;
  li.dataset.tooltipClass = "isp-tip";
}
document.addEventListener("focusin", (ev) => {
  const li = ev.target?.closest?.(TAG_SELECTOR);
  if (!li || !game.tooltip?.activate) return;
  game.tooltip.activate(li, { html: li.dataset.tooltipHtml, direction: li.dataset.tooltipDirection || undefined, cssClass: "isp-tip" });
});
document.addEventListener("focusout", (ev) => { if (ev.target?.closest?.(TAG_SELECTOR)) game.tooltip?.deactivate?.(); });
document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && ev.target?.closest?.(TAG_SELECTOR)) game.tooltip?.deactivate?.(); });

/* Effect tags: "[Boost] Fists of Fury" -> typed label + name, so CSS can colour the type (boost = blue, drawback = red, anything else
   neutral). The type word is kept as the label text; only the English / Polish stems below get a colour. */
const EFFECT_TYPES = [[/^(boost|wzmocn)/i, "boost"], [/^(drawback|limit|wad|ogranicz)/i, "drawback"]];
function effectTags(root) {
  root.querySelectorAll("ul.effects > li").forEach((li) => {
    const strong = li.querySelector(":scope > strong, :scope > p:first-child > strong");
    if (strong && !strong.children.length) {
      const m = /^\s*\[([^\]]{1,24})\]\s*(\S[\s\S]*)$/.exec(strong.textContent);
      if (m) {
        const type = m[1].trim();
        li.dataset.ispType = EFFECT_TYPES.find(([re]) => re.test(type))?.[1] ?? "other";
        const label = document.createElement("span"), name = document.createElement("span");
        label.className = "isp-etype"; label.textContent = type;
        name.className = "isp-ename"; name.textContent = m[2].trim();
        strong.replaceChildren(label, name);
      }
    }
    if (li.dataset.tooltipHtml) makeTagFocusable(li);
  });
}

/* Short stat labels ("Attack Damage:" -> "Damage") so the stat chips can sit in one row. Matched against the library's own localized
   labels; a label that is not recognised keeps its full text. */
const STAT_SHORT = {
  en: { damage: "Damage", range: "Range", crit: "Crit", stress: "Stress", stunts: "Stunts", armor: "Armor", despair: "Despair", blight: "Blight" },
  pl: { damage: "Obrażenia", range: "Zasięg", crit: "Próg rany", stress: "Stres", stunts: "Wyczyny", armor: "Pancerz", despair: "Rozpacz", blight: "Plaga" }
};
const STAT_KEYS = { damage: "YZUR.CHAT.ROLL.ATTACK.DAMAGE", range: "YZUR.CHAT.ROLL.ATTACK.RANGE", stunts: "YZUR.CHAT.ROLL.ATTACK.STUNTS", armor: "YZUR.CHAT.ROLL.ATTACK.ARMOR" };
const normLabel = (t) => t.replace(/[:\s]+$/, "").trim().toLowerCase();

/* What each stat on an attack card means, on hover. The wording follows the Quickstart rules (base damage, range 0 = same zone,
   push 1s = stress); the crit line only says what the card itself shows: the attack's damage reached the weapon's threshold. */
const STAT_TIPS = {
  en: {
    damage: ["Damage", "The base damage this attack inflicts if it hits. Armor can reduce it, and Extra Damage stunts add to it."],
    range: ["Range", "Minimum and maximum range in zones. 0 is the same zone. Attacks closer than the minimum get -3 dice; the weapon cannot be used beyond its maximum."],
    stress: ["Stress", "Stress this roll costs: 1 for each 1 rolled after a push. It lowers Resolve."],
    crit: ["Crit threshold", "This attack's damage reached the critical threshold of the weapon or power."]
  },
  pl: {
    damage: ["Obrażenia", "Podstawowe obrażenia tego ataku, jeśli trafi. Pancerz może je zmniejszyć, a wyczyny dające dodatkowe obrażenia je zwiększają."],
    range: ["Zasięg", "Minimalny i maksymalny zasięg w strefach. 0 to ta sama strefa. Atak z bliższej odległości niż minimum dostaje -3 kości; poza maksimum broni nie da się użyć."],
    stress: ["Stres", "Stres, jaki kosztuje ten rzut: 1 za każdą jedynkę po forsowaniu. Zmniejsza Determinację."],
    crit: ["Próg rany krytycznej", "Obrażenia tego ataku osiągnęły próg rany krytycznej broni lub mocy."]
  }
};

function statKey(label) {
  const chip = label.parentElement;
  if (chip.classList.contains("roll-critical")) return "crit";
  if (chip.classList.contains("roll-trauma")) return "stress";
  if (chip.classList.contains("roll-despair")) return "despair";
  if (chip.classList.contains("roll-blight")) return "blight";
  const text = normLabel(label.textContent);
  return Object.keys(STAT_KEYS).find((k) => normLabel(game.i18n.localize(STAT_KEYS[k])) === text) ?? null;
}

/* Dice pool breakdown ("3 Fighting / 2 Wreck Zone"): the sign gets its own column (li[data-op="-"] for a negative source, which prints its
   absolute value; CSS draws "+" / minus). No total row: the dice count above already says it. No words. */
function poolBreakdown(ul) {
  if (ul.dataset.ispPool) return;
  const rows = [...ul.children].filter((li) => li.matches("li"));
  const cells = rows.map((li) => li.querySelector(":scope > strong.breakdown-value"));
  if (!rows.length || cells.some((c) => !c)) return;
  const nums = cells.map((c) => parseInt(c.textContent.replace(/−/g, "-"), 10));
  if (nums.some((n) => !Number.isFinite(n))) return;
  ul.dataset.ispPool = "1";
  nums.forEach((n, i) => { if (n < 0) { rows[i].dataset.op = "-"; cells[i].textContent = String(-n); } });
}

/* A one-line summary of the dice for the collapsed toggle: a small square per die (six = yellow star, one = red cross, others blue).
   For a pushed roll it shows the final state: the pushed row, with the kept dice taken from the first row. */
function miniDice(dr) {
  const formula = dr.querySelector(".dice-formula");
  if (!formula || formula.querySelector(".isp-mini")) return;
  const rows = [...dr.querySelectorAll(".dice-tooltip div.dice-rolls")];
  const flat = rows.length ? null : dr.querySelector(".dice-tooltip ol.dice-rolls");
  const live = (t) => t && !t.classList.contains("discarded") && !t.classList.contains("rerolled") && (t.querySelector("img") || t.textContent.trim());
  let tiles;
  if (rows.length >= 2) {
    const [first, last] = [rows[0], rows[rows.length - 1]];
    const a = [...first.querySelectorAll(".roll")], b = [...last.querySelectorAll(".roll")];
    tiles = b.map((t, i) => (t.textContent.trim() || t.querySelector("img") ? t : a[i])).filter(Boolean);
  } else {
    tiles = [...(rows[0] ?? flat)?.querySelectorAll(".roll") ?? []];
  }
  tiles = tiles.filter((t) => rows.length >= 2 || live(t));
  if (!tiles.length) return;
  const mini = document.createElement("span");
  mini.className = "isp-mini";
  mini.setAttribute("aria-hidden", "true");
  for (const t of tiles) {
    const d = document.createElement("i");
    d.className = "isp-die " + (t.matches(".success, .max") ? "six" : t.matches(".failure, .min") ? "one" : "n");
    mini.append(d);
  }
  formula.prepend(mini);
}

Hooks.on("renderChatMessageHTML", (message, html) => {
  // Only a GM can apply damage (the system refuses anyone else with "You are not a GM!"), so players do not get the button at all
  if (!game.user.isGM) html.querySelectorAll(".dice-buttons.apply-damage").forEach((el) => el.remove());
  const short = STAT_SHORT[game.i18n.lang] ?? STAT_SHORT.en;
  html.querySelectorAll(":is(.roll-damage, .roll-critical, .roll-despair, .roll-blight, .roll-trauma) > .label").forEach((label) => {
    const key = statKey(label);
    if (key && short[key]) label.dataset.short = short[key];
    if (key) label.parentElement.dataset.stat = key;   /* CSS picks the row glyph from it (damage / range / armor / stunts share .roll-damage) */
    const res = label.parentElement.querySelector(":scope > .result")?.textContent.trim() ?? "";
    if (res.length > 6 || /[^\d\s.,+\-]/.test(res)) label.parentElement.dataset.long = "1";   /* text results ("1 - Movement", "Self"): CSS sets them as words, not as a big numeral */
    const tip = (STAT_TIPS[game.i18n.lang] ?? STAT_TIPS.en)[key];
    if (tip) {
      const chip = label.parentElement;
      chip.dataset.tooltipHtml = `<strong>${tip[0]}</strong><p>${tip[1]}</p>`;
      chip.dataset.tooltipClass = "isp-tip";
      chip.dataset.tooltipDirection = "UP";
    }
  });
  html.querySelectorAll(".dice-roll:has(.dice-total:is(.success, .failure))").forEach(miniDice);
  html.querySelectorAll(".dice-tooltip .wrapper > ul").forEach(poolBreakdown);
  // the stunts count and the stunts to choose from are one thing: put them in one frame
  html.querySelectorAll(".roll-damage + ul.stunts").forEach((ul) => {
    const chip = ul.previousElementSibling;
    if (chip.parentElement.classList.contains("isp-stunts")) return;
    const group = document.createElement("div");
    group.className = "isp-stunts";
    chip.before(group);
    group.append(chip, ul);
  });
  html.querySelectorAll(".dice-roll .dice-total:is(.success, .failure)").forEach((el) => {
    const n = parseInt(el.textContent.match(/\d+/)?.[0] ?? "", 10);
    if (!Number.isFinite(n)) return;
    if (n === 0) { el.textContent = noSuccess(); return; }
    el.textContent = "";
    const num = document.createElement("b"), word = document.createElement("span");
    num.className = "isp-n"; num.textContent = String(n);
    word.className = "isp-w"; word.textContent = successWord(n);
    el.append(num, word);
  });
  stuntTooltips(html);
  effectTags(html);
  html.querySelectorAll(CHAT_CONTROLS.replaceAll(".chat-message ", "")).forEach((el) => {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    if (el.matches(".dice-roll")) el.setAttribute("aria-expanded", el.classList.contains("expanded") ? "true" : "false");
  });
});

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Enter" && ev.key !== " ") return;
  const t = ev.target;
  if (!t?.matches?.(CHAT_CONTROLS)) return; // only when the control itself has focus
  ev.preventDefault(); ev.stopPropagation(); // stopped in the document's bubble phase: it never reaches Foundry's window listener (Space = pause)
  t.click();
});

document.addEventListener("click", (ev) => {
  const roll = ev.target?.closest?.('.chat-message .dice-roll[data-action="expandRoll"]');
  if (!roll) return;
  // Foundry toggles .expanded in its own handler; read it after that has run
  setTimeout(() => roll.setAttribute("aria-expanded", roll.classList.contains("expanded") ? "true" : "false"), 0);
});

/* ---------- "Damage taken" card: scripts/damage-undo.mjs (cleanup C7, IPU-25); its hooks register here, in their old order ---------- */
installDamageCard();


/* ---------- GM: double-click a portrait on a chat card to open that character's sheet ----------
   Targets: the speaker portrait in every card header (message.speakerActor: the token's actor for an unlinked token) and, on the Damage
   taken card, the attacker's portrait (actor uuid / id kept in flags.dmg.attacker.id; no id = not openable, nothing is marked).
   One delegated dblclick listener per document (the main one, plus a popout window's document as soon as it renders an application).
   Marked elements carry data-isp-open (CSS: no text selection); the optional data-isp-actor holds the actor reference. */
const PORTRAIT_DOCS = new WeakSet();      // openablePortrait (marks a portrait) is in card-common.mjs: the Damage taken card uses it too (cleanup C7, IPU-25)

function portraitActor(el) {
  const ref = el.closest("[data-isp-actor]")?.dataset.ispActor;
  if (ref) {
    try {
      const doc = ref.includes(".") ? fromUuidSync(ref) : game.actors.get(ref);
      const actor = doc?.documentName === "Token" ? doc.actor : doc;
      return actor?.documentName === "Actor" ? actor : null;
    } catch { return null; }
  }
  const id = el.closest("li.chat-message")?.dataset?.messageId;
  return (id ? game.messages.get(id)?.speakerActor : null) ?? null;
}

function bindPortraits(doc) {
  if (!doc || PORTRAIT_DOCS.has(doc)) return;
  PORTRAIT_DOCS.add(doc);
  doc.addEventListener("dblclick", (ev) => {
    try {
      if (!game.user.isGM) return;
      const el = ev.target?.closest?.(".chat-message [data-isp-open]");
      if (!el) return;
      const sheet = portraitActor(el)?.sheet;
      if (!sheet) return;
      ev.preventDefault();
      ev.stopPropagation();   // only our double-click: single clicks on the portrait keep Foundry's own behaviour
      Promise.resolve(sheet.render({ force: true })).then(() => sheet.bringToFront?.()).catch((err) => console.warn(`${MODULE_ID} | open sheet`, err));
    } catch (err) { console.warn(`${MODULE_ID} | portrait double-click`, err); }
  });
}
bindPortraits(document);
Hooks.on("renderApplicationV2", (_app, element) => { try { bindPortraits(element?.ownerDocument); } catch { /* a popout without a document */ } });
Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    if (!game.user.isGM) return;
    bindPortraits(html.ownerDocument);
    const actor = message.speakerActor;
    if (!actor) return;
    for (const img of html.querySelectorAll(".message-header img.avatar")) openablePortrait(img, null, actor.name);
  } catch (err) { console.warn(`${MODULE_ID} | portrait hint`, err); }
});

/* ---------- UNDO FOR "APPLY DAMAGE": scripts/damage-undo.mjs (cleanup C7, IPU-25); its hooks register here, in their old order ---------- */
installDamageUndo();


/* ---------- STUNTS ON THE CARD and the DOUBLE badge: scripts/stunts-inline.mjs (cleanup C7, IPU-25); registered here, in their old order ---------- */
installInlineStunts();


/* =====================================================================================================================
   THE AREAS (scripts/loader.mjs; cleanup C6, IPU-18: one table, one loop): the splash, the challenges HUD, the combat banners, the token
   reactions, the tactical combat and every other self-contained area, each loaded with a dynamic import from this already registered script
   (a file added to module.json's esmodules would need a server restart), inside its own catch: if one fails to load, the sheets, the chat
   cards above and every other area are not affected. The phases that Foundry's start-up already passed are recorded from this line on,
   because an import may finish after them; an area's start() runs a passed phase at once and waits for the others (sync-local.mjs atPhase).
   The splash's start() does nothing when the standalone module is active. */
const SPLASH_PHASES = { init: false, setup: false, ready: false };
for (const phase of Object.keys(SPLASH_PHASES)) Hooks.once(phase, () => { SPLASH_PHASES[phase] = true; });
/* One-time copy of the settings stored under the old module id (scripts/migrate-id.mjs); the splash awaits the same promise before its own copy. */
Hooks.once("ready", () => { import("./migrate-id.mjs").then((m) => m.migrateFromSheetPlus()).catch((err) => console.warn(`${MODULE_ID} | settings migration`, err)); });
loadAreas(SPLASH_PHASES);
