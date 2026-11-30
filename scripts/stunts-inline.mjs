/* scripts/stunts-inline.mjs -- stunts on the card (the client setting "inlineStunts") and the DOUBLE badge on the Damage tile, moved
   unchanged from module.js (cleanup C7, IPU-25). The declarations load with the file; the setting, hooks and listeners register only when
   module.js calls installInlineStunts() at the place this code used to stand (same order among the module's hooks as before). */
import { isLabel } from "./i18n/sys-labels.mjs";
import { MOD as MODULE_ID } from "./util.mjs";
import { setting } from "./sync-local.mjs";
import { stuntEsc, stuntTip } from "./card-common.mjs";

/* =====================================================================================================================
   STUNTS ON THE CARD (self-contained section; client setting "inlineStunts", default on)
   How the system does it: after a non-pushable attack roll with successes beyond the first (roll.stunts = successCount - 1), the
   system opens InvincibleStuntsDialog (system/applications/dialog/stunts.mjs). The dialog builds its options from the system's own
   STUNTS config, lets the player spend ALL the budget (Apply stays disabled until it is spent), and on Apply runs every chosen
   stunt's own action() on a copy of the roll and writes message.update({ rolls: [roll] }). The chosen stunts end up in
   roll.options.stuntsList (the strings the card prints as ul.stunts); Double Damage doubles roll.options.damage; Deadly Hit also draws
   the critical-injury table to chat. The roll's "Apply damage" button needs successCount == 1 or a non-empty stuntsList.
   What this section does, WITHOUT re-implementing any rule or editing the system:
     1. imports the system's own dialog class (same URL, so the same module instance the system uses) and reads its options
        (new InvincibleStuntsDialog(message, 0).stuntOptions: names, max, exclusion, requiresActor already applied),
     2. paints a picker into the card's .isp-stunts frame (only for the roll's author or a GM, only while nothing is applied yet),
     3. on Confirm sets the same values on a fresh dialog object and calls its own _updateMessage(): the very code path the dialog's
        Apply button runs, without ever rendering the dialog,
     4. while the setting is on, the dialog's wait() resolves at once, so the pop-up does not open (setting off = system untouched).
   Everything is guarded: if the import or the picker fails, the dialog is not suppressed (import) or an "Open dialog" button appears. */
const INLINE_STUNTS = "inlineStunts";
const STUNT_DIALOG_PATH = "systems/invincible/system/applications/dialog/stunts.mjs";
let STUNT_DLG = null;          // the system's dialog class, once imported
let STUNT_DLG_LOAD = null;     // the import promise (resolves to the class or null)
const STUNT_DRAFT = new Map(); // message id -> { stuntName: count } (a re-render of the card keeps what was picked)
const STUNT_BUSY = new Set();  // message ids being applied right now (a double click must not apply twice: Double Damage would double twice)
let STUNT_UID = 0;

function registerInlineStunts() {
  if (game.settings.settings.has(`${MODULE_ID}.${INLINE_STUNTS}`)) return;
  game.settings.register(MODULE_ID, INLINE_STUNTS, {
    name: "Wyczyny wybierane na karcie rzutu",
    hint: "Zamiast okna dialogowego po ataku wybierasz wyczyny bezpośrednio na karcie czatu (przyciski, licznik, Zastosuj wyczyny). Wyłączone = system działa po staremu, z oknem.",
    scope: "world",      // GMGOVERN: the table's (the GM chooses; shown in the table settings window)
    config: false,
    type: Boolean,
    default: true
  });
}

/* Who may pick stunts on a card: a GM, or the owner of the character that rolled. Foundry only lets the message's author or a GM update a chat
   message, so the owner must also be able to modify it (a co-owner who is not the author cannot, and then sees the muted line). */
const canPickStunts = (message) => {
  try {
    if (!message?.canUserModify?.(game.user, "update")) return false;
    if (game.user.isGM) return true;
    return message.speakerActor?.testUserPermission?.(game.user, "OWNER") === true;
  } catch { return false; }
};
const inlineStuntsOn = () => setting(INLINE_STUNTS, false) === true;      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)

function loadStuntDialog() {
  STUNT_DLG_LOAD ??= (async () => {
    try {
      const url = foundry.utils.getRoute?.(STUNT_DIALOG_PATH) ?? `/${STUNT_DIALOG_PATH}`;
      const Cls = (await import(url))?.default;
      if (typeof Cls !== "function" || typeof Cls.prototype?._updateMessage !== "function" || typeof Cls.prototype?.wait !== "function") throw new Error("unexpected stunts dialog class");
      if (!Cls.prototype.wait.ispPatched) {
        const original = Cls.prototype.wait;
        const wrapped = function (...args) {
          // inline mode: do not open the pop-up (the card has the picker). Not for a dialog opened on purpose (_ispForce).
          if (inlineStuntsOn() && !this._ispForce && canPickStunts(this.message)) return Promise.resolve(undefined);
          return original.apply(this, args);
        };
        wrapped.ispPatched = true;
        Cls.prototype.wait = wrapped;
      }
      STUNT_DLG = Cls;
      return Cls;
    } catch (err) {
      console.warn(`${MODULE_ID} | stunts on the card unavailable (the system dialog is used)`, err);
      return null;
    }
  })();
  return STUNT_DLG_LOAD;
}

/* Same code path as the dialog's Apply: set the values on a fresh dialog object and let its own _updateMessage() do the work. */
async function applyStuntPicks(message, picks) {
  const Cls = STUNT_DLG ?? await loadStuntDialog();
  if (!Cls) throw new Error("stunts dialog not available");
  const fresh = game.messages.get(message.id) ?? message;
  const roll = fresh.rolls?.[0];
  if (!roll) throw new Error("no roll");
  if (roll.options?.stuntsList?.length) throw new Error("stunts already applied");   // Double Damage would double the damage again
  const dlg = new Cls(fresh, 0);
  for (const [name, count] of Object.entries(picks)) {
    if (!dlg.stuntOptions[name]) throw new Error(`unknown stunt ${name}`);
    dlg.stuntOptions[name].value = count;
  }
  if (dlg.stuntsAvailable !== 0) throw new Error("the stunt budget is not spent");
  await dlg._updateMessage(null, null, null);
}

async function openStuntDialog(message) {
  const Cls = STUNT_DLG ?? await loadStuntDialog();
  if (!Cls) return;
  const dlg = new Cls(message, 0);
  dlg._ispForce = true;
  return dlg.wait();
}

const stuntPl = (n) => (n === 1 ? "wyczyn" : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? "wyczyny" : "wyczynów");
const STUNT_TXT = {
  en: {
    pick: "Pick stunts", choose: (n) => `Choose ${n} ${n === 1 ? "stunt" : "stunts"}`,
    progress: (k, n) => `${k} of ${n} chosen, ${n - k} to go`, ready: (n) => `All ${n} chosen. Confirm to apply.`,
    confirm: "Confirm stunts", applying: "Applying...", clear: "Clear", clearAria: "Clear the chosen stunts",
    more: (s) => `More: ${s}`, fewer: (s) => `Fewer: ${s}`, count: (n) => `Chosen: ${n}.`,
    clash: (s) => `Cannot be combined with ${s}.`, none: "No stunts left to spend.", need: (n) => `Choose ${n} more to confirm.`,
    done: "Stunts applied.", fail: "Could not apply the stunts. Try again or use the dialog.", dialog: "Open dialog",
    idlePush: (n) => `${n} ${n === 1 ? "stunt" : "stunts"} to choose once you accept the roll`, idleOther: (n) => `${n} ${n === 1 ? "stunt" : "stunts"} to choose, picked by the character's owner or the GM`,
    idleDialog: (n) => `${n} ${n === 1 ? "stunt" : "stunts"} to choose in the pop-up`, idleNone: "No stunts to choose for this attack"
  },
  pl: {
    pick: "Wybierz wyczyny", choose: (n) => `Wybierz ${n} ${stuntPl(n)}`,
    progress: (k, n) => `Wybrano ${k} z ${n}, jeszcze ${n - k}`, ready: (n) => `Wybrano wszystkie (${n}). Możesz je zastosować.`,
    confirm: "Zastosuj wyczyny", applying: "Zapisuję...", clear: "Wyczyść", clearAria: "Wyczyść wybrane wyczyny",
    more: (s) => `Więcej: ${s}`, fewer: (s) => `Mniej: ${s}`, count: (n) => `Wybrano: ${n}.`,
    clash: (s) => `Nie łączy się z: ${s}.`, none: "Nie ma już dostępnych wyczynów.", need: (n) => `Wybierz jeszcze ${n}, aby zastosować.`,
    done: "Wyczyny zastosowane.", fail: "Nie udało się zastosować wyczynów. Spróbuj ponownie albo użyj okna.", dialog: "Otwórz okno",
    idlePush: (n) => `${n} ${stuntPl(n)} do wyboru po przyjęciu rzutu`, idleOther: (n) => `${n} ${stuntPl(n)} do wyboru, wybiera właściciel postaci lub MG`,
    idleDialog: (n) => `${n} ${stuntPl(n)} do wyboru w oknie`, idleNone: "Ten atak nie ma wyczynów do wyboru"
  }
};

function stuntPicker(message, html) {
  const roll = message.rolls?.[0];
  const budget = Number(roll?.stunts);
  if (!Number.isFinite(budget) || budget <= 0) return;
  const frame = html.querySelector?.(".isp-stunts");
  if (!frame || frame.dataset.ispPick) return;
  if (roll.options?.stuntsList?.length) { frame.classList.add("isp-done"); frame.dataset.ispPick = "done"; return; }   // applied: locked, the system's own list is the result
  if (roll.pushable) return stuntIdle(frame, budget, "idlePush");   // stunts are offered only once the roll is accepted (the budget chip is already on the card)
  if (!inlineStuntsOn()) return stuntIdle(frame, budget, "idleDialog");
  if (!canPickStunts(message)) return stuntIdle(frame, budget, "idleOther");
  frame.dataset.ispPick = "1";
  if (STUNT_DLG) buildStuntPicker(STUNT_DLG, message, frame, budget);
  else loadStuntDialog().then((Cls) => { if (Cls && frame.dataset.ispPick === "1") buildStuntPicker(Cls, message, frame, budget); });
}

/* Nothing to pick on this card right now: the frame turns into one muted line (CSS .isp-idle hides the budget tile and the empty list), so it
   no longer looks like a menu. Presentation only: the system's chip and list stay in the DOM. */
function stuntIdle(frame, budget, key) {
  if (frame.querySelector(":scope > .isp-st-note")) return;
  const T = STUNT_TXT[game.i18n.lang === "pl" ? "pl" : "en"];
  const p = document.createElement("p");
  p.className = "isp-st-note";
  p.textContent = typeof T[key] === "function" ? T[key](budget) : T[key];
  frame.classList.add("isp-idle");
  frame.append(p);
}

function buildStuntPicker(Cls, message, frame, budget) {
  const T = STUNT_TXT[game.i18n.lang === "pl" ? "pl" : "en"];
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  let opts, names;
  try {
    opts = new Cls(message, 0).stuntOptions;   // the system's own filtering: attack type list, requiresActor, defaults
    names = Object.keys(opts ?? {});
    if (!names.length) { frame.dataset.ispPick = "none"; return stuntIdle(frame, budget, "idleNone"); }
  } catch (err) {
    console.warn(`${MODULE_ID} | stunt picker`, err);
    return stuntFallback(frame, message, T);
  }

  const labelOf = (k) => game.i18n.localize(`INVINCIBLE.Stunts.${k}.label`);
  const maxOf = (k) => Math.max(1, Number(opts[k]?.max) || 1);
  const picks = {};
  for (const [k, v] of Object.entries(STUNT_DRAFT.get(message.id) ?? {})) {     // restore a draft, but only what is still valid
    const n = Math.floor(Number(v));
    if (opts[k] && n > 0 && n <= maxOf(k) && Object.values(picks).reduce((a, b) => a + b, 0) + n <= budget) picks[k] = n;
  }
  const sum = () => names.reduce((a, k) => a + (picks[k] || 0), 0);
  const left = () => budget - sum();
  const clash = (k) => names.find((o) => o !== k && (picks[o] || 0) > 0 && (opts[k].exclusion?.includes(o) || opts[o].exclusion?.includes(k)));
  const canAdd = (k) => left() > 0 && (picks[k] || 0) < maxOf(k) && !clash(k);
  const why = (k) => (clash(k) ? T.clash(labelOf(clash(k))) : left() <= 0 ? T.none : "");   // why a stunt cannot be added now
  const save = () => { if (sum()) STUNT_DRAFT.set(message.id, { ...picks }); else STUNT_DRAFT.delete(message.id); };

  const tile = frame.querySelector(":scope > .roll-damage .result");
  const status = mk("p", "isp-st-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const list = mk("ul", "isp-picks");
  list.setAttribute("aria-label", T.pick);
  const actions = mk("div", "isp-st-actions");
  const go = mk("button", "isp-st-go");
  go.type = "button";
  go.append(mk("span", "", T.confirm));
  const clearBtn = mk("button", "isp-st-clear");
  clearBtn.type = "button";
  clearBtn.setAttribute("aria-label", T.clearAria);
  clearBtn.append(mk("span", "", T.clear));
  actions.append(go, clearBtn);
  const uid = ++STUNT_UID;
  let busy = false, failed = false;
  const rules = {};   // stunt name -> what it does (stuntTip, async)

  const say = (text) => { if (status.textContent !== text) status.textContent = text; };
  const items = new Map();   // name -> { li, btn, sr, step, dec, inc, val, multi }

  for (const k of names) {
    const multi = budget > 1 && maxOf(k) > 1;   // a quantity stepper only makes sense when more than one stunt can be spent; budget 1 = plain toggle (picks stay 0/1)
    const li = mk("li", "isp-pk");
    li.dataset.stunt = k;
    const sr = mk("span", "isp-sr");
    sr.id = `isp-sr-${uid}-${k}`;
    const btn = mk("button", "isp-pk-btn");
    btn.type = "button";
    btn.setAttribute("aria-pressed", "false");
    btn.setAttribute("aria-describedby", sr.id);
    const ck = mk("i", "isp-ck");
    ck.setAttribute("aria-hidden", "true");
    btn.append(ck, mk("span", "isp-pk-name", labelOf(k)));
    li.append(btn);
    const rec = { li, btn, sr, multi };
    if (multi) {
      const step = mk("span", "isp-step");
      const dec = mk("button", "isp-dec"), inc = mk("button", "isp-inc");
      dec.type = inc.type = "button";
      dec.setAttribute("aria-label", T.fewer(labelOf(k)));
      inc.setAttribute("aria-label", T.more(labelOf(k)));
      const val = mk("output", "isp-val");
      val.setAttribute("aria-hidden", "true");
      step.append(dec, val, inc);
      li.append(step);
      Object.assign(rec, { step, dec, inc, val });
      dec.addEventListener("click", () => {
        if (busy) return;
        const n = (picks[k] || 0) - 1;
        if (n > 0) picks[k] = n; else { delete picks[k]; btn.focus(); }
        save(); paint();
      });
      inc.addEventListener("click", () => {
        if (busy) return;
        if (!canAdd(k)) { const r = why(k); if (r) say(r); return; }
        picks[k] = (picks[k] || 0) + 1;
        save(); paint();
      });
    }
    li.append(sr);
    btn.addEventListener("click", () => {
      if (busy) return;
      if (picks[k]) delete picks[k];
      else if (canAdd(k)) picks[k] = 1;
      else { const r = why(k); if (r) say(r); return; }
      save(); paint();
    });
    items.set(k, rec);
    list.append(li);
  }

  function paint() {
    const k = sum(), l = left();
    if (tile) {
      tile.setAttribute("aria-hidden", "true");
      tile.classList.toggle("isp-spent", l === 0);
      tile.textContent = l === 0 ? "" : String(l);
    }
    frame.classList.toggle("isp-ready", l === 0);
    for (const name of names) {
      const { li, btn, sr, multi, step, inc, val } = items.get(name);
      const n = picks[name] || 0, on = n > 0;
      const other = !on ? clash(name) : null;
      const off = !on && (l <= 0 || !!other);
      li.dataset.on = on ? "1" : "0";
      li.dataset.off = off ? "1" : "0";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      if (off) btn.setAttribute("aria-disabled", "true"); else btn.removeAttribute("aria-disabled");
      if (multi) {
        val.textContent = `×${n}`;
        if (!canAdd(name)) inc.setAttribute("aria-disabled", "true"); else inc.removeAttribute("aria-disabled");
      }
      const reason = off ? (other ? T.clash(labelOf(other)) : T.none) : "";
      const text = [reason, multi && on ? T.count(n) : "", rules[name] ?? ""].filter(Boolean).join(" ");
      if (sr.textContent !== text) sr.textContent = text;
    }
    if (busy) say(T.applying);
    else if (!failed) say(k === 0 ? T.choose(budget) : l > 0 ? T.progress(k, budget) : T.ready(budget));
    go.setAttribute("aria-disabled", l !== 0 || busy ? "true" : "false");
    go.setAttribute("aria-busy", busy ? "true" : "false");
    go.firstChild.textContent = busy ? T.applying : T.confirm;
    clearBtn.hidden = k === 0 || busy;   // CSS: [hidden] wins
  }

  go.addEventListener("click", async () => {
    if (busy || STUNT_BUSY.has(message.id)) return;
    if (left() !== 0) { say(T.need(left())); return; }
    busy = true; failed = false; STUNT_BUSY.add(message.id); paint();
    try {
      await applyStuntPicks(message, { ...picks });
      STUNT_DRAFT.delete(message.id);
      say(T.done);           // the message update re-renders the card; this is only for the moment before it does
    } catch (err) {
      if ((game.messages.get(message.id) ?? message).rolls?.[0]?.options?.stuntsList?.length) { STUNT_DRAFT.delete(message.id); return; }   // the update went through; only the dialog's tidy-up failed
      console.warn(`${MODULE_ID} | applying stunts`, err);
      busy = false; failed = true;
      say(T.fail);
      status.setAttribute("role", "alert");
      stuntFallback(frame, message, T);
      paint();
    } finally {
      STUNT_BUSY.delete(message.id);
    }
  });
  clearBtn.addEventListener("click", () => {
    if (busy) return;
    for (const k of Object.keys(picks)) delete picks[k];
    failed = false;
    save(); paint();
    list.querySelector(".isp-pk-btn")?.focus();
  });

  frame.classList.add("isp-picking");
  frame.append(status, list, actions);
  paint();

  // rules text on hover / focus (same source and wording as the tooltips on the confirmed stunts)
  Promise.all(names.map((name) => stuntTip(name))).then((entries) => {
    for (const [i, name] of names.entries()) {
      const entry = entries[i];
      if (!entry) continue;
      const { btn } = items.get(name);
      btn.dataset.tooltipHtml = `<strong>${stuntEsc(entry.name)}</strong><p>${stuntEsc(entry.text)}</p>`;
      btn.dataset.tooltipClass = "isp-tip";
      rules[name] = entry.text;
    }
    paint();
  });
}

function stuntFallback(frame, message, T) {
  if (frame.querySelector(".isp-st-dialog")) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "isp-st-dialog isp-st-clear";
  b.textContent = T.dialog;
  b.addEventListener("click", () => { openStuntDialog(message).catch((err) => console.warn(`${MODULE_ID} | stunts dialog`, err)); });
  frame.append(b);
}

/* tooltips for the pickers also on keyboard focus (the confirmed stunts have their own handler above) */
const PICK_TIP = ".chat-message .isp-pk-btn[data-tooltip-html]";

/* ---------- DOUBLE badge on the Damage tile ----------
   Double Damage (system STUNTS.list.DoubleDamage, max 1) doubles roll.options.damage and pushes getStuntText("DoubleDamage") =
   localize("INVINCIBLE.Stunts.DoubleDamage.stunt") into roll.options.stuntsList. The badge is derived from that message data (never from
   the DOM text, never from the click), so it shows on reload and appears when the confirmed stunts re-render the card. Info only: a
   sticker on the top-right corner of the Damage hero tile. Registered after the stat-chip hook, which sets data-stat. */
const X2_KEY = "INVINCIBLE.Stunts.DoubleDamage.stunt";
const X2_TXT = {
  en: { word: "Double", sr: "Damage doubled.", title: "Double Damage", tip: "The Double Damage stunt doubled this attack's base damage. The number on the tile is already the doubled value." },
  pl: { word: "Podwójne", sr: "Obrażenia podwojone.", title: "Podwójne obrażenia", tip: "Wyczyn Podwójne obrażenia podwoił podstawowe obrażenia tego ataku. Liczba na kafelku to już wartość po podwojeniu." }
};

function doubleBadge(message, html) {
  const list = message.rolls?.[0]?.options?.stuntsList;
  if (!Array.isArray(list) || !list.length) return;
  const n = list.filter((s) => typeof s === "string" && isLabel(s, X2_KEY)).length;   // stored text: any language
  if (!n) return;
  const hero = html.querySelector?.('.dice-infos > [data-stat="damage"]:first-child');
  if (!hero || hero.querySelector(":scope > .isp-x2")) return;
  const T = X2_TXT[game.i18n.lang === "pl" ? "pl" : "en"];
  const mk = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const tag = mk("span", "isp-x2");
  tag.setAttribute("aria-hidden", "true");   // the screen-reader sentence below says it once
  tag.append(mk("b", "isp-x2-n", `×${2 ** n}`), mk("span", "isp-x2-w", T.word));
  const tip = `<strong>${stuntEsc(T.title)}</strong><p>${stuntEsc(T.tip)}</p>`;
  tag.dataset.tooltipHtml = tip;
  tag.dataset.tooltipClass = "isp-tip";
  tag.dataset.tooltipDirection = "UP";
  hero.append(tag, mk("span", "isp-x2-sr", T.sr));
  stuntTip("DoubleDamage").then((entry) => {   // the rules text, same source as the stunt tooltips (the reader's language)
    if (entry && tag.isConnected) tag.dataset.tooltipHtml = `${tip}<p>${stuntEsc(entry.text)}</p>`;
  });
}

/* the wiring of the stunts on the card and the DOUBLE badge: module.js calls this once, where their code used to stand (cleanup C7, IPU-25) */
export function installInlineStunts() {
  try { if (game?.settings) registerInlineStunts(); else Hooks.once("init", registerInlineStunts); } catch { Hooks.once("init", registerInlineStunts); }
  Hooks.once("init", registerInlineStunts);

  Hooks.once("setup", () => { loadStuntDialog(); });

  document.addEventListener("focusin", (ev) => {
    const b = ev.target?.closest?.(PICK_TIP);
    if (b && game.tooltip?.activate) game.tooltip.activate(b, { html: b.dataset.tooltipHtml, cssClass: "isp-tip" });
  });
  document.addEventListener("focusout", (ev) => { if (ev.target?.closest?.(PICK_TIP)) game.tooltip?.deactivate?.(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && ev.target?.closest?.(PICK_TIP)) game.tooltip?.deactivate?.(); });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    try { stuntPicker(message, html); } catch (err) { console.warn(`${MODULE_ID} | stunt picker`, err); }
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    try { doubleBadge(message, html); } catch (err) { console.warn(`${MODULE_ID} | double badge`, err); }
  });
}
