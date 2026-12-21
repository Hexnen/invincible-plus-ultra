/* scripts/damage-undo.mjs -- the "Damage taken" chat card and the undo of "Apply damage" (its ledger on the attack card), moved
   unchanged from module.js (cleanup C7, IPU-25). The declarations load with the file; the hooks and listeners register only when
   module.js calls installDamageCard() and installDamageUndo() at the places this code used to stand, so their order among the
   module's other hooks (the card polish before, the GM portraits between) is the same as before the split. */
import { isLabel, damageCardKind } from "./i18n/sys-labels.mjs";
import { attackArmor } from "./log/capture-pure.mjs";
import { MOD as MODULE_ID } from "./util.mjs";
import { docWrite } from "./sync-local.mjs";
import { LEGACY_ID, msgFlag, reduced, stuntEsc, openablePortrait } from "./card-common.mjs";

/* ---------- "Damage taken" card ----------
   The system (helpers/rolls.mjs, applyTargetDamage) updates the target's Health and THEN posts this card as plain prose: flavor
   "Damage Taken" and one or two bare <p> ("<strong>Name</strong> took <strong>3</strong> damage." and, when Health went below 0,
   "They also took <strong>Broken Arm</strong> critical injury."). The message carries no attacker and no previous Health, so two small
   captures (all in memory, all guarded) fill the gap on the client that applies the damage (the GM's):
     1. preUpdateActor: when system.derived.health.value changes, remember { from, to, max, t } per actor,
     2. a capture-phase click on the attacker's "Apply damage" button: remember who rolled (the roll card's speaker),
     3. preCreateChatMessage: for the "Damage Taken" flavor, match both (recent enough) and store them in the message's own flags
        (flags.invincible-plus-ultra.dmg = { from, to, max, attacker: { name, img, id } }), so every client and every reload shows
        the same card.
   Rendering (renderChatMessageHTML -> damageCard) builds the card from the flags. Missing pieces (old messages, macros, another
   client) simply leave their part out; nothing here may throw. The system's own sentence stays in the DOM, visually hidden, with a
   one-sentence summary after it: that is what a screen reader reads (the visible parts are aria-hidden).
   Armor: up to system 2.1.8 the sentence held only the final damage; since 2.2.0 it ends "(attack damage: X | armor: Y)" (unbolded). The card
   reads the damage from the last bold number and, when the ending is there, shows a third panel "Attack damage X | Armor Y" (.isp-dmg-calc).
   The Armor number follows the Health rule (dmgMayRead): a viewer who may not read the character sees "?" (an NPC's Armor is never told,
   as in tactics); the system's own sentence, kept for screen readers and in the message, still holds it (it is the system's public text).
   The 2.2.0 "Attacked, but no damage taken" card (flavor NoDamage, one bare sentence, no <p>, the name its only bold part) gets the same card
   in its "no damage" form (li.isp-dmg-none): a "0" hit with a shield on the seam, the attacker, the attack damage | Armor panel, no Health. */
const DMG_HEALTH_AT = 8000;    // ms: a Health change counts for a card created within this time
const DMG_CLICK_AT = 20000;    // ms: an Apply damage click counts for cards created within this time (the injury table may be slow to load)
const DMG_FRESH = 15000;       // ms: a card without captured data may show the actor's current Health as "after" while it is this young
const HEALTH_SEEN = new Map(); // actor uuid / `id:${actor.id}` -> { from, to, max, t } (latest only)
let APPLY_SEEN = null;         // { name, img, id, t } of the last Apply damage click

const DMG_TXT = {
  en: {
    damage: "Damage", attacker: "Attacker", health: "Health", broken: "Broken", attack: "Attack damage", armor: "Armor",
    hp: (from, to, max) => `Health ${from === null ? "now" : `from ${from} to`} ${to}${max ? ` of ${max}` : ""}.`,
    brokenSr: "Broken.", by: (name) => `Attacker: ${name}.`
  },
  pl: {
    damage: "Obrażenia", attacker: "Atakujący", health: "Zdrowie", broken: "Złamany", attack: "Obrażenia ataku", armor: "Pancerz",
    hp: (from, to, max) => `Zdrowie: ${from === null ? "teraz" : `z ${from} do`} ${to}${max ? ` z ${max}` : ""}.`,
    brokenSr: "Złamany.", by: (name) => `Atakujący: ${name}.`
  }
};
/* The system's "Damage Taken" card is recognised by its flavor in ANY language (scripts/i18n/sys-labels.mjs): the flavor is stored text,
   written in the language of whoever applied the damage. */
const DMG_FLAVOR_KEY = "INVINCIBLE.Chat.DamageInfo.DamageTaken";
const dmgNum = (v) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);

/* First display of a fresh card only (per client, keyed by message id): the Health panel is "armed" (bar shows the BEFORE state, readout shows
   the BEFORE number), and when the panel is on screen it plays: the yellow cover slides off the lost part (CSS, transform only), the readout
   counts down (rAF, tabular numerals), the BROKEN stamp lands last. Afterwards every class is removed: the final state is static markup.
   Old messages, reduced motion, re-renders and scrolling never replay. The animated numbers are aria-hidden (the .isp-dmg-hp panel). */
const DMG_SESSION = Date.now();
const DMG_PLAYED = new Set();
const DMG_STOP = new Map();   // message id -> finish() of a first-display animation that is running (Undo stops it before its own animation)
function dmgPlay(message, hp, toEl, from, to) {
  try {
    const id = message?.id;
    if (!id || DMG_PLAYED.has(id) || from === null || from <= to) return;
    const ts = Number(message.timestamp) || 0;
    if (!(Date.now() - ts < DMG_FRESH || ts >= DMG_SESSION)) return;
    if (reduced(hp)) return;
    const win = hp.ownerDocument.defaultView;
    const DELAY = 200, DUR = 750, END = 1550;   // ms: matches isp-dmg-bleed (.8s after .2s) and the BROKEN stamp (1.05s + .3s) in chat.css
    let started = false, raf = 0, timer = 0, obs = null;
    toEl.textContent = String(from);
    hp.classList.add("isp-dmg-arm");
    const finish = () => {
      cancelAnimationFrame(raf); clearTimeout(timer); obs?.disconnect();
      DMG_STOP.delete(id);
      toEl.textContent = String(to);
      hp.classList.remove("isp-dmg-arm", "isp-dmg-play");
    };
    DMG_STOP.set(id, finish);
    const start = () => {
      if (started) return;
      if (!hp.isConnected) return;
      started = true;
      obs?.disconnect();
      DMG_PLAYED.add(id);
      hp.classList.add("isp-dmg-play");
      const t0 = performance.now() + DELAY;
      const tick = (now) => {
        if (!hp.isConnected) return finish();
        const p = Math.min(1, Math.max(0, (now - t0) / DUR));
        toEl.textContent = String(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      timer = setTimeout(finish, END);
    };
    if (win?.IntersectionObserver) {
      obs = new win.IntersectionObserver((entries) => { if (!started && !hp.isConnected) return finish(); if (entries.some((e) => e.isIntersecting)) start(); }, { threshold: 0.6 });   // a card detached before it was ever seen: release the observer and the DMG_STOP entry
      obs.observe(hp);
    } else start();
  } catch (err) { console.warn(`${MODULE_ID} | damage card animation`, err); }
}

/* ANSG (SWEEPM-13, the user 2026-11-12): a player's hero (a superhero with a player owner) shows its numbers, bar and stamp to everybody;
   an NPC still only to the GM, an owner or an observer */
function dmgMayRead(actor, user = game.user) {
  if (user?.isGM) return true;
  if (!actor) return false;
  try { return actor.type === "challenge" || (actor.type === "superhero" && actor.hasPlayerOwner === true) || !!actor.testUserPermission?.(user, "OBSERVER"); } catch { return false; }
}
function damageCard(message, html) {
  const kind = damageCardKind(message?.flavor);
  if (!kind) return;
  const li = html.matches?.(".chat-message") ? html : html.querySelector?.(".chat-message");
  const content = html.querySelector?.(".message-content");
  if (!li || !content || content.querySelector(".isp-dmg")) return;
  const none = kind === "none";
  if (none && !content.querySelector(":scope > p")) {   // the no-damage sentence is posted bare: wrap it so both cards keep one shape
    const p = document.createElement("p");
    p.append(...content.childNodes);
    content.append(p);
  }
  const paras = [...content.querySelectorAll(":scope > p")];
  const sentence = paras[0];
  const damage = none ? 0 : parseInt(sentence?.querySelector("strong:last-of-type")?.textContent ?? "", 10);
  if (!sentence || !Number.isFinite(damage)) return;
  const calc = attackArmor(sentence.outerHTML);   // null on a 2.1.8 card

  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const hide = (el) => { el.setAttribute("aria-hidden", "true"); return el; };
  const t = DMG_TXT[game.i18n.lang === "pl" ? "pl" : "en"];

  // ---- the data: captured flags first; a young card without them may show the actor's Health right now as its "after" ----
  const flag = msgFlag(message, "dmg") ?? {};
  const actor = message.speakerActor;
  let from = dmgNum(flag.from), to = dmgNum(flag.to), max = dmgNum(flag.max);
  if (to === null && Date.now() - (message.timestamp ?? 0) < DMG_FRESH) { from = null; to = dmgNum(actor?.system?.derived?.health?.value); }
  if (to !== null && (max === null || max <= 0)) max = dmgNum(actor?.system?.derived?.health?.max);
  if (max !== null && max <= 0) max = null;
  // sweep S048: Health numbers (and the bar / BROKEN stamp built from them) only for a viewer who may read that character, the combat bar's rule
  // (GM, owner or observer; a challenge's Health is public through the Challenges HUD). Everyone else keeps the system's own "took N damage".
  const readable = dmgMayRead(actor);
  if (!readable || none) { from = null; to = null; max = null; }   // a hit with no damage changed no Health: no panel
  const attName = typeof flag.attacker?.name === "string" ? flag.attacker.name.trim() : "";
  const broken = to === 0;
  const healthKey = "INVINCIBLE.Actor.base.FIELDS.derived.health.value.label";
  const sys = game.i18n.has?.(healthKey) ? game.i18n.localize(healthKey) : "";
  const healthWord = sys && sys !== healthKey && (sys !== "Health" || game.i18n.lang === "en") ? sys : t.health;

  // ---- top row: the hit (damage hero) and, when known, who dealt it; the fist tile on the seam is the impact ----
  const root = make("div", "isp-dmg");
  const top = make("div", "isp-dmg-top");
  const hit = hide(make("div", "isp-dmg-hit"));
  const numText = none ? "0" : `-${damage}`;
  hit.dataset.len = String(numText.length);
  hit.append(make("span", "isp-dmg-cap", t.damage), make("b", "isp-dmg-n", numText));
  top.append(hit);
  if (attName) {
    const seam = hide(make("i", none ? "isp-dmg-seam isp-dmg-shield" : "isp-dmg-seam"));
    const by = hide(make("div", "isp-dmg-from"));
    const attId = typeof flag.attacker?.id === "string" ? flag.attacker.id : "";
    const initial = () => openablePortrait(make("span", "isp-dmg-av isp-dmg-ini", [...attName][0]?.toUpperCase() ?? "?"), attId, attName);
    let av;
    if (typeof flag.attacker?.img === "string" && flag.attacker.img) {
      av = make("img", "isp-dmg-av");
      av.alt = "";
      av.loading = "lazy";
      av.src = flag.attacker.img;
      openablePortrait(av, attId, attName);
      av.addEventListener("error", () => av.replaceWith(initial()), { once: true });
    } else av = initial();
    by.append(make("span", "isp-dmg-fl", t.attacker), av, make("span", "isp-dmg-fname", attName));
    top.append(seam, by);
  }
  root.append(top);

  // ---- system 2.2.0: attack damage | Armor (the Armor as "?" for a viewer who may not read the character) ----
  if (calc) {
    const row = hide(make("div", "isp-dmg-calc"));
    const cell = (cls, label, value) => { const c = make("span", `isp-dmg-cc ${cls}`); c.append(make("span", "isp-dmg-cl", label), make("b", "isp-dmg-cv", value)); return c; };
    row.append(cell("isp-dmg-catk", t.attack, String(calc.atk)), make("i", "isp-dmg-csep"), cell("isp-dmg-carm", t.armor, readable ? String(calc.armor) : "?"));
    root.append(row);
  }

  // ---- Health: before -> after / max, and a continuous bar (kept part solid, lost part hatched red) ----
  let hpAnim = null;
  if (to !== null) {
    const hp = hide(make("div", "isp-dmg-hp"));
    const head = make("div", "isp-dmg-hh");
    head.append(make("span", "isp-dmg-hl", healthWord));
    if (broken) {   // a sticker: the zero-size slot sits in the gap of the row, the stamp inside it is absolutely positioned (never takes room)
      const slot = make("span", "isp-dmg-bslot");
      slot.append(make("span", "isp-dmg-broken", t.broken));
      head.append(slot);
    }
    const read = make("span", "isp-dmg-read");
    if (from !== null) read.append(make("span", "isp-hp-from", String(from)), make("i", "isp-hp-arrow"));
    const toEl = make("b", "isp-hp-to", String(to));
    if (from !== null) { toEl.style.display = "inline-block"; toEl.style.textAlign = "right"; toEl.style.minWidth = `${Math.max(String(from).length, String(to).length)}ch`; }   // fixed width: the count-down never shifts its neighbours
    read.append(toEl);
    hpAnim = { hp, toEl };
    if (max) read.append(make("span", "isp-hp-max", `/ ${max}`));
    head.append(read);
    hp.append(head);
    if (max) {
      const pct = (v) => Math.max(0, Math.min(100, (v / max) * 100));
      const bar = make("div", "isp-dmg-bar");
      bar.style.setProperty("--to", pct(to).toFixed(2));
      if (pct(to) <= 34) hp.classList.add("isp-dmg-low");   // same threshold as the sheet's low Health: heart tile + number go red-ink (CSS)
      if (from !== null && from > to) bar.style.setProperty("--from", pct(from).toFixed(2));
      const step = max <= 20 ? 1 : max <= 40 ? 5 : max <= 100 ? 10 : 0;   // hairline ticks: every point on a small bar, fewer on a large one
      if (step) {
        bar.dataset.ticks = "1";
        if (max / step > 12) bar.dataset.dense = "1";   // 13-20 segments: CSS draws the slanted dividers a little thinner
        bar.style.setProperty("--tick", `${((step / max) * 100).toFixed(3)}%`);
      }
      if (to > 0) bar.append(make("i", "isp-dmg-keep"));
      if (from !== null && from > to) bar.append(make("i", "isp-dmg-lost"));
      hp.append(bar);
    }
    root.append(hp);
  }

  // ---- screen readers: the system's own sentence + one summary sentence; everything above is decoration for the eye ----
  const sr = make("div", "isp-dmg-sr");
  sr.append(sentence);
  const summary = [to !== null ? t.hp(from, to, max) : "", broken ? t.brokenSr : "", attName ? t.by(attName) : ""].filter(Boolean).join(" ");
  if (summary) sr.append(make("p", "", summary));
  root.append(sr);
  content.prepend(root);
  li.classList.add("isp-dmgcard");
  if (none) li.classList.add("isp-dmg-none");
  if (broken) li.classList.add("isp-dmg-brk");
  if (hpAnim) dmgPlay(message, hpAnim.hp, hpAnim.toEl, from, to);

  const ciName = paras[1]?.querySelector("strong")?.textContent?.trim();
  if (!ciName) return;
  li.classList.add("isp-dmg-injury");
  const typeKey = "TYPES.Item.criticalInjury";
  const tag = make("div", "isp-dmg-ci");
  const label = make("span", "isp-dmg-cit", game.i18n.has?.(typeKey) ? game.i18n.localize(typeKey) : "Critical Injury");
  const holder = make("span", "isp-dmg-ciname");
  const plain = make("b", "isp-dmg-cin", ciName);
  holder.append(plain);
  tag.append(label, holder);
  paras[1].replaceWith(tag);

  const link = () => {
    const item = message.speakerActor?.items?.find((i) => i.type === "criticalInjury" && i.name === ciName);
    if (!item || !holder.isConnected) return false;
    const a = make("a", "content-link isp-dmg-link");
    a.tabIndex = 0;
    a.setAttribute("role", "link");
    a.dataset.uuid = item.uuid;
    a.dataset.tooltip = item.name;
    const icon = make("i", "fa-solid fa-bandage");
    icon.setAttribute("inert", "");
    const text = document.createTextNode(ciName);
    a.append(icon, text);
    // the name this client shows (Polish on a Polish one); loaded apart, like the other areas: without it the stored name stands
    import("./i18n/item-names.mjs").then(({ displayName }) => { text.nodeValue = a.dataset.tooltip = displayName(item); }).catch(() => {});
    const open = (ev) => { ev.preventDefault(); ev.stopPropagation(); item.sheet?.render(true); };
    a.addEventListener("click", open);
    a.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") open(ev); });
    holder.replaceChildren(a);
    return true;
  };
  if (!link()) setTimeout(link, 800);
}

/* =====================================================================================================================
   UNDO FOR "APPLY DAMAGE" (self-contained section)
   The system's Apply damage records nothing about itself, so the GM client keeps a LEDGER on the attack card (the message whose button
   was clicked): flags.invincible-plus-ultra.applied = [ { uid, actorUuid, tokenUuid, name, healthFrom, healthTo, conditionItemId,
   injuryItemId, damageMsgId, t } ], one entry per target actor that was hit. Undo reads it; nothing here edits the system.
   Capture WINDOW: opened by the capture-phase click on the card's Apply damage button, with the tokens selected at that moment as its
   targets (the system uses the same selection). It lasts until every target has its "Damage Taken" message (+ a short grace for the
   critical-injury item) or APPLY_WINDOW_MS, whichever comes first. Inside a window only these hooks write to it:
     - preUpdateActor: a Health DROP on a target, and only when it equals what the system would compute (attack damage minus the
       highest armor protection unless bypassed, floored at 0). Anything else is not attributed.
     - createItem on a target: a criticalInjury (only for a slot whose Health went to 0) or the roll's condition item
       (matched by compendium source or name).
     - createChatMessage: the "Damage Taken" message created by this client for a target whose Health was captured.
   Several windows (double click, two cards) are served first-in-first-out per target slot, so each Health change is claimed once.
   Writes to one message are serialised, an entry is merged by uid (later flushes add the item / message ids) and an undone uid can
   never come back. If something cannot be attributed with confidence it is simply not recorded: the entry only holds what is certain. */
const APPLY_WINDOW_MS = 12000;   // a window closes after this long at the latest (compendium loads can be slow)
const APPLY_GRACE_MS = 2500;     // after the last target's message: the injury item may still be on its way
const APPLY_FLUSH_MS = 500;      // events are written to the card in one update after this quiet time
const APPLY_OPEN = [];           // open windows, oldest first
const APPLY_QUEUE = new Map();   // attack message id -> promise (serialised ledger writes)
const UNDO_BUSY = new Set();     // ledger entry uids being undone
const UNDONE = new Set();        // uids already undone in this session

const ledgerOf = (message) => {
  const list = msgFlag(message, "applied");
  return Array.isArray(list) ? list.filter((e) => e && typeof e === "object" && typeof e.uid === "string") : [];
};

function ledgerWrite(msgId, fn) {
  const next = (APPLY_QUEUE.get(msgId) ?? Promise.resolve()).catch(() => {}).then(fn);
  APPLY_QUEUE.set(msgId, next);
  next.catch(() => {}).then(() => { if (APPLY_QUEUE.get(msgId) === next) APPLY_QUEUE.delete(msgId); });
  return next;
}

/* what the system would do to this target: attack damage minus the best armor (unless bypassed), floored at 0, then Health - damage */
function expectedHealth(snap, actor, from) {
  if (!snap.actual || !Number.isFinite(snap.dmg)) return null;
  let protection = 0;
  const armor = actor?.system?.bonuses?.armorProtection;
  if (armor && !snap.bypass) {
    const values = Object.values(armor).map(Number).filter(Number.isFinite);
    if (values.length) protection = Math.max(...values);
  }
  return Math.max(0, from - Math.max(0, snap.dmg - protection));
}

function openApplyWindow(msgId, synth = null) {
  try {
    if (!game.user.isGM) return null;
    const message = game.messages.get(msgId);
    const roll = message?.rolls?.[0];
    if (!message || (!roll && !synth)) return null;
    const snap = synth ?? { dmg: Number(roll.attackDamage), bypass: !!roll.options?.bypassArmor, actual: !!roll.options?.actualDamage, cond: roll.options?.conditionToApply ?? null };
    const pairs = synth?.actors
      ? synth.actors.map((actor) => ({ actor, token: actor.token ?? null }))
      : (canvas?.tokens?.controlled ?? []).map((t) => ({ actor: t.actor, token: t.document }));
    const slots = pairs.filter((p) => p.actor).map((p) => ({
      uid: foundry.utils.randomID(), actorUuid: p.actor.uuid, tokenUuid: p.token?.uuid ?? null, name: String(p.actor.name ?? ""),
      healthFrom: null, healthTo: null, conditionItemId: null, injuryItemId: null, damageMsgId: null, t: null
    }));
    if (!slots.length) return null;
    const w = { msgId, t0: Date.now(), snap, slots, closed: false, timer: 0, flushT: 0, lastKey: "" };
    w.timer = setTimeout(() => closeApplyWindow(w), APPLY_WINDOW_MS);
    APPLY_OPEN.push(w);
    return w;
  } catch (err) { console.warn(`${MODULE_ID} | undo ledger (window)`, err); return null; }
}

function closeApplyWindow(w) {
  if (w.closed) return;
  w.closed = true;
  clearTimeout(w.timer);
  flushApplyWindow(w);
  const i = APPLY_OPEN.indexOf(w);
  if (i >= 0) APPLY_OPEN.splice(i, 1);
}

/* first open window (oldest first) with a target slot of this actor that satisfies the test */
function applySlot(actorUuid, test) {
  for (const w of APPLY_OPEN) {
    if (w.closed) continue;
    const s = w.slots.find((slot) => slot.actorUuid === actorUuid && test(w, slot));
    if (s) return { w, s };
  }
  return null;
}

function flushApplyWindow(w) {
  clearTimeout(w.flushT);
  const entries = w.slots
    .filter((s) => s.healthTo !== null || s.conditionItemId)
    .map((s) => ({ uid: s.uid, actorUuid: s.actorUuid, tokenUuid: s.tokenUuid, name: s.name, healthFrom: s.healthFrom, healthTo: s.healthTo,
      conditionItemId: s.conditionItemId, injuryItemId: s.injuryItemId, damageMsgId: s.damageMsgId, t: s.t ?? w.t0 }));
  const key = JSON.stringify(entries);
  if (!entries.length || key === w.lastKey) return Promise.resolve();
  w.lastKey = key;
  return ledgerWrite(w.msgId, async () => {
    const message = game.messages.get(w.msgId);
    if (!message) return;
    const byUid = new Map(ledgerOf(message).map((e) => [e.uid, e]));
    for (const e of entries) if (!UNDONE.has(e.uid)) byUid.set(e.uid, e);
    if (!byUid.size) return;
    await message.update({ flags: { [MODULE_ID]: { applied: [...byUid.values()] } } });
  }).catch((err) => console.warn(`${MODULE_ID} | undo ledger (write)`, err));
}

function touchApply(w) {
  clearTimeout(w.flushT);
  w.flushT = setTimeout(() => flushApplyWindow(w), APPLY_FLUSH_MS);
}

const conditionMatches = (item, uuid) => {
  if (!uuid) return false;
  const src = item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? null;
  if (src && src === uuid) return true;
  let name = null;
  try { name = fromUuidSync(uuid)?.name ?? null; } catch { name = null; }
  return !!name && item.name === name;
};

/* ---------- Undo: a button on the "Damage taken" card ----------
   The card finds its ledger entry by itself (ledgerFor: the attack message whose ledger names this card as damageMsgId), so nothing is
   written to the Damage Taken message and it never re-renders because of the ledger (that would cut the first-display animation short).
   The ledger write re-renders the ATTACK card; the updateChatMessage hook below then adds the button to cards that are already on screen.
   Undo order: Health + items (the confirm dialog may stop everything here, then nothing plays), the short reverse animation of the Health
   bar, the card leaves, the Damage Taken message is deleted, the ledger entry is removed. */
const UNDO_TXT = {
  en: {
    label: "Undo", busy: "Undoing...",
    aria: (name) => `Undo damage to ${name}`, tipTitle: (name) => `Undo damage to ${name}`,
    tipHp: (a, b) => `Restores Health ${a} -> ${b}.`,
    tipInjury: (n) => (n ? `Removes the critical injury ${n}.` : "Removes the critical injury."),
    tipCond: (n) => (n ? `Removes the condition ${n}.` : "Removes the condition."),
    tipPlain: "Removes this card.",
    title: "Health changed", yes: "Restore", no: "Keep",
    ask: (name, now, to) => `Health of ${name} changed since the damage was applied (now ${now}). Restore it to ${to} anyway?`,
    kept: (name, now) => `Health of ${name} stays at ${now}.`,
    done: (name) => `Damage undone: ${name}`, doneHp: (name, a, b) => `Damage undone: ${name} health ${a} -> ${b}`,
    fail: "Could not undo the damage. Details are in the console."
  },
  pl: {
    label: "Cofnij", busy: "Cofam...",
    aria: (name) => `Cofnij obrażenia: ${name}`, tipTitle: (name) => `Cofnij obrażenia: ${name}`,
    tipHp: (a, b) => `Przywraca Zdrowie ${a} -> ${b}.`,
    tipInjury: (n) => (n ? `Usuwa ranę krytyczną ${n}.` : "Usuwa ranę krytyczną."),
    tipCond: (n) => (n ? `Usuwa stan ${n}.` : "Usuwa stan."),
    tipPlain: "Usuwa tę kartę.",
    title: "Zdrowie się zmieniło", yes: "Przywróć", no: "Zostaw",
    ask: (name, now, to) => `Zdrowie ${name} zmieniło się od zadania obrażeń (teraz ${now}). Przywrócić mimo to do ${to}?`,
    kept: (name, now) => `Zdrowie ${name} zostaje na ${now}.`,
    done: (name) => `Cofnięto obrażenia: ${name}`, doneHp: (name, a, b) => `Cofnięto obrażenia: ${name}, Zdrowie ${a} -> ${b}`,
    fail: "Nie udało się cofnąć obrażeń. Szczegóły w konsoli."
  }
};
const undoText = () => UNDO_TXT[game.i18n.lang === "pl" ? "pl" : "en"];

/* The ledger lives in flags of the ATTACK card, which its (player) author may edit, and any player can post a message with forged
   flags. An entry is honoured only when the Damage Taken card it names was written by a GM client (only the GM's own createChatMessage
   records it) and that card's speaker is the entry's actor: a forged entry cannot point Undo at another actor's Health or items. */
function ledgerTrusted(entry) {
  const dm = entry?.damageMsgId ? game.messages.get(entry.damageMsgId) : null;
  return !!dm && dm.author?.isGM === true && !!dm.flavor && isLabel(dm.flavor, DMG_FLAVOR_KEY)
    && typeof entry.actorUuid === "string" && !!entry.actorUuid && dm.speakerActor?.uuid === entry.actorUuid;
}
/* The Health pair of an entry is the author's to edit too: it is honoured only when the GM-written Damage Taken card (flags.dmg, set by the
   GM client in preCreateChatMessage) holds the same pair. Otherwise the entry keeps no Health numbers: Undo removes the card and this
   hit's items and leaves Health alone. -> the entry (a copy when its Health is dropped) */
function ledgerHealth(entry) {
  const dm = entry?.damageMsgId ? game.messages.get(entry.damageMsgId) : null;
  const f = dm ? msgFlag(dm, "dmg") : null;
  if (entry?.healthFrom == null && entry?.healthTo == null) return entry;
  const ok = !!f && dmgNum(f.from) !== null && dmgNum(f.from) === dmgNum(entry.healthFrom) && dmgNum(f.to) === dmgNum(entry.healthTo);
  return ok ? entry : { ...entry, healthFrom: null, healthTo: null };
}

/* the attack message + ledger entry that produced this Damage Taken card (null for old cards, macros, another table) */
function ledgerFor(damageMsgId) {
  if (!damageMsgId) return null;
  for (const m of game.messages) {
    if (!Array.isArray(msgFlag(m, "applied"))) continue;
    const entry = ledgerOf(m).find((e) => e.damageMsgId === damageMsgId && ledgerTrusted(e));
    if (entry) return { attack: m, entry: ledgerHealth(entry) };
  }
  return null;
}

async function ledgerActor(entry) {
  for (const uuid of [entry.actorUuid, entry.tokenUuid]) {
    if (!uuid) continue;
    try {
      const doc = await fromUuid(uuid);
      const actor = doc?.documentName === "Token" ? doc.actor : doc;
      if (actor?.documentName === "Actor") return actor;
    } catch { /* try the next one */ }
  }
  return null;
}

/* Reverts one entry's DATA in this order: Health (asks first when it changed since), items. Returns { name, restore, now } when it is
   settled, or null when the GM chose to keep the current Health (nothing was touched). The card and the ledger are the caller's job. */
async function undoEntry(entry, T) {
  const actor = await ledgerActor(entry);
  const name = actor?.name || entry.name || "?";
  let restore = null;
  let now = null;
  if (actor && entry.healthFrom !== null && entry.healthFrom !== undefined && entry.healthTo !== null && entry.healthTo !== undefined) {
    now = dmgNum(actor.system?.derived?.health?.value);
    if (now === entry.healthTo) restore = entry.healthFrom;
    else if (now !== null && now !== entry.healthFrom) {
      const yes = await foundry.applications.api.DialogV2.confirm({
        window: { title: T.title }, modal: true, rejectClose: false,
        content: `<p>${stuntEsc(T.ask(name, now, entry.healthFrom))}</p>`,
        yes: { label: T.yes }, no: { label: T.no }
      });
      if (!yes) { ui.notifications.info(T.kept(name, now)); return null; }
      restore = entry.healthFrom;
    }
  }
  if (actor && restore !== null) {
    const max = dmgNum(actor.system?.derived?.health?.max);
    await actor.update({ "system.derived.health.value": max && max > 0 ? Math.min(restore, max) : restore });
    HEALTH_SEEN.delete(actor.uuid); HEALTH_SEEN.delete(`id:${actor.id}`);   // this rise is not a hit: it must never explain a later Damage Taken card
  }
  if (actor) {
    /* the item ids come from the attack card, which its author may edit: only an item created together with the GM's Damage Taken card
       (server times, within one apply window) is this hit's item, never an older power or injury a forged id points at */
    const at = Number(game.messages.get(entry.damageMsgId)?._stats?.createdTime);
    const fresh = (item) => { const c = Number(item?._stats?.createdTime); return Number.isFinite(at) && Number.isFinite(c) && Math.abs(c - at) <= APPLY_WINDOW_MS; };
    const ids = [];
    if (entry.conditionItemId && fresh(actor.items.get(entry.conditionItemId))) ids.push(entry.conditionItemId);
    if (entry.injuryItemId && actor.items.get(entry.injuryItemId)?.type === "criticalInjury" && fresh(actor.items.get(entry.injuryItemId))) ids.push(entry.injuryItemId);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  }
  return { name, restore, now };
}

/* The reverse of the card's first display (DOM only, transform / opacity only, ~0.7 s): the cover slides back over the hatched lost part
   (the fill edge travels from "after" to "before"), the readout counts up, the bar pulses once, then the card leaves. Resolves when the
   card is gone from view; resolves at once when there is no visible card (chat tab closed, other window) or under reduced motion. */
const UNDO_FILL_MS = 460, UNDO_PULSE_MS = 160, UNDO_OUT_MS = 240;
function undoCards(msgId) { return [...document.querySelectorAll(`li.chat-message[data-message-id="${msgId}"]`)]; }

function undoPlay(msgId, back) {
  try {
    DMG_STOP.get(msgId)?.();   // a first-display animation still running must not fight this one
    const cards = undoCards(msgId).filter((li) => li.isConnected && !reduced(li) && (typeof li.checkVisibility !== "function" || li.checkVisibility()));
    if (!cards.length) return Promise.resolve();
    return Promise.all(cards.map((li) => new Promise((resolve) => {
      const win = li.ownerDocument.defaultView;
      const hp = li.querySelector(".isp-dmg-hp");
      const toEl = hp?.querySelector(".isp-hp-to");
      const timers = [];
      let raf = 0, over = false;
      const end = () => { if (over) return; over = true; win.cancelAnimationFrame(raf); timers.forEach(clearTimeout); resolve(); };
      const leave = () => {
        if (!li.isConnected) return end();
        if (toEl && back !== null) toEl.textContent = String(back);
        li.classList.add("isp-dmg-out");
        timers.push(setTimeout(end, UNDO_OUT_MS));
      };
      timers.push(setTimeout(end, 1800));   // never hold the delete hostage
      const after = toEl ? dmgNum(toEl.textContent) : null;
      if (!hp || !hp.isConnected) return leave();
      toEl.dataset.ispWas = toEl.textContent;
      li.classList.remove("isp-dmg-brk");
      hp.classList.remove("isp-dmg-arm", "isp-dmg-play");
      hp.classList.add("isp-dmg-undoing");
      if (toEl && after !== null && back !== null && back > after) {
        const t0 = performance.now();
        const tick = (now) => {
          const p = Math.min(1, (now - t0) / UNDO_FILL_MS);
          toEl.textContent = String(Math.round(after + (back - after) * (1 - Math.pow(1 - p, 3))));
          if (p < 1 && li.isConnected) raf = win.requestAnimationFrame(tick);
        };
        raf = win.requestAnimationFrame(tick);
      }
      timers.push(setTimeout(leave, UNDO_FILL_MS + UNDO_PULSE_MS + 40));
    })));
  } catch (err) { console.warn(`${MODULE_ID} | undo animation`, err); return Promise.resolve(); }
}

/* undo failed after the animation started (the message could not be deleted): put the card back as it was */
function undoReset(msgId) {
  for (const li of undoCards(msgId)) {
    li.classList.remove("isp-dmg-out");
    const hp = li.querySelector(".isp-dmg-hp");
    hp?.classList.remove("isp-dmg-undoing");
    const toEl = hp?.querySelector(".isp-hp-to");
    if (toEl?.dataset.ispWas !== undefined) { toEl.textContent = toEl.dataset.ispWas; delete toEl.dataset.ispWas; }
  }
}

/* Undoes ONE target: attackId = the attack message that holds the ledger, uid = the entry (one Damage Taken card). */
async function runUndo(attackId, uid, btn) {
  if (!game.user.isGM || !attackId || !uid || UNDO_BUSY.has(uid) || UNDONE.has(uid)) return;
  const found = ledgerOf(game.messages.get(attackId)).find((e) => e.uid === uid);
  if (!found || !ledgerTrusted(found)) return;
  const entry = ledgerHealth(found);
  UNDO_BUSY.add(uid);
  const T = undoText();
  const label = btn?.querySelector?.(".isp-undo-t");
  const busy = (on) => {
    if (!btn?.isConnected) return;
    btn.disabled = on;
    if (on) btn.setAttribute("aria-busy", "true"); else btn.removeAttribute("aria-busy");
    if (label) label.textContent = on ? T.busy : T.label;
  };
  busy(true);
  let done = false;
  try {
    const res = await undoEntry(entry, T);
    if (res) {
      const back = dmgNum(entry.healthFrom);
      if (entry.damageMsgId) {
        await undoPlay(entry.damageMsgId, back);
        const taken = game.messages.get(entry.damageMsgId);
        // the card is deleted, not greyed out: an undone hit leaves nothing in the log to misread
        if (taken && isLabel(taken.flavor, DMG_FLAVOR_KEY)) await taken.delete();
      }
      UNDONE.add(uid);   // from here the entry can never be re-added by a late flush
      done = true;
      await ledgerWrite(attackId, async () => {
        const message = game.messages.get(attackId);
        if (!message) return;
        const left = ledgerOf(message).filter((e) => e.uid !== uid);
        if (left.length) await message.update({ flags: { [MODULE_ID]: { applied: left } } });
        else {
          /* nothing left: clear the ledger, also a legacy one (otherwise the fallback would bring the old entries back) */
          /* v14 deprecates the legacy "-=key" deletion syntax: the ForcedDeletion operator where it exists (14), the legacy key on 13 */
          const drop = (scope) => Object.entries(docWrite.del(`flags.${scope}`, "applied"))[0];      // cleanup C6 (IPU-9): the module's one deletion (sync-local.mjs)
          const clear = Object.fromEntries([drop(MODULE_ID)]);
          if (message.flags?.[LEGACY_ID]?.applied !== undefined) { const [k, v] = drop(LEGACY_ID); clear[k] = v; }
          await message.update(clear);
        }
      });
      ui.notifications.info(res.restore !== null && res.now !== null ? T.doneHp(res.name, res.now, res.restore) : T.done(res.name));
    }
  } catch (err) {
    console.warn(`${MODULE_ID} | undo`, err);
    ui.notifications.error(T.fail);
    if (entry.damageMsgId) undoReset(entry.damageMsgId);
  } finally {
    UNDO_BUSY.delete(uid);
    if (!done) busy(false);
  }
}

/* the button, appended after the card's panels (GM only, only for a card that has a ledger entry) */
function undoOnCard(message, li) {
  if (!game.user.isGM || !message?.id || !li?.querySelector) return;
  if (!message.flavor || !isLabel(message.flavor, DMG_FLAVOR_KEY)) return;
  const content = li.querySelector(".message-content");
  if (!content) return;
  const old = content.querySelector(":scope > .isp-dmg-act");
  if (old?.querySelector("[aria-busy]")) return;
  const found = ledgerFor(message.id);
  if (!found || UNDONE.has(found.entry.uid)) { old?.remove(); return; }
  const { attack, entry } = found;
  const sig = [entry.uid, entry.healthFrom, entry.healthTo, entry.injuryItemId, entry.conditionItemId].join("|");
  if (old?.dataset.sig === sig) return;
  old?.remove();

  const T = undoText();
  const actor = message.speakerActor;
  const name = String(entry.name || actor?.name || message.alias || "?");
  const itemName = (id) => (id ? String(actor?.items?.get(id)?.name ?? "") : "");
  const a = dmgNum(entry.healthTo), b = dmgNum(entry.healthFrom);
  const parts = [];
  if (a !== null && b !== null) parts.push(T.tipHp(a, b));
  if (entry.injuryItemId) parts.push(T.tipInjury(itemName(entry.injuryItemId)));
  if (entry.conditionItemId) parts.push(T.tipCond(itemName(entry.conditionItemId)));
  if (!parts.length) parts.push(T.tipPlain);

  const box = document.createElement("div");
  box.className = "isp-dmg-act";
  box.dataset.sig = sig;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "isp-undo";
  btn.setAttribute("aria-label", T.aria(name));
  const sr = document.createElement("span");
  sr.className = "isp-undo-sr";
  sr.id = `isp-undo-${message.id}`;
  sr.textContent = parts.join(" ");
  btn.setAttribute("aria-describedby", sr.id);
  const text = document.createElement("span");
  text.className = "isp-undo-t";
  text.textContent = T.label;
  btn.append(text);
  btn.dataset.tooltipHtml = `<strong>${stuntEsc(T.tipTitle(name))}</strong>${parts.map((p) => `<p>${stuntEsc(p)}</p>`).join("")}`;
  btn.dataset.tooltipClass = "isp-tip";
  btn.dataset.tooltipDirection = "UP";
  btn.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); runUndo(attack.id, entry.uid, btn); });
  box.append(btn, sr);
  content.append(box);
}

/* the tooltip also on keyboard focus (Esc hides it) */
const UNDO_TIP = ".chat-message .isp-undo[data-tooltip-html]";

/* the wiring of the "Damage taken" card: module.js calls this once, where the card's code used to stand (cleanup C7, IPU-25) */
export function installDamageCard() {
  Hooks.on("preUpdateActor", (actor, changes, options) => {
    try {
      if (options?.ipuTactics !== undefined) return;   // tactics spec 1.3 (D96): a write of the tactical executor is no hand-applied damage
      const key = "system.derived.health.value";
      const raw = changes?.[key] ?? foundry.utils.getProperty(changes ?? {}, key);
      const to = dmgNum(raw), from = dmgNum(actor?.system?.derived?.health?.value);
      if (to === null || from === null || to === from) return;
      const max = dmgNum(changes?.["system.derived.health.max"] ?? foundry.utils.getProperty(changes ?? {}, "system.derived.health.max") ?? actor.system.derived.health.max);
      const rec = { from, to, max, t: Date.now() };
      HEALTH_SEEN.set(actor.uuid, rec);
      HEALTH_SEEN.set(`id:${actor.id}`, rec);
    } catch (err) { console.warn(`${MODULE_ID} | damage capture (health)`, err); }
  });

  document.addEventListener("click", (ev) => {
    try {
      const btn = ev.target?.closest?.(".chat-message .dice-buttons.apply-damage button");
      if (!btn) return;
      const id = btn.closest("[data-message-id]")?.dataset?.messageId;
      const roll = id ? game.messages.get(id) : null;
      const actor = roll?.speakerActor ?? null;
      APPLY_SEEN = { name: String(roll?.alias || actor?.name || "").trim(), img: actor?.img || "", id: actor?.uuid || roll?.speaker?.actor || "", t: Date.now() };
    } catch (err) { console.warn(`${MODULE_ID} | damage capture (attacker)`, err); }
  }, true);   // capture phase: runs before the system's own button handler

  Hooks.on("preCreateChatMessage", (message) => {
    try {
      const kind = damageCardKind(message?.flavor);
      if (!kind) return;
      const now = Date.now();
      const dmg = {};
      const actor = message.speakerActor;
      const seen = actor && kind === "hit" ? (HEALTH_SEEN.get(actor.uuid) ?? HEALTH_SEEN.get(`id:${actor.id}`)) : null;   // no damage: no Health change to explain
      if (seen && now - seen.t <= DMG_HEALTH_AT) {
        dmg.from = seen.from; dmg.to = seen.to;
        if (seen.max !== null) dmg.max = seen.max;
        HEALTH_SEEN.delete(actor.uuid); HEALTH_SEEN.delete(`id:${actor.id}`);   // one change explains one card
      }
      // the click must be older than the Health change it caused, or it belongs to another attack
      if (APPLY_SEEN && now - APPLY_SEEN.t <= DMG_CLICK_AT && (!seen || seen.t >= APPLY_SEEN.t - 50) && APPLY_SEEN.name) {
        dmg.attacker = { name: APPLY_SEEN.name, img: APPLY_SEEN.img, id: APPLY_SEEN.id };   // kept for the next target when several are selected
      }
      if (Object.keys(dmg).length) message.updateSource({ flags: { [MODULE_ID]: { dmg } } });
    } catch (err) { console.warn(`${MODULE_ID} | damage capture (message)`, err); }
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    try { damageCard(message, html); } catch (err) { console.warn(`${MODULE_ID} | damage card`, err); }
  });
}

/* the wiring of the undo ledger: module.js calls this once, where the ledger's code used to stand (cleanup C7, IPU-25) */
export function installDamageUndo() {
  document.addEventListener("click", (ev) => {
    try {
      const btn = ev.target?.closest?.('.chat-message .dice-buttons.apply-damage button[data-action="applyTargetDamage"]');
      const id = btn?.closest("[data-message-id]")?.dataset?.messageId;
      if (id) openApplyWindow(id);
    } catch (err) { console.warn(`${MODULE_ID} | undo ledger (click)`, err); }
  }, true);   // capture phase: the selection is read before the system's handler runs

  Hooks.on("preUpdateActor", (actor, changes, options) => {
    try {
      if (!APPLY_OPEN.length || options?.ipuTactics !== undefined) return;   // tactics spec 1.3 (D96)
      const key = "system.derived.health.value";
      const to = dmgNum(changes?.[key] ?? foundry.utils.getProperty(changes ?? {}, key));
      const from = dmgNum(actor?.system?.derived?.health?.value);
      /* bughunt 9: a target already at 0 gets a write 0 -> 0 (the hook fires before the empty diff is dropped), and the system still rolls
         a critical injury and posts the card: that hit is undone too. Damage got past the armor when it would take 1 Health to 0 */
      const down = from === 0 && to === 0;
      if (to === null || from === null || (to >= from && !down)) return;
      const hit = applySlot(actor.uuid, (w, s) => {
        if (s.healthTo !== null) return false;
        const expected = expectedHealth(w.snap, actor, down ? 1 : from);
        return expected !== null && expected === to;
      });
      if (!hit) return;
      Object.assign(hit.s, { healthFrom: from, healthTo: to, t: Date.now() });
      touchApply(hit.w);
    } catch (err) { console.warn(`${MODULE_ID} | undo ledger (health)`, err); }
  });

  Hooks.on("createItem", (item, options) => {
    try {
      if (!APPLY_OPEN.length || options?.ipuTactics !== undefined) return;   // tactics spec 1.3 (D96)
      const actor = item.parent;
      if (!actor || actor.documentName !== "Actor") return;
      const injury = item.type === "criticalInjury";
      const hit = applySlot(actor.uuid, (w, s) => (injury ? s.healthTo === 0 && !s.injuryItemId : !s.conditionItemId && conditionMatches(item, w.snap.cond)));
      if (!hit) return;
      if (injury) hit.s.injuryItemId = item.id; else hit.s.conditionItemId = item.id;
      touchApply(hit.w);
    } catch (err) { console.warn(`${MODULE_ID} | undo ledger (item)`, err); }
  });

  Hooks.on("createChatMessage", (message) => {
    try {
      if (!APPLY_OPEN.length || message?.author?.id !== game.user.id) return;
      if (!message.flavor || !isLabel(message.flavor, DMG_FLAVOR_KEY)) return;
      const actor = message.speakerActor;
      if (!actor) return;
      const hit = applySlot(actor.uuid, (w, s) => s.healthTo !== null && !s.damageMsgId);
      if (!hit) return;
      hit.s.damageMsgId = message.id;
      touchApply(hit.w);
      // every target answered: close soon (a target with 0 damage never answers; then the time limit closes the window)
      if (hit.w.slots.every((s) => s.damageMsgId)) { clearTimeout(hit.w.timer); hit.w.timer = setTimeout(() => closeApplyWindow(hit.w), APPLY_GRACE_MS); }
    } catch (err) { console.warn(`${MODULE_ID} | undo ledger (message)`, err); }
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    try { undoOnCard(message, html.matches?.(".chat-message") ? html : html.querySelector?.(".chat-message")); } catch (err) { console.warn(`${MODULE_ID} | undo button`, err); }
  });
  /* the ledger is written ~0.5 s after the card appears: put the button on cards that are already on screen (every GM client) */
  Hooks.on("updateChatMessage", (message) => {
    try {
      if (!game.user.isGM || !Array.isArray(msgFlag(message, "applied"))) return;
      for (const e of ledgerOf(message)) {
        if (!e.damageMsgId) continue;
        const taken = game.messages.get(e.damageMsgId);
        if (taken) for (const li of undoCards(e.damageMsgId)) undoOnCard(taken, li);
      }
    } catch (err) { console.warn(`${MODULE_ID} | undo button (refresh)`, err); }
  });

  document.addEventListener("focusin", (ev) => {
    const b = ev.target?.closest?.(UNDO_TIP);
    if (b && game.tooltip?.activate) game.tooltip.activate(b, { html: b.dataset.tooltipHtml, direction: "UP", cssClass: "isp-tip" });
  });
  document.addEventListener("focusout", (ev) => { if (ev.target?.closest?.(UNDO_TIP)) game.tooltip?.deactivate?.(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && ev.target?.closest?.(UNDO_TIP)) game.tooltip?.deactivate?.(); });

  /* handle for tests from the console: game.modules.get("invincible-plus-ultra").api */
  Hooks.once("ready", () => {
    const mod = game.modules.get(MODULE_ID);
    if (mod) mod.api = { ...(mod.api ?? {}), openApplyWindow, closeApplyWindow, flushApplyWindow, runUndo, ledgerOf, ledgerFor, windows: APPLY_OPEN };
  });
}
