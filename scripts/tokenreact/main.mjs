/* LTOK: TOKEN REACTIONS, the Foundry half. When a character's Health or Resolve changes, its token answers on the map in comic lettering
   (the shared engine, scripts/letters/, space "world": it sits at the token in scene units, so it reads at any zoom, and follows it).
   Started from scripts/module.js by a guarded dynamic import, like the token halo. What is said and how is pure.mjs; here:
     - every client keeps the last Health / Resolve it saw per token on the viewed scene (canvasReady, createToken) and compares on
       updateActor / updateToken (a synthetic actor's delta): so a change by a roll, by the tactical engine or by hand on the sheet is
       seen the same way, on every seat, with no message sent;
     - what the table was told in public joins the change before it plays: the tactical fight's public events (damage, broken) and the
       system's "Damage Taken" card. A seat that may not read the character gets only that (pure.audience);
     - a pushed roll's stress is "spent" (the roll's splash already shows the number), stress from an attack is "stress"; only a roll
       whose stress the character chose counts (pushed, a stress cost; the push's deleted card is its first sign);
     - FXLT: one reaction per token per moment (Health and Resolve together), sized by how bad it is, placed on the free side of its
       token and kept inside the view (the interface and the director's letterbox cut it), numbers in one fixed legible hand beside the
       word, after it has landed, following the token; the seed is the server's stamp of the change, never the values;
     - one moment: changes are gathered for a short while (an area attack, fire at a round start come as one crowd, pure.stage), then
       wait for the 3D dice of a roll in flight (tactics/ui/dicegate.mjs) and the action camera's blow (moment.mjs), as the numbers over
       tokens always did; in a tactical fight these reactions take the numbers' place (owner.mjs).
   Never over a token this user does not see (hidden, out of sight, another scene). Every hook body is guarded: nothing here may throw. */
import { setting, atPhase } from "../sync-local.mjs";
import * as P from "./pure.mjs";
import * as RG from "../impact-rungs.mjs";      // IMPCALL2: the second beat of one event (beatFrames)
import * as Lay from "./layout.mjs";      // CROWDKO: clean places for a moment's lettering
import * as Owner from "./owner.mjs";
import { t } from "./lang.mjs";
import { letters } from "../letters/index.mjs";
import { isLabel } from "../i18n/sys-labels.mjs";
import * as Gate from "../tactics/ui/dicegate.mjs";
import * as Moment from "../moment.mjs";
import * as TokAnim from "../tokenanim/main.mjs";      // TOKANIM: the token's own motion
import { standardRect, panelZones, dockZone, REF_VW, REF_VH } from "../same-picture.mjs";      // SAMEPIC: one picture for the table
import * as Clock from "../shared-clock.mjs";      // SYNC: the table's clock
import * as Dir from "../direct.mjs";      // DIRECT: the lettering goes the way of the blow
import { MOD, warnOnce } from "../util.mjs";
import { SEAT_ONLY_PINS, view, planFrame, inFrame, hiddenRects, tokenRects, vh, planOf, play, directionOf, inkNow, layer, cut, recheck } from "./view.mjs";      // cleanup C7 (IPU-28): view.mjs
export { DESK_ZONE, deskZone } from "./view.mjs";      // cleanup C7 (IPU-28): the old import path keeps these names

const LOG = `${MOD} (token reactions) |`;
export const KEY = { enabled: "tokenReactEnabled", size: "tokenReactSize", layer: "tokenReactLayer", lang: "tokenReactLang" };
export const LAYERS = ["overlay", "weather", "tokens", "ground", "top"];      // the engine's world layers (contract v3 `layer`); overlay = its default
/* SIZEDEAD: the steps are pure SIZE_STEP; the table's size = the step x the lettering's Size (tableSizeOf, below) */
/* the tactical fight's public stream (tactics/store.mjs HOOK and, on the executor, HOOK_GM: the same names, checked by sweep-checks/ltok.mjs) */
const TAC_HOOK = `${MOD}.tactics`, TAC_HOOK_GM = `${MOD}.tacticsGm`;
const DMG_FLAVOR_KEY = "INVINCIBLE.Chat.DamageInfo.DamageTaken";
/* ms a change waits for what joins it. ONE window for every seat (FXLT, review 15: the reader's shorter window split a fast double change
   into two reactions where another seat saw one, with another word). FXLT2 (ADVT2 5: every word came 0.61-0.69 s after its change, the
   blows did not land on the blow): only as long as the other track's update and a crowd's updates take to arrive (tens of ms); a public
   line arriving later still joins the reaction on screen (LATE_MS) */
const QUIET = { change: 160, event: 120, max: 700 };
const PUSH_MS = 9000;      // a Resolve drop this soon after a roll card whose stress the character chose (pushed, a stress cost) is that stress
const CARD_MS = 2500;      // a Damage Taken card this recent joins a Health loss that arrives after it (review 17: order of messages)
const LATE_MS = 1800;      // a Damage Taken card arriving after its reaction started still gives it its number, this long
export const QUEUE_MAX = 2600;    // a lighter reaction waits at most this long for a heavier one on the same token
const SCREEN_WAIT = 650;   // a roll's splash word on screen: the token answers right after it, not on top of it
/* FXI-TOKEN (ADVI 1): the system posts the Damage Taken card AFTER it lowers Health (helpers/rolls.mjs: update, then a critical injury's
   roll and table draw when Health went below 0, then the card). A fall to 0 with no card yet waits this long for it, on every seat alike,
   so the knock-down the table is told about (the card's second paragraph) is in the reaction and its impact, not a plain blow */
const CARD_DOWN_WAIT = 350;
/* FXI-TOKEN (ADVI 8): the roll's splash tells its story first (its result word strikes, its impact plays), then the target answers. The
   splash announces its moments on SPLASH_HOOK (scratchpad letr REQUESTS FXI-TOKEN): { phase: "start" | "land" | "done", id, landAt?,
   impactMs? } (landAt on this page's performance.now clock); a splash that started and has not landed is waited for at most STORY_MAX,
   a landed one until its impact is over plus STORY_BEAT. Without that hook (a splash that does not announce) the old screen check stays */
export const SPLASH_HOOK = `${MOD}.splashMoment`, REACT_HOOK = `${MOD}.tokenReact`;
const STORY_MAX = 2500, STORY_BEAT = 120, STORY_STEP = 40;
/* FIN-CALLERS (seen live: the roll's dice took ~3 s, so a start said with the card had run out before the reaction even began to wait, and
   the target's blow came 0.2-0.4 s BEFORE the roll's word, on each seat at another instant): an announced start counts until it lands, is
   done or goes stale (STORY_STALE); STORY_MAX bounds only this reaction's own wait */
const STORY_STALE = 12000;
/* FIN-CALLERS: the roll's result word is READ before the target answers: the blow lands at least STORY_READ after the word struck (seen
   live: with only the impact's length and the beat the roll's word stood 0.3 s before the target's word and impact took over) */
const STORY_READ = 900;
/* the engine's impact frames play one at a time: the roll's (or the series' last) is let finish, at most this long, before the next blow's */
const IMPACT_WAIT = 600;

export let started = false, engine = null;
/* CALLERS: the running engine (the copy rule's choice, L.build); its impact table feeds the series bounds of pure.mjs (useImpactTable) */
async function runningEngine() {
  if (engine) return engine;
  const L = await letters();
  if (L && !engine) { engine = L; try { P.useImpactTable(L.impact); } catch { /* the vendored numbers stay */ } }
  return engine ?? L;
}
export const seen = new Map();      // token id -> { h, hm, r, rm }
const pending = new Map();   // `${tokenId}|${stat}` -> entry
export const playing = new Map();   // token id -> { hs, sev, t0, span, nums, addNumber, done }
const lastPush = new Map();  // actor id -> ms of its last roll card whose stress was chosen (review 16)
const cards = new Map();     // actor id -> [{ t, taken, broken, key }] recent Damage Taken cards (review 17)
const heard = new Set();
const captioned = new Map();  // token id -> ms until which the map's director captions this token's damage (number included)
const streaks = new Map();    // token id -> { seed, n, t } the blows of one series (pure STREAK): the first blow's seed and the step
const inflight = new Map();   // token id -> [entry] gathered and waiting (dice, camera, the splash's story) to be lettered (FXI-TOKEN, ADVI 1)
const story = new Map();      // splash id -> { t, landAt, endAt } the roll splashes announced on SPLASH_HOOK (ADVI 8)
let storyHeard = false;
const struck = new Map();     // IMPCALL2: token id -> { step, until } a roll's impact landed on it (the splash's landing: targets + the table's step)
let timer = 0;

export const get = (key, fallback) => setting(key, fallback);      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)
const enabled = () => get(KEY.enabled, true) !== false;
/* the language of the sound words: ONE for the world, chosen by the GM (FXLT2, ADVT2 2: each client lettered its own interface language,
   so the GM saw "TRRACH!" where the player saw "WHAMMM!" for one blow, and the different widths stood on different sides) */
const LANGS = ["en", "pl"];
const worldLang = () => { const v = get(KEY.lang, "en"); return LANGS.includes(v) ? v : "en"; };
export const once = warnOnce(LOG, "a failure here never affects the canvas:");
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.round(Number(v)) : null);

function read(actor) {
  const d = actor?.system?.derived;
  if (!d) return null;
  return { h: num(d.health?.value), hm: num(d.health?.max), r: num(d.resolve?.value), rm: num(d.resolve?.max) };
}
function remember(tok) { try { const v = read(tok?.actor); if (v && tok?.id) seen.set(tok.id, v); } catch (e) { once(e); } }
function rememberAll() { seen.clear(); try { for (const tok of canvas?.tokens?.placeables ?? []) remember(tok); } catch (e) { once(e); } }

/* ---------- what a seat may be shown ---------- */
export function seatOf(tok) {
  const user = game.user, doc = tok?.document, actor = tok?.actor;
  const staff = !!user?.isGM;
  let visible = false;
  try { visible = !!tok && tok.scene?.id === canvas.scene?.id && (tok.isVisible ?? tok.visible) !== false && (staff || doc?.hidden !== true); } catch { visible = false; }
  let observer = false, playerHero = false;
  try { observer = !!actor?.testUserPermission?.(user, "OBSERVER"); playerHero = actor?.hasPlayerOwner === true; } catch { /* stays false */ }
  return { visible, staff, challenge: actor?.type === "challenge", reader: P.mayRead({ gm: staff, type: actor?.type, playerHero, observer }) };
}

/* ---------- gathering ---------- */
/* CALLER5 (IMPCALL2's real fight, lane 5: a knock-down by the fight's own damage wrote TWO words 17 ms apart, KA-THOOM! then the series'
   bigger KA-THOOOM!!, and the player got THROOMF! / KA-THROOOMF!!): the fight tells a knock-down in parts (the actor's update, its "damage"
   event, its "broken" event a few hundred ms later); a part that came after the moment had been gathered opened a SECOND moment, and both
   waited for the roll's story and struck together, the later one as the next blow of a series, each seeded by its own event key, in the
   order each seat happened to gather them. A part of the SAME blow (`may`: no change yet / no damage yet / the knock-down) that arrives
   while the moment still waits to be lettered (inflight, not built yet) now joins that moment; anything else is a new blow, as before. */
export function entry(tok, stat, may = null) {
  const k = `${tok.id}|${stat}`;
  let e = pending.get(k);
  if (!e && may) { const w = (inflight.get(tok.id) ?? []).find((x) => x.k === k && may(x)); if (w) return w; }
  if (!e) { e = { k, tokId: tok.id, actorId: tok.actor?.id ?? null, stat, from: null, to: null, max: null, pub: null, keys: new Set(), evKeys: [], cause: null, opened: Date.now(), due: 0, seed: "" }; pending.set(k, e); }
  return e;
}
const isPending = (e) => pending.get(e?.k) === e;
/* the server's stamp of the change: the same on every seat (the seed, review 15 / 18). FXLT2 (ADVT2 3: every unlinked token said one word
   with one tilt and one motion forever): an unlinked token's change is written to the TOKEN (its delta), and its synthetic actor keeps the
   base actor's stamp; the newest of the actor's, the token's and the delta's stamps is the change's */
const stampOf = (tok, options = null) => {
  /* FIN-CALLERS (seen live on lane 5, v14): an unlinked token's change touches neither the token's nor its delta's stamp, so every blow of a
     Mauler kept one seed and one word for good (WHAM!, WHAM!, WHAM!); the update's own server time (options.modifiedTime, the same on every
     seat) is the change's stamp when the hook carries it */
  if (Number.isFinite(Number(options?.modifiedTime)) && options.modifiedTime) return Number(options.modifiedTime);
  const all = [tok?.actor?._stats?.modifiedTime, tok?.document?._stats?.modifiedTime, tok?.document?.delta?._stats?.modifiedTime].filter((v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)));
  return all.length ? Math.max(...all.map(Number)) : "";
};
function arm(e, ms) {
  e.due = Math.min(e.opened + QUIET.max, Math.max(e.due, Date.now() + ms));
  clearTimeout(timer);
  /* ONE MOMENT: everything pending plays together once the last change has had its quiet time (a crowd of updates arrives over a few
     dozen ms), but never later than QUIET.max after the first one */
  const list = [...pending.values()];
  const next = Math.min(Math.min(...list.map((x) => x.opened)) + QUIET.max, Math.max(...list.map((x) => x.due)));
  timer = setTimeout(flush, Math.max(20, next - Date.now()));
}
function changed(tok, options) {
  try {
    if (!tok?.id || !started) return;
    const was = seen.get(tok.id), now = read(tok.actor);
    if (!now) return;
    seen.set(tok.id, now);
    if (!was || !enabled()) return;
    for (const [stat, a, b, m] of [["health", was.h, now.h, now.hm], ["resolve", was.r, now.r, now.rm]]) {
      if (a === null || b === null || a === b) continue;
      const e = entry(tok, stat, (x) => x.from === null);      // CALLER5: the update of a blow whose event opened the moment joins it
      if (e.from === null) e.from = a;
      e.to = b; e.max = m;
      if (!e.evSeed) e.seed = P.seedOf(tok.id, stat, stampOf(tok, options));      // a fight's event, when one joined, keeps its own key as the seed
      /* SYNC (ADVX 5): the change's instant on the table's clock (the update's server stamp, the same on every seat; else when it reached
         this seat) and how long the table gathers after it (a fall to 0 waits for its card: decided from the change, not from whether this
         seat already holds the card) */
      shared(e, srvStamp(options),
        stat === "health" && b < a && b <= 0 && !options?.ipuTactics && !e.tactics && !e.pub?.broken ? CARD_DOWN_WAIT : QUIET.change);
      if (stat === "resolve" && b < a && Date.now() - (lastPush.get(tok.actor?.id) ?? -1e9) < PUSH_MS && !options?.ipuTactics) e.cause = "push";
      if (options?.ipuTactics) e.tactics = true;
      /* a Damage Taken card that came BEFORE this loss joins it (review 17); one card per loss (FXI-TOKEN, ADVI 1) */
      if (stat === "health" && b < a && !e.card) for (const c of cards.get(tok.actor?.id) ?? []) if (Date.now() - c.t < CARD_MS && !c.used?.has(tok.id)) { (c.used ??= new Set()).add(tok.id); join(e, c); break; }
      /* a fall to 0 outside a fight's events: its card (with the critical injury) is still to come; wait for it (CARD_DOWN_WAIT) */
      const waitCard = stat === "health" && b < a && b <= 0 && !e.card && !e.tactics && !e.pub?.broken;
      if (isPending(e)) arm(e, waitCard ? CARD_DOWN_WAIT : QUIET.change);
    }
  } catch (err) { once(err); }
}
function join(e, add) {
  if (add.key && e.keys.has(add.key)) return;
  if (add.key) e.keys.add(add.key);
  if (add.isCard) e.card = add.key;      // FXI-TOKEN (ADVI 1): this loss has its card; another card is another loss's
  e.pub ={ taken: (e.pub?.taken ?? 0) + (add.taken ?? 0), toStress: e.stat === "resolve", broken: !!(e.pub?.broken || add.broken) };
}
function told(tok, stat, add) {
  /* CALLER5: the knock-down ("broken") of a blow, or the damage event of a blow whose update opened the moment, joins the moment still
     waiting to be lettered */
  const e = entry(tok, stat, add.isCard ? null : add.broken ? () => true : (x) => !x.hasDmg);
  join(e, add);
  if (!add.isCard && Number(add.taken) > 0) e.hasDmg = true;
  /* an event of the fight is the same on every seat: its key is the seed (no values in it). A card is not (FXI-TOKEN, ADVI 1): it may meet
     its loss while gathered on one seat and later on another, so the seed stays the change's stamp, the same everywhere.
     CALLER5: a moment of several events (damage + broken) is seeded by the SMALLEST of their keys, not by whichever reached this seat first
     (the player heard "broken" first and lettered another word than the GM) */
  if (add.key && !add.isCard) { const ks = (e.evKeys ??= []); if (!ks.includes(add.key)) ks.push(add.key); e.evSeed = true; e.seed = P.seedOf(tok.id, stat, [...ks].sort()[0]); }
  if (!e.seed) e.seed = P.seedOf(tok.id, stat, stampOf(tok));
  /* WIRE1: who struck (the impact's direction, only when this seat sees him), what the blow was made of, a doubled blow */
  if (add.src) e.src = add.src;
  if (add.dtype) e.dtype = add.dtype;
  if (add.doubled) e.doubled = true;
  /* SYNC: a fight's event on the table's clock (a card does not move the blow). KOSAME: the stamp of the fight's state write that carried it
     (the same on every seat; the event's key starts with its combat's id), else this seat's arrival */
  if (!add.isCard) { const srv = add.key ? eventStamp(String(add.key).split("|")[0]) : null; shared(e, Number.isFinite(srv) ? srv : Clock.serverNow(), QUIET.event); }
  if (isPending(e)) arm(e, QUIET.event);
}
/* SYNC (ADVX 5: token-hit impact frames ran about two film frames apart either way): the blow's instant was "this seat's now + HIT_LEAD"
   once its gathering timer fired, so it moved with each seat's delivery, timer lateness and busy frames. Now it is the table's: the latest
   change's server instant + the table's gathering time + HIT_LEAD + SHARED_SLACK (room for the delivery and the timer), on the shared clock
   (shared-clock.mjs). A seat that gets there later still strikes then, if it can (land()). */
export const SHARED_SLACK = 60, MIN_PREP = 40, LATE_MAX = 250;
/* the update's server stamp (options.modifiedTime: the server's EPOCH ms; the table's clock counts from the server's start) on the table's
   clock (shared-clock epochToServer, learnt from the stamps this seat hears) when it is a sane one (within 10 s); else this seat's arrival */
function srvStamp(options) {
  const now = Clock.serverNow(), t = Number(options?.modifiedTime);
  if (Number.isFinite(t)) Clock.noteEpoch(t, now);
  const s = Number.isFinite(t) ? Clock.epochToServer(t) : null;
  return Number.isFinite(s) && Math.abs(s - now) < 10000 ? Math.min(s, now) : now;
}
export function shared(e, srv, hold) {
  if (!Number.isFinite(srv)) return;
  const due = srv + Math.max(0, hold || 0);
  e.due0 = Math.max(e.due0 ?? 0, due);
}
export function sharedHit(ready, now, toPage, hitLead) {
  const dues = (ready ?? []).map((e) => e?.due0).filter(Number.isFinite);
  if (!dues.length) return null;
  return toPage(Math.max(...dues) + hitLead + SHARED_SLACK);
}
/* WIRE1: the attacker of a fight's damage: the last public attack roll of that fight (its `who`), for ATTACK_MS */
const ATTACK_MS = 30000;
const attacks = new Map();   // combat id -> { who (combatant id), t }
function attackerOf(ev) {
  const a = attacks.get(ev.combat);
  if (!a || Date.now() - a.t > ATTACK_MS || ev.source === "hazard") return null;
  try { return game.combats?.get(ev.combat)?.combatants?.get(a.who)?.token?.object?.id ?? null; } catch { return null; }
}
/* a roll whose stress the character chose: a Resolve drop of its actor now or in the next moments is "spent" (review 16) */
function markPush(actor) {
  if (!actor?.id) return;
  lastPush.set(actor.id, Date.now());
  for (const e of pending.values()) if (e.actorId === actor.id && e.stat === "resolve" && !e.tactics && e.to !== null && e.from !== null && e.to < e.from) e.cause = "push";
}

/* KOSAME (seen live, two seats, a real fight: the event's instant was each seat's own arrival, a few to some tens of ms apart, and more on a
   far server): the GM's executor writes the fight's state (an update of the Combat, its server stamp the same on every seat) and only then
   publishes the events of that step, so on every seat the write is heard first (GM 0-1 ms, player 3-19 ms before the event). An event is
   anchored on the latest write of its fight heard within EVENT_STAMP_MS; else (no write heard, an old one) on its arrival, as before */
const fightStamps = new Map();   // combat id -> { srv (the write's server stamp on the table's clock), at (when this seat heard it) }
function noteFight(combat, changes, options) {
  if (!combat?.id || !changes?.flags) return;
  fightStamps.set(combat.id, { srv: srvStamp(options), at: Clock.serverNow() });
  if (fightStamps.size > 20) fightStamps.delete(fightStamps.keys().next().value);
}
function eventStamp(combatId) { return P.eventAnchor(fightStamps.get(combatId), Clock.serverNow()); }

/* the tactical fight's public events: damage (taken, toStress) and broken */
function onEvent(ev) {
  try {
    if (!started || !ev || typeof ev !== "object" || !ev.combat) return;
    if (ev.type === "roll" && ev.key === "attack" && typeof ev.who === "string") { attacks.set(ev.combat, { who: ev.who, t: Date.now() }); if (attacks.size > 50) attacks.delete(attacks.keys().next().value); return; }
    if (!["damage", "broken"].includes(ev.type)) return;
    const target = typeof ev.target === "string" ? ev.target : ev.target?.combatant;
    const key = `${ev.combat}|${ev.fight ?? ""}|${ev.seq ?? ""}|${ev.type}|${target ?? ""}`;
    if (!target || heard.has(key)) return;
    if (heard.size > 600) heard.clear();
    heard.add(key);
    const tok = game.combats?.get(ev.combat)?.combatants?.get(target)?.token?.object ?? null;
    if (!tok || !enabled()) return;
    /* DIRECT2 (seen live in a real fight: a minion group knocked out by Omni-Man's slugfest lettered its "broken" word with no way, and
       that heavier word took the damage word's place): a knock-down by an attack keeps its attacker, like the damage */
    const src = attackerOf(ev);
    if (ev.type === "broken") told(tok, "health", { broken: true, key, ...(src && src !== tok.id ? { src } : {}) });
    else if (Number.isFinite(ev.taken) && ev.taken > 0) {
      told(tok, ev.toStress ? "resolve" : "health", { taken: Math.trunc(ev.taken), key, ...(src && src !== tok.id ? { src } : {}), ...(typeof ev.dtype === "string" ? { dtype: ev.dtype } : {}), ...(ev.doubled === true ? { doubled: true } : {}) });
    }
  } catch (err) { once(err); }
}
/* the system's "Damage Taken" card (the public line of a hit outside a tactical fight); any other roll card marks the speaker's roll */
function onMessage(message) {
  try {
    if (!started) return;
    const actor = message?.speakerActor;
    if (!actor) return;
    if (message.flavor && isLabel(message.flavor, DMG_FLAVOR_KEY)) {
      const line = P.damageLine(message.content);
      if (!line || !enabled()) return;
      const card = { t: Date.now(), taken: line.taken, broken: line.broken, key: message.id, isCard: true };
      /* whichever comes first, the card or the loss, they meet (review 17): a pending loss takes it now; a loss still to come finds it in
         `cards`; a reaction already on screen without a number gets the told number late.
         FXI-TOKEN (ADVI 1: the second card of a series arrived while the FIRST blow's reaction stood, was handed to it and swallowed, and
         its own loss came without it: the GM saw "-4" and a plain blow's impact, the player no number; the third blow's knock-down card met
         its loss on one seat only): a card belongs to ONE loss of its token that has no card yet: the one gathered, the one waiting to be
         lettered (dice, camera, the splash's story: it is lettered with the card then), or the one on screen, in that order; a reaction
         that already had its card never takes another; with none of them the card waits for its loss (a card posted before its update) */
      const list = (cards.get(actor.id) ?? []).filter((c) => Date.now() - c.t < CARD_MS);
      list.push(card); cards.set(actor.id, list);
      const isLoss = (e) => e && e.stat === "health" && !e.card && e.from !== null && e.to !== null && e.to < e.from;
      const use = (tok) => (card.used ??= new Set()).add(tok.id);
      for (const tok of actor.getActiveTokens?.() ?? []) {
        if (card.used?.has(tok.id)) continue;
        if (isLoss(pending.get(`${tok.id}|health`))) { use(tok); told(tok, "health", card); continue; }
        const fe = (inflight.get(tok.id) ?? []).find(isLoss);
        if (fe) { use(tok); join(fe, card); continue; }
        const pe = playing.get(tok.id);
        if (pe?.addNumber && pe.loss && !pe.card && Date.now() - pe.t0 < LATE_MS && line.taken > 0) { use(tok); pe.card = card.key; pe.addNumber("health", "-", line.taken); }
      }
      return;
    }
    if (message.rolls?.some?.((r) => P.choseStress(r))) markPush(actor);
  } catch (err) { once(err); }
}
/* the push button deletes the pushable card, lowers Resolve, then posts the pushed one: the deletion is the first sign (review 16) */
function onDeleteMessage(message) {
  try { if (started && message?.speakerActor && message.rolls?.some?.((r) => r?.pushable === true)) markPush(message.speakerActor); } catch (err) { once(err); }
}

/* the map's director (moinen-maps, hook "moinenMapsDirector") turns the Damage Taken card into a shot with its own caption ("-4 Health")
   on the clients that play it: there the token's word stays and its Health number goes (one change is said once). A shot that starts
   AFTER the word also takes the number down (review 7) */
const DIRECTOR_MS = 5000, DIRECTOR_TAIL = 1200;
function onDirector(kind, data) {
  try {
    if (data?.shot?.kind !== "damage") return;
    const ids = (data.shot.tokens ?? []).map(String);
    if (kind === "shot") for (const id of ids) { captioned.set(id, Date.now() + DIRECTOR_MS); playing.get(id)?.dropNumbers?.("health"); }
    else if (kind === "end") for (const id of ids) captioned.set(id, Date.now() + DIRECTOR_TAIL);
  } catch (err) { once(err); }
}
export const isCaptioned = (id) => Date.now() < (captioned.get(id) ?? 0);

/* ---------- playing ---------- */
export function reduced() {
  try { if (globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return true; } catch { /* no media query */ }
  try { return canvas?.performance?.mode === CONST.CANVAS_PERFORMANCE_MODES.LOW; } catch { return false; }
}
function flush() {
  try {
    const ready = [...pending.values()];
    pending.clear();
    if (!ready.length || !enabled() || !canvas?.ready) return;
    /* FXI-TOKEN (ADVI 1): what is lettered is decided once every wait is over (build, in land): a card arriving meanwhile still joins */
    const ents = new Map();
    for (const e of ready) { const l = ents.get(e.tokId) ?? []; l.push(e); ents.set(e.tokId, l); }
    for (const [id, l] of ents) inflight.set(id, [...(inflight.get(id) ?? []), ...l]);
    const all = [...ents.keys()];
    warmFigures(ready);
    Gate.after(() => land(all, ready));
  } catch (err) { once(err); }
}
/* CALLER5 (engine 1.9.23 `I.warm`): the figures of the moment's cut (the struck tokens, their attackers) are worked out while the moment
   waits for its dice and the roll's story, never in a frame of the cut; only tokens this seat sees (the engine never reads a hidden one) */
function warmFigures(ready) {
  runningEngine().then((L) => {
    const I = L?.impact;
    if (typeof I?.warm !== "function") return;
    const ids = new Set();
    for (const e of ready ?? []) { if (e?.tokId) ids.add(e.tokId); if (e?.src) ids.add(e.src); }
    const list = [...ids].map((id) => canvas?.tokens?.get?.(id)).filter((t) => t && !t.destroyed && seatOf(t).visible && t.document?.hidden !== true);
    if (list.length) I.warm(list);
  }).catch((err) => once(err));
}
/* the reactions of one moment from its gathered changes, as this seat may be shown them */
function build(ready) {
  try {
    const lang = worldLang();
    /* one moment: every token's changes become ONE reaction (review 4: Health and Resolve of one token in one moment) */
    const byTok = new Map();
    for (const e of ready) {
      const tok = canvas.tokens?.get(e.tokId);
      if (!tok) continue;
      /* IMPCALL2 (ADVI2 4): a challenge is never struck: its rating's fall is progress, its time at 0 its failure (pure challengeOf) */
      const isCh = tok.actor?.type === "challenge";
      const c = isCh
        ? P.challengeOf({ stat: e.stat, from: e.from, to: e.to, max: e.max, cr: num(tok.actor?.system?.derived?.health?.value) })
        : P.classify({ stat: e.stat, from: e.from, to: e.to, max: e.max, cause: e.cause }) ?? (e.pub ? P.fromEvent(e.pub, e.stat) : null);
      /* PRIV (owner «nie», 2026-11-14): the reaction (kind, amount, so the word, its size tier, the token's animation, the impact) is the
         SHARED one (pure.shared), the same on every seat that sees the token; only the number is this seat's (pure.audience) */
      const a = P.audience(seatOf(tok), c, e.pub);
      if (!a.show) continue;
      const lk = P.look(a, c, lang, e.seed);
      if (!lk) continue;
      const got = byTok.get(tok.id) ?? { tok, looks: [], seed: e.seed, pub: null };
      got.looks.push(lk);
      /* PRIV (seen live on lane 5: the GM's word stood 14-16 % smaller than the player's, because his group held a number the player's did not
         and so took a smaller fit): the group's room is planned for the numbers a reader's seat letters (`room`), on every seat, so the word
         takes the same side and size everywhere; a seat without the number leaves its place empty */
      try { const rl = P.look(P.audience({ visible: true, staff: true, challenge: tok.actor?.type === "challenge" }, c, e.pub), c, lang, e.seed); if (rl) got.room = [...(got.room ?? []), ...rl.numbers]; } catch (err) { once(err); }
      if (P.SEVERITY[lk.kind] >= Math.max(...got.looks.map((x) => P.SEVERITY[x.kind] ?? 0))) got.seed = e.seed;
      /* a number every seat shows (told in public, or a character whose track is public): the crowd's staging (pure.stage) reads only that,
         so a crowd stages alike on every seat whatever numbers this seat may read */
      if (Number.isFinite(P.audience(P.publicSeat({ type: tok.actor?.type, playerHero: tok.actor?.hasPlayerOwner === true }), c, e.pub).num) && lk.kind !== "spent") got.pubNum = true;
      /* the impact from the shared reaction too (it was from what the table was told, WIRE1 / FXIT-1: a hand-edited enemy blow was a scratch
         under the GM's heavy word; PRIV): every seat that sees the token gets the same kind and strength */
      if (P.IMPACT[a.kind] && (!got.pub || (P.SEVERITY[a.kind] ?? 0) > (P.SEVERITY[got.pub.kind] ?? 0))) got.pub = { kind: a.kind, amt: P.amountOf(a, c), known: true, src: e.src ?? null, dtype: e.dtype ?? null, doubled: !!e.doubled };
      if (e.card) got.card = true;
      if (c && (c.kind === "hit" || c.kind === "heavy" || c.kind === "down")) got.loss = true;
      byTok.set(tok.id, got);
    }
    const items = [];
    for (const { tok, looks, seed, pub, card, loss, pubNum, room } of byTok.values()) {
      const lk = P.combine(looks);
      items.push({ key: tok.id, tok, lk, seed, lang, sev: P.SEVERITY[lk.kind] ?? 0, hasNum: !!pubNum, pub, card: !!card, loss: !!loss, ...(() => { const rs = (room ?? []).slice().sort((a, b) => (a.stat === "health" ? 0 : 1) - (b.stat === "health" ? 0 : 1)); return { room: rs.map((n) => n.text), roomStats: rs.map((n) => n.stat) }; })() });
    }
    return items;
  } catch (err) { once(err); return []; }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* FXI-TOKEN (ADVI 8): the roll's story first. A splash that announced its start and has not landed is waited for (at most STORY_MAX from
   its start); a landed one until its impact is over (STORY_BEAT after). Without announcements: the screen check of before. Then the
   impact frame playing now (the roll's, the series' last blow's) is let finish, at most IMPACT_WAIT */
async function storyWait(L) {
  let until = 0;
  if (storyHeard) {
    /* FIN-CALLERS: the blow lands at the SHARED instant the roll's story ends (its landing is on the splash's common start: the same on every
       seat), not when this seat's polling noticed it: wait for an open story to land (at most STORY_MAX), then until HIT_LEAD before that
       instant; land() puts the blow on it (ADVI 13: one instant on every seat) */
    const t1 = performance.now();
    for (;;) {
      const t = performance.now();
      let open = false;
      until = 0;
      for (const [id, s] of story) {
        if (t - Math.max(s.t, s.landAt ?? 0) > STORY_STALE) { story.delete(id); continue; }
        if (s.landAt == null) { open = true; continue; }
        until = Math.max(until, s.landAt + Math.max((s.impactMs ?? 0) + STORY_BEAT, STORY_READ));
      }
      if (!open || t - t1 >= STORY_MAX) break;
      await wait(STORY_STEP);
    }
    const ahead = until - P.HIT_LEAD - performance.now();
    if (ahead > 0) await wait(ahead);
    if (until) return until;
  } else {
    /* a roll's splash word on screen right now: the token answers just after it */
    const splashing = () => (L.count?.({ space: "screen" }) ?? 0) > 0 || !!document.querySelector("#invincible-splash-layer .ins-stage");      // the engine's screen words, or the roll splash's own layer
    for (let waited = 0; waited < SCREEN_WAIT && splashing(); waited += 60) await wait(60);
  }
  /* IMPCALL: at most the engine's longest impact (1.9.21: 1 s), not the old 600 ms */
  const impWait = Math.max(IMPACT_WAIT, P.impactAfter(L.impact, { ms: Infinity }));
  for (let waited = 0; waited < impWait && L.impact?.busy; waited += STORY_STEP) await wait(STORY_STEP);
  return 0;
}
function onSplash(data) {
  try {
    if (!data || typeof data !== "object" || data.id == null) return;
    storyHeard = true;
    const id = String(data.id);
    if (data.phase === "done") { story.delete(id); return; }
    const s = story.get(id) ?? { t: performance.now(), landAt: null, impactMs: 0 };
    if (data.phase === "start") s.t = performance.now();      // FIN-CALLERS: said again right before it plays (dice, verdict and camera took their time)
    if (data.phase === "land") { s.landAt = Number.isFinite(data.landAt) ? data.landAt : performance.now(); s.impactMs = Math.max(0, Math.min(1000, Number(data.impactMs) || 0));
      /* IMPCALL2 (item 3): the tokens this roll's impact struck, and how strong it was on the table: their damage reaction joins this event */
      if (Array.isArray(data.targets) && Number.isFinite(data.step)) for (const tid of data.targets) {
        if (typeof tid !== "string" || !tid) continue;
        const was = struck.get(tid), until = s.landAt + s.impactMs + P.STRUCK_MS;
        struck.set(tid, { step: Math.max(data.step, was && was.until > performance.now() ? was.step : -1), until: Math.max(until, was?.until ?? 0) });
      }
      if (struck.size > 60) struck.delete(struck.keys().next().value); }
    story.set(id, s);
    if (story.size > 30) story.delete(story.keys().next().value);
  } catch (err) { once(err); }
}
async function land(ids, ready) {
  let items = [];
  try {
    if (Moment.isActive()) await Moment.landing(ids, { wait: 0, cap: 1600 });
    const L = await runningEngine();
    const storyEnd = await storyWait(L);
    unflight(ready);
    items = build(ready);
    if (!items.length) return;
    /* KOSAME: the whole moment is laid out on one view (planFrame: the user's own while the action camera is away), set only while this
       runs synchronously (cleared before every await and before the words are started) */
    const fr = planFrame(items);
    view.frame = fr;
    /* CROWD (ADVX 14: a token under the open sidebar or mostly off the view got no reaction at all): every token this seat sees is lettered;
       one not on this seat's view gets its word at the view's edge nearest to it (follow, pure offPanel) */
    /* the words from the engine's vocabulary (FXLT2, ADVT2 1), a blow of a series one step of one growing sound (ADVT2 5); CROWD (ADVX 6): the
       series' strength (impact, size, the token's motion) is capped by what its blows add up to (pure seriesStep) */
    const vocab = L.vocab?.word ? L.vocab : L.word ? { word: L.word } : null;
    for (const it of items) {
      const st = streakOf(it.tok.id, it.lk.kind, it.seed, it.lk.n, it.lk.amt);
      it.lk.step = st.step; it.streakSeed = st.streakSeed; it.cum = st.cum;
      it.lk.sstep = it.pub ? P.seriesStep(it.pub, st.step, st.cum) : st.step;
      /* DIRECT: a blow with its attacker has a way on the board (documents: the same on every seat); the word grows and leans that way */
      it.dir = directionOf(it);
      const dl = Dir.lookOf(it.dir, it.lk.rotation, Dir.LEAN_REACT);      // DIRECT2: the reaction's harder lean, and the engine's own sideways motions go the blow's way
      if (dl) { it.lk.rotation = dl.rotation; it.lk.from = dl.from; if (dl.dir) it.lk.dirSign = dl.dir; }
    }
    /* CROWD (ADVX 8, 17): the moment as UNITS: a token alone, or a cluster of tokens hit together and standing close on screen (one word for
       the cluster, each member its number); heaviest first, ties by id, so every seat places them in one order */
    const byKey = new Map(items.map((it) => [it.tok.id, it]));
    const units = P.stageUnits(P.crowdUnits(items.map((it) => ({ key: it.tok.id, kind: it.lk.kind, sev: it.sev, amt: it.lk.amt,
      rect: view.ok() ? view.tokRect(it.tok) : null, pub: it.tok.document?.hidden !== true })), { vh: vh() })
      .map((u) => ({ ...u, hasNum: u.keys.some((k) => byKey.get(k)?.hasNum) })));
    const staged = [];      // what is placed and played, in order: per unit its word item (a cluster's own, or the token's), then members
    for (const u of units) {
      const members = u.keys.map((k) => byKey.get(k)).filter(Boolean);
      if (!u.cluster) {
        const it = members[0];
        it.mode = u.mode; it.scale = u.scale; it.delay = u.delay; it.unit = u;
        it.lk.word = it.mode === "full" ? P.wordFor(it.lk, vocab, { lang: it.lang, seed: it.seed, step: P.textStep(it.lk.step, it.lk.sstep), streakSeed: it.streakSeed }) : null;      // CROWD2: one tier over what the series earned
        /* CROWD2: the size is the series' first word's (the shorter word's eye rule must not shrink a lengthened sound: a series never shrinks) */
        if (it.lk.word && it.lk.step > 0) it.lk.sizeWord = P.wordFor(it.lk, vocab, { lang: it.lang, seed: it.seed, step: 0, streakSeed: it.streakSeed }) ?? null;
        if (!it.lk.word && it.mode === "full") it.mode = it.hasNum ? "number" : "none";
        if (it.mode !== "none") staged.push(it);
        continue;
      }
      /* the cluster's word: its kind and amount (pure crowdUnits), seeded by its members, sized up a little with the count */
      const lead = byKey.get(u.lead), seed = P.crowdSeed(members.map((m) => m.seed));
      const lk = P.look({ kind: u.kind, amt: u.amt, num: null }, null, lead.lang, seed);
      const step = Math.max(...members.map((m) => m.lk.step ?? 0)), sstep = Math.max(...members.map((m) => m.lk.sstep ?? 0));
      lk.step = step; lk.sstep = sstep;
      lk.word = u.mode === "full" ? P.wordFor(lk, vocab, { lang: lead.lang, seed, step: P.textStep(step, sstep) }) : null;
      const cl = { key: `crowd:${seed}`, cluster: true, members, tok: lead.tok, lk, seed, lang: lead.lang, sev: u.sev, mode: lk.word ? "full" : "none", scale: u.scale * P.crowdK(members.length),
        delay: u.delay, unit: u, room: [], hasNum: false, pub: null, ids: members.map((m) => m.tok.id) };
      if (cl.mode === "full") staged.push(cl);
      members.forEach((m, i) => { m.mode = m.mode0 = m.lk.numbers?.length || m.room?.length ? "number" : "silent"; m.inCluster = cl; m.scale = u.scale; m.delay = u.delay; m.numDelay = P.NUM_AFTER + i * 50; staged.push(m); });
    }
    /* WIRE1: ONE impact frame per moment, on its worst blow as the table knows it (a crowd is one event: the engine would refuse the rest
       as "busy" anyway); its strength grows with the blow's step in its series, capped by the series' sum (CROWD); in a cluster it lands on
       its heaviest member and the cluster's word carries it */
    let imp = null;
    for (const it of staged) {
      if (it.mode === "none" || it.cluster || !it.pub) continue;
      const spec = P.impactOf(it.pub, it.lk.step, { ...it.pub, cum: it.cum });
      if (spec && (!imp || spec.magnitude > imp.spec.magnitude)) imp = { it, spec };
    }
    /* IMPCALL2 (item 3: a critical that dealt damage played the roll's cut and ~80 ms later the damage's own cut on the same token): a token
       the roll's impact has just struck (struck: the splash's landing, shared data) takes no second cut when its reaction is not stronger
       ("fold"); a stronger one plays as the event's second beat, its own cut without a flash ("beat", impact-rungs beatFrames) */
    const now0 = performance.now();
    for (const [tid, v] of struck) if (v.until < now0) struck.delete(tid);
    const foldAt = (spec, it) => { const f = P.foldOf(spec, it.lk?.step ?? 0, struck.get(it.tok.id) ?? null); return f ?? { how: "own", step: null }; };
    const beat = (spec, it) => { try { const { rung: _r, ...isp } = spec; const pl = L.impact?.plan?.({ ...P.withSeries(isp, it.lk?.step ?? 0), seed: `${it.seed}|impact` }); if (Array.isArray(pl?.frames) && pl.frames.length) return { ...spec, frames: RG.beatFrames(pl.frames) }; } catch (err) { once(err); } return spec; };
    if (imp) {
      const f = foldAt(imp.spec, imp.it);
      imp.step = f.step;
      if (f.how === "fold") { imp.it.folded = true; if (imp.it.inCluster) imp.it.inCluster.folded = true; imp = null; }
      else if (f.how === "beat") imp.spec = beat(imp.spec, imp.it);
    }
    if (imp) {
      const host = imp.it.inCluster && imp.it.inCluster.mode === "full" ? imp.it.inCluster : imp.it;
      host.impact = imp.spec; host.impTok = imp.it.tok; host.impIt = imp.it;
      if (host !== imp.it) imp.it.impHost = host;
      /* IMPCALL (engine 1.9.20/1.9.21: the tokens take part as figures): the other tokens this moment struck join the one impact as `also`
         (their colours turned, their edges lit, following their own reactions). Chosen from SHARED data only (tokens the table's reaction
         names, nobody hides, ordered by id) so every seat makes the same call; the engine draws each only on a seat that may see it.
         IMPCALL2 (item 10: a -1 beside a -8 got the -8's full colour treatment): only the tokens whose own impact is within ALSO_GAP steps of
         the host's join it; a lighter one keeps its word, number and motion, and the heaviest of them its own lower cut after this one */
      const cand = staged.filter((it) => !it.cluster && it.pub && it.tok?.document?.hidden !== true && it !== imp.it)
        .map((it) => { const sp = P.impactOf(it.pub, it.lk.step, { ...it.pub, cum: it.cum }); return sp ? { it, sp, step: P.drawnStep(sp, it.lk.step ?? 0) } : null; }).filter(Boolean);
      const joins = cand.filter((c) => P.alsoJoins(c.step, imp.step));
      host.impAlso = P.alsoOf(joins.map((c) => c.it.tok.id), [imp.it.tok.id, imp.it.pub?.src]);
      const rest = cand.filter((c) => !host.impAlso.includes(c.it.tok.id) && c.it.tok.id !== imp.it.pub?.src && !c.it.inCluster && c.it.mode !== "none")
        .sort((a, b) => b.step - a.step || b.sp.magnitude - a.sp.magnitude || String(a.it.tok.id).localeCompare(String(b.it.tok.id)));
      if (rest.length) {
        const lo = rest[0], f2 = foldAt(lo.sp, lo.it);
        if (f2.how === "fold") lo.it.folded = true;
        else {
          lo.it.impact = f2.how === "beat" ? beat(lo.sp, lo.it) : lo.sp; lo.it.impTok = lo.it.tok; lo.it.impIt = lo.it; lo.it.impSecond = true;
          lo.it.impAlso = P.alsoOf(rest.slice(1).filter((c) => P.alsoJoins(c.step, lo.step)).map((c) => c.it.tok.id), [lo.it.tok.id, lo.it.pub?.src]);
        }
      }
    }
    /* FXI-TOKEN (ADVI 2, 13, 15): ONE instant for the moment's blow, the same on every seat (pure HIT_LEAD): the impact starts on it and every
       word is started so that it strikes on it (play). The other reactions of a crowd strike after the impact (its drawings, at most 500 ms,
       took them over: one token's knock-out frame blacked out six reactions), then one after another (their stagger) */
    /* SYNC: the table's instant (sharedHit) when there is one; this seat can only be later (it never strikes in the past, MIN_PREP) */
    /* CALLERS2 (manual 6a: a seat that reloaded a moment ago may hold a clock ~280 ms off): before the shared instant is put on this page's
       clock, wait for a good clock, at most until the instant itself is near (this seat then strikes with the others, not its error late) */
    view.frame = null;      // KOSAME: no laid-out frame across an await (another moment's words follow the live view meanwhile)
    { const dues = (ready ?? []).map((e) => e?.due0).filter(Number.isFinite);
      if (dues.length && !Clock.good()) await Clock.settle(Math.max(0, Math.max(...dues) + P.HIT_LEAD + SHARED_SLACK - Clock.serverNow() - MIN_PREP - 20)); }
    view.frame = fr;
    const T0s = sharedHit(ready, performance.now(), Clock.toPage, P.HIT_LEAD);
    const T0 = Math.max(Number.isFinite(T0s) ? T0s : performance.now() + P.HIT_LEAD, performance.now() + MIN_PREP, storyEnd || 0);
    let after = 0;
    /* IMPCALL (engine 1.9.21: the strongest impacts are a one-second cut; 1.9.20 stopped at 500 ms): the rest of the crowd strikes after the
       impact's LAST drawing as the engine plans it (the same spec as played: the series' growth too), at most the engine's longest impact */
    try { if (imp && L.impact?.plan) { const { rung: _r, ...isp } = imp.spec; const pl = L.impact.plan({ ...P.withSeries(isp, imp.it.lk?.step ?? 0), seed: `${imp.it.seed}|impact` });
      /* CALLER5: the TABLE's length (a reduced-motion seat plans its still: its crowd struck earlier than the others' did) */
      after = P.impactAfter(L.impact, { ms: RG.tableImpactMs(pl, isp.frames, L.impact) ?? pl?.ms }); } } catch (err) { once(err); }
    const host = imp ? (imp.it.impHost ?? imp.it) : null;
    for (const it of staged) if (!it.inCluster) it.tHit = it === host ? T0 : T0 + (imp ? after + it.delay : it.delay);
    for (const it of staged) if (it.inCluster) it.tHit = it.inCluster.tHit ?? (it.inCluster === host ? T0 : T0 + (imp ? after + it.delay : it.delay));      // a cluster strikes all its members at once
    /* SAMEPIC: shared obstacles (tokens nobody hides, the splash's block, the pins every player may open) vs this seat's own panels and pins
       (only a local guard: fitSame) */
    /* CROWD2 (orchestrator's after-take KA k1: Omni-Man's "-2" above his token and large on the player's seat, left of it and smaller on the
       GM's; CROWD-11): what only ONE seat has (the GM's desk and other own floating panels, a pin only the GM may open) moved that seat's word
       or number (SAMEPIC tier 3), so a number every seat shows stood elsewhere and smaller on one seat. The owner's standard: every seat sees
       the same picture. A pin only the GM may open no longer moves anything on any seat: it hides nothing (a word over a pin is read, the
       pin is under the lettering), and moving the GM's word round it would be the only trace of it. What a seat's own panel really COVERS
       still moves that seat's word or number (fitSame's slide / shrink / refit, follow's push off the panel), exactly as a smaller window
       does: a word nobody can read on that seat is no "same picture" either; a panel beside the spot moves nothing (that was the case
       already). SEAT_ONLY_PINS = true restores the GM's pins as a local guard */
    const pins = view.pins();
    const others = [...tokenRects(new Set(staged.flatMap((it) => it.ids ?? [it.tok.id]))), ...view.blocks(), ...view.zones(), ...pins.shared];
    const mine = [...view.ownPanels(), ...(SEAT_ONLY_PINS ? pins.local : [])];
    const keyOf = (it) => it.key ?? it.tok.id;
    /* CROWD: placed twice when needed: the first pass fits each unit on its own; equal blows then take the smallest of their fits (pure
       sameSize: ADVX 8, a three-target card's equal blows at 1x, 1x and 0.33x) and are placed again at that one size */
    /* CROWDKO (ADVS2 D3, D4): what the standing ink of every word and number must keep clean of. Shared (every seat has it, so every seat
       decides alike): the tokens nobody hides, the pins every player may open, the map's zone badges, the splash's block and the corner
       panels' zones. This seat's own: its floating panels; on the GM's seat, for lettering only the GM's seat shows (a hidden token's word,
       an enemy's number), also the hidden tokens and the pins only the GM may open (nobody else sees that lettering, so moving it there
       changes no other seat's picture) */
    const staff = !!game.user?.isGM, badges = view.badges();
    const fixed = view.ok() ? [...tokenRects(new Set()).map((r) => ({ ...r, kind: "tok" })), ...pins.shared.map((r) => ({ ...r, kind: "pin" })), ...badges.shared.map((r) => ({ ...r, kind: "pin" })),
      ...view.blocks().map((r) => ({ ...r, kind: "panel", map: true })), ...view.zones().map((r) => ({ ...r, kind: "panel" }))] : [];
    const gmOnly = staff && view.ok() ? [...hiddenRects(), ...pins.local.map((r) => ({ ...r, kind: "pin" })), ...badges.local.map((r) => ({ ...r, kind: "pin" }))] : [];
    const ownPanels = view.ok() ? view.ownPanels().map((r) => ({ ...r, kind: "panel" })) : [];
    /* the crowd members whose numbers fold into their crowd's tag (decided on shared data: the same on every seat) */
    let fold = new Set(), wantFold = new Set();
    const applyFold = () => {
      for (const cl of staged.filter((x) => x.cluster)) {
        const inF = cl.members.filter((m) => fold.has(m.tok.id));
        for (const m of cl.members) m.mode = fold.has(m.tok.id) ? "silent" : m.mode0 ?? m.mode;
        const room = Lay.foldTags(inF.flatMap((m) => (m.room ?? []).map((text, j) => ({ text, stat: m.roomStats?.[j] ?? "health" }))));
        const mineT = Lay.foldTags(inF.flatMap((m) => m.lk.numbers ?? []));
        cl.room = room.map((t) => t.text); cl.roomStats = room.map((t) => t.stat); cl.roomOf = room.map((t) => `${t.stat}|${t.of}`);
        /* a seat shows a tag only when it may show every number in it (a player who reads the heroes only would count "-2×3" where the crowd
           took "-2×9"): the same text as every other seat that shows it, or nothing */
        cl.lk.numbers = mineT.filter((t) => room.some((r) => r.of === t.of && r.stat === t.stat && r.n === t.n)).map((t) => {
          const nl = P.numberLook(t.stat, t.of[0] === "+" ? "+" : "-", Number(t.of.slice(1)) || 0, cl.lk.amt);
          return { ...nl, text: t.text, of: `${t.stat}|${t.of}` };
        });
      }
    };
    /* CROWD: placed twice when needed: the first pass fits each unit on its own; equal blows then take the smallest of their fits (pure
       sameSize: ADVX 8, a three-target card's equal blows at 1x, 1x and 0.33x) and are placed again at that one size */
    const place = (kOf = null, allowFold = true) => {
      const placed = [], fits = [], placedS = [], placedL = [];
      wantFold = new Set();
      for (const it of staged) {
        if (it.mode === "none") continue;
        it.plan = null;
        try { it.plan = planOf(L, it); } catch (err) { once(err); it.plan = null; }
        if (!it.plan || it.mode === "silent") continue;
        const ids = new Set(it.ids ?? [it.tok.id]);
        it.plan.blocked = [...others.filter((r) => !ids.has(r.id)), ...placed];
        it.plan.mine = mine;
        /* the next blow of a series lands where the last one stands (ADVT2 5: the third blow of three stood elsewhere), while that side still
           holds the grown word (FXI-TOKEN, ADVI 5: it kept its side and was pushed over its token); a side that is not free is taken smaller
           (pure fitSlot) */
        const pe = it.cluster ? null : playing.get(it.tok.id);
        const was = pe?.plan?.slot ?? pe?.slot;      // the side the last word really took (re-chosen on its drawn box, measure)
        it.plan.keep = it.lk.step > 0 && was && P.FIT_SLOTS.includes(was) ? was : null;
        const kf = kOf?.get(keyOf(it));
        const o = { keep: it.plan.keep, ...(Number.isFinite(kf) ? { ks: [kf] } : {}), ...(it.dir && it.plan.wordOpts ? { toward: it.dir } : {}) };      // DIRECT: the far side first
        let fit = view.ok() ? P.fitSame(it.plan.tokRect, it.plan.box, view.std(it.plan.tokRect), view.safe(), it.plan.blocked, mine, o) : { slot: "above", k: 1, same: true };
        /* CROWDKO: the side search's choice stays when it stands clean; else a clean place is searched (layout.mjs) */
        const dec = view.ok() ? cleanPlace(it, fit, o, kf, { fixed, gmOnly, ownPanels, placedS, placedL, allowFold }) : null;
        if (dec?.fold && allowFold) { wantFold.add(it.tok.id); continue; }
        if (dec?.slot) { fit = { ...fit, slot: dec.slot, k: dec.k, kShared: dec.kS, same: dec.same, moved: dec.moved }; it.plan.nudge = dec.nudge; it.plan.dirty = !dec.clean; it.plan.ck = true; it.plan.ownView = !!dec.ownView; }
        it.plan.same = fit.same; it.plan.moved = fit.moved ?? null;
        if (Array.isArray(globalThis.__samepicFit)) globalThis.__samepicFit.push({ pass: kOf ? "plan2" : "plan", name: it.cluster ? keyOf(it) : it.tok.name, tok: it.plan.tokRect, box: it.plan.box, std: view.std(it.plan.tokRect), real: view.safe(), shared: it.plan.blocked, mine, keep: it.plan.keep, fit, ck: dec ?? null });
        if (fit.k < 0.999) shrink(it.plan, fit.k);
        /* SIZEDEAD: a step under 1 ("small") is drawn, not planned: the group placed at "normal" shrinks by its token (pure stepDrawK) */
        shrink(it.plan, P.stepDrawK(get(KEY.size, "normal")));
        /* SAMEPIC (live, take W: a 1366 x 768 seat's local guard shrank a word to 0.84 on the letter-count estimate, 1059 px wide where the drawn
           word was 618, and the shrink stayed): what this seat's guard took off is given back once the drawn box is known (measure) */
        it.plan.kLoc = fit.same ? 1 : Math.min(1, fit.k / (fit.kShared || fit.k));
        it.plan.slot = fit.slot;
        const c = P.slotPoint(it.plan.slot, it.plan.tokRect, it.plan.box);
        if (dec?.slot) placed.push({ ...dec.rectS, k: P.SLOT_K.word });
        else placed.push({ x: c.x - it.plan.box.w / 2, y: c.y - it.plan.box.h / 2, w: it.plan.box.w, h: it.plan.box.h, k: P.SLOT_K.word });
        if (it.mode === "full" && it.plan.wordOpts) fits.push({ key: keyOf(it), kind: it.lk.kind, amt: it.lk.amt, k: dec?.slot ? dec.kS : fit.kShared ?? fit.k, cluster: !!it.cluster, n: it.members?.length ?? 1 });
      }
      return fits;
    };
    /* CROWDKO: a crowd member's number with no clean place by its token folds into its crowd's tag; the crowd's word then holds the tag, so the
       moment is laid out again (a few rounds at most: each round only adds members) */
    let fits = [];
    for (let round = 0; round < 4; round++) {
      applyFold();
      fits = place();
      const add = [...wantFold].filter((id) => !fold.has(id));
      if (!add.length) break;
      fold = new Set([...fold, ...add]);
    }
    if ([...wantFold].some((id) => !fold.has(id))) { fold = new Set([...fold, ...wantFold]); applyFold(); fits = place(null, false); }
    const same = P.sameSize(fits);
    if (fits.some((f) => same.get(f.key) < f.k - 0.005)) place(same, false);
    const shown = staged.filter((it) => it.plan && it.mode !== "none");
    view.frame = null;      // KOSAME: the words follow the live view
    /* the roll splash (and anything else) may make room for the blow: its instant and its tokens (scratchpad letr REQUESTS FXI-TOKEN) */
    if (shown.length) try { Hooks.callAll(REACT_HOOK, { phase: "hit", at: T0, ids: [...new Set(shown.flatMap((it) => it.ids ?? [it.tok.id]))] }); } catch (err) { once(err); }
    /* a cluster's members (their numbers, their motion) first, its word last: the word's impact keeps the numbers readable (engine `keep`) */
    for (const it of shown) if (!it.cluster) play(L, it);
    for (const it of shown) if (it.cluster) play(L, it);
  } catch (err) { once(err); unflight(ready); }
  finally { view.frame = null; }
}
/* CROWDKO (ADVS2 D3, D4): the side search (pure fitSame) weighs covering against shrinking and always takes SOME side; its choice is now
   judged where the group will really stand (layout.mjs restCentre: follow()'s pushes) against what it must keep clean of. Kept when clean
   (no picture changes where nothing was covered); else a clean place is searched on shared data (the same on every seat); a crowd member's
   number with none asks to fold into its crowd's tag ({ fold: true }); then this seat checks the shared place against its own view, its
   panels and (lettering only the GM's seat shows) what only the GM sees, and searches again here only when it is not clean here.
   -> null (keep the side search's choice) | { fold } | { slot, k, kS, nudge, same, moved, clean, rectS } */
function cleanPlace(it, fit, o, kf, ctx) {
  const plan = it.plan, g = plan?.g;
  if (!g) return null;
  const tr = plan.tokRect, std = view.std(tr), safe = view.safe(), cap = plan.cap || plan.numCap || 1;
  const own = it.cluster ? null : tr;
  /* a crowd's word keeps off every member; a token's word or number off every token but its own (its own ring is `own`) */
  const base = it.cluster ? ctx.fixed : ctx.fixed.filter((q) => !(q.kind === "tok" && q.id === it.tok.id));
  /* lettering only the GM's seat shows: a hidden token's reaction, a crowd member's number no player may read */
  const priv = ctx.gmOnly.length > 0 && !it.cluster && (it.tok.document?.hidden === true || (it.mode === "number" && !it.hasNum));
  const obsS = [...base, ...ctx.placedS];
  const obsL = [...base, ...ctx.placedL, ...ctx.ownPanels, ...(priv ? ctx.gmOnly.filter((q) => q.id !== it.tok.id) : [])];
  const panelsS = [...view.blocks(), ...view.zones()], panelsL = view.panelsCached();
  const eb = P.edgeBox(g, plan.cap || 0, plan.reach) ?? { w: g.w, h: g.h };
  const r = plan.reach, reach = r && plan.cap ? { dx: (g.word?.dx ?? 0) + plan.cap * (r.r - r.l) / 2, dy: (g.word?.dy ?? 0) + plan.cap * (r.d - r.u) / 2, w: plan.cap * (r.l + r.r), h: plan.cap * (r.u + r.d) } : null;
  const sweep = reach ? base.filter((q) => q.kind === "tok") : null;
  const minK = Math.min(1, Lay.CLEAN.minCap / cap);
  const ks = Number.isFinite(kf) ? [kf, ...Lay.CLEAN.ks.filter((k) => k < kf - 1e-6)] : Lay.CLEAN.ks;
  /* a crowd's word may stand by one of its members (layout crowdSpot); its place is then kept as an offset from the crowd's box slot */
  const member = !!it.inCluster && it.mode === "number";      // a crowd member's number stays right by its token (else it folds)
  const mem = it.cluster ? it.members.filter((m) => m.tok && !m.tok.destroyed).map((m) => ({ ...view.tokRect(m.tok), id: m.tok.id })) : [];
  /* REACTPLACE: a place is clean only when it is tied to its token (layout tie: near it, and nearer to it than to any other token); a
     token off the view letters at the view's edge (no tie can hold) */
  const tMax = it.cluster ? Lay.TETHER.crowdMax : Lay.TETHER.max;
  /* (a crowd member's number is held right by its token already: CLEAN.numOuts; between two members it is still that member's) */
  const tieOf = (t, an, sv, sf) => (!member && an.length && P.onView(t, sv) && P.onView(t, sf) ? { anchors: an, max: tMax } : null);
  const anchors = it.cluster ? mem : [{ ...tr, id: it.tok.id }];
  const at = (slot, k, sf, panels, obs, c0 = null, sv = std) => {
    const box = { w: g.w * k, h: g.h * k }, e = { w: eb.w * k, h: eb.h * k }, p0 = c0 ?? P.slotPoint(slot, tr, box);
    const c = Lay.restCentre(p0, tr, box, e, sv, sf, panels), rr = Lay.standAt(c, g, k);
    return { slot, k, c0: p0, c, r: rr, ...Lay.covers(rr, obs, own, sf, false, tieOf(tr, anchors, sv, sf)) };
  };
  const spot = (sf, panels, obs, first, sv = std, far = false) => {
    const a = { tok: tr, own, g, eb, reach, sweep, ks, minK, std: sv, safe: sf, panels, obs, tokPx: plan.tokPx, first, keepSlot: first?.slot ?? null, ...(member ? { outs: far ? Lay.CLEAN.outs : Lay.CLEAN.numOuts, untied: true } : {}) };
    const q = it.cluster ? Lay.crowdSpot(a, mem) : Lay.cleanSpot(a);
    return { ...q, r: Lay.standAt(q.c, g, q.k) };
  };
  const groupAt = (c, k) => ({ x: c.x - g.w * k / 2, y: c.y - g.h * k / 2, w: g.w * k, h: g.h * k });
  const nudgeOf = (q) => { const p = P.slotPoint(q.slot, tr, { w: g.w * q.k, h: g.h * q.k }); return Math.hypot(q.c0.x - p.x, q.c0.y - p.y) < 0.5 ? null : { x: q.c0.x - p.x, y: q.c0.y - p.y }; };
  /* REACTPLACE (seen live, lane 20, both seats: a 568 px Resolve word was laid out to the LEFT of its token on the centred frame, where the
     token stands in the middle of the view; on the live view the token stood 88 px further left, so follow() pushed the word back into the
     view: it began at the tool column and its "-10" lay on its own token; a seat on another view drew the same word by another hero). The
     moment is laid out on a view every seat shares (KOSAME); the place it gives is now also judged where THIS seat will really draw it
     (its live view: the tokens' real places, the view's real edges), while that view is the user's own (the action camera is not away:
     its shot is no user's view and is gone in a moment). Kept when it stands clean and tied there (the same picture on every seat with
     room for it); else the nearest clean, tied place on this view, on the table's side while it can (never bigger than the table's). */
  const onLive = (dec) => {
    try {
      /* (a place that is not clean on the shared view either stays: a second search here would only make the seats differ) */
      if (!view.frame || dec?.fold || (dec && !dec.clean)) return dec;
      let home = null;
      try { const mm = game.modules?.get?.("moinen-maps"); home = mm?.active ? P.cleanFrame(mm.api?.directorStage?.status?.()?.home) : null; } catch { home = null; }
      if (home) return dec;
      const cur = dec?.slot ? { slot: dec.slot, k: dec.k, nudge: dec.nudge ?? null } : { slot: fit.slot, k: fit.k, nudge: null };
      if (!P.SLOTS.includes(cur.slot)) return dec;
      const z = view.zoom();
      const V = inFrame(null, () => { const t = plan.rect ? plan.rect() : view.tokRect(it.tok), sf = view.safe(); return { tr: t, safe: sf, std: dec?.ownView ? sf : view.std(t), z: view.zoom() }; });
      if (!V.tr || Math.abs(V.z / z - 1) > 0.02) return dec;
      const d = { x: V.tr.x - tr.x, y: V.tr.y - tr.y };
      if (Math.hypot(d.x, d.y) < 1) return dec;
      /* what stands on the map moves with the view; this seat's panels and the corner zones do not */
      const mv = (q) => (q.kind === "panel" && !q.map ? q : { ...q, x: q.x + d.x, y: q.y + d.y });
      const panelsV = inFrame(null, () => view.panels());
      const obsV = obsL.map(mv), memV = mem.map(mv), ownV = own ? V.tr : null, anV = it.cluster ? memV : [{ ...V.tr, id: it.tok.id }];
      const box = { w: g.w * cur.k, h: g.h * cur.k }, e = { w: eb.w * cur.k, h: eb.h * cur.k }, p = P.slotPoint(cur.slot, V.tr, box);
      const c = Lay.restCentre(cur.nudge ? { x: p.x + cur.nudge.x, y: p.y + cur.nudge.y } : p, V.tr, box, e, V.std, V.safe, panelsV);
      const v0 = Lay.covers(Lay.standAt(c, g, cur.k), obsV, ownV, V.safe, false, tieOf(V.tr, anV, V.std, V.safe));
      if (v0.clean) return dec;
      const a = { tok: V.tr, own: ownV, g, eb, reach, sweep: sweep?.map(mv) ?? null, ks: [cur.k, ...ks.filter((k) => k < cur.k - 1e-6)], minK, std: V.std, safe: V.safe, panels: panelsV, obs: obsV,
        tokPx: plan.tokPx, first: null, keepSlot: cur.slot, ...(member ? { outs: Lay.CLEAN.numOuts, untied: true } : {}) };
      const q = it.cluster ? Lay.crowdSpot(a, memV) : Lay.cleanSpot(a);
      if (!q?.slot || (!q.clean && !(q.cost < v0.cost - 1e-6))) return dec;
      const pq = P.slotPoint(q.slot, V.tr, { w: g.w * q.k, h: g.h * q.k }), n = { x: q.c0.x - pq.x, y: q.c0.y - pq.y };
      const r = Lay.standAt(q.c, g, q.k);
      if (ctx.placedL.length) ctx.placedL[ctx.placedL.length - 1] = { ...r, x: r.x - d.x, y: r.y - d.y, kind: "word" };
      return { slot: q.slot, k: q.k, kS: S?.k ?? q.k, nudge: Math.hypot(n.x, n.y) < 0.5 ? null : n, same: false, moved: "view", clean: q.clean, rectS, ownView: !!dec?.ownView };
    } catch (err) { once(err); return dec; }
  };
  let S = null, rectS = null;
  const decide = () => {
  /* 1. shared: the side search's own shared choice (fitSame's first step), clean where it stands? */
  const a0 = P.fitSlot(tr, plan.box, std, plan.blocked, { ...o, slide: true });
  const s0 = at(a0.slot, a0.k, std, panelsS, obsS);
  /* SIZEDEAD: a choice the side search had to shrink goes to the clean search too (its fine grid of sizes: one size for every plan of the
     word where room is short); kept only at its planned size */
  const kept = s0.clean && !(a0.k < 0.999);
  S = kept ? s0 : spot(std, panelsS, obsS, null);
  if (!S.clean && ctx.allowFold && it.inCluster?.mode === "full" && it.mode === "number") return { fold: true };
  ctx.placedS.push({ ...S.r, kind: "word" });
  rectS = groupAt(S.c, S.k);
  /* 2. this seat: the place as follow() draws it here */
  const l0 = kept ? at(fit.slot, fit.k, safe, panelsL, obsL) : at(S.slot, S.k, safe, panelsL, obsL, S.c0);
  if (l0.clean) {
    ctx.placedL.push({ ...l0.r, kind: "word" });
    return kept ? null : { slot: S.slot, k: S.k, kS: S.k, nudge: nudgeOf(S), same: true, moved: null, clean: S.clean, rectS };
  }
  /* lettering only this seat shows need not stay inside the shared standard view (nobody else draws it): it may use this seat's whole view
     (plan.ownView: follow() keeps it there) */
  const q = spot(safe, panelsL, obsL, { slot: S.slot, k: S.k });
  /* (a GM-only crowd number whose shared place lands on what only the GM sees: further out on this seat before it would cover it) */
  const qo = !q.clean && priv ? spot(safe, panelsL, obsL, null, safe) : null;
  const qf = !q.clean && !qo?.clean && priv && member ? spot(safe, panelsL, obsL, null, safe, true) : null;
  if (q.clean || qo?.clean || qf?.clean) {
    const w = q.clean ? q : qo?.clean ? qo : qf;
    ctx.placedL.push({ ...w.r, kind: "word" });
    return { slot: w.slot, k: w.k, kS: S.k, nudge: nudgeOf(w), same: false, moved: "clean", clean: true, rectS, ownView: !q.clean };
  }
  ctx.placedL.push({ ...l0.r, kind: "word" });
  return kept ? null : { slot: S.slot, k: S.k, kS: S.k, nudge: nudgeOf(S), same: true, moved: null, clean: S.clean, rectS };
  };
  return onLive(decide());
}
/* the gathered changes of a moment leave the waiting list once lettered (or failed) */
function unflight(ready) {
  for (const e of ready ?? []) {
    const l = inflight.get(e.tokId);
    if (!l) continue;
    const r = l.filter((x) => x !== e);
    if (r.length) inflight.set(e.tokId, r); else inflight.delete(e.tokId);
  }
}
/* a reaction's group at a smaller scale (f < 1): the word (planned or playing), its numbers, the group box */
export function shrink(plan, f, back = false) {
  if (!(f > 0) || (!back && f >= 0.999)) return;      // back: undo an earlier shrink (f > 1)
  try { if (plan.wordOpts && Number.isFinite(plan.wordOpts.scale)) plan.wordOpts.scale *= f; } catch { /* keep */ }
  try { if (plan.wordH?.opts && Number.isFinite(plan.wordH.opts.scale)) { plan.wordH.opts.scale *= f; if (Number.isFinite(plan.wordH._s0)) plan.wordH._s0 *= f; } } catch { /* keep */ }
  for (const h of plan.numH ?? []) try { if (h?.opts && Number.isFinite(h.opts.scale)) { h.opts.scale *= f; if (Number.isFinite(h._s0)) h._s0 *= f; } } catch { /* keep */ }
  for (const o of plan.numOpts ?? []) if (Number.isFinite(o.scale)) o.scale *= f;
  plan.cap *= f; plan.numCap *= f;
  if (plan.gArgs) plan.gArgs = { ...plan.gArgs, cap: plan.gArgs.cap * f, numCap: plan.gArgs.numCap * f };
  plan.box = { w: plan.box.w * f, h: plan.box.h * f };
  if (plan.g) plan.g = { w: plan.g.w * f, h: plan.g.h * f, word: { dx: plan.g.word.dx * f, dy: plan.g.word.dy * f }, nums: plan.g.nums.map((q) => ({ dx: q.dx * f, dy: q.dy * f })),
    ...(plan.g.stand ? { stand: { dx: plan.g.stand.dx * f, dy: plan.g.stand.dy * f, w: plan.g.stand.w * f, h: plan.g.stand.h * f } } : {}) };      // CROWDKO: the standing ink too
}
/* one series of blows per token (pure STREAK): a loss within STREAK.ms of the last one is the next step; anything else starts over */
/* CROWD: the series also adds up what its blows took (cum = { n, a }: points and amounts of the shared reaction, the same on every seat that
   sees the token), so its strength can be capped by its sum (pure seriesRung / seriesStep) */
function streakOf(id, kind, seed, n = 0, a = null) {
  const t = Date.now(), s = streaks.get(id);
  const add = (c) => ({ n: (c?.n ?? 0) + (Number(n) || 0), a: Number.isFinite(a) ? (c?.a ?? 0) + a : c?.a ?? null });
  if (!P.isLoss(kind)) { streaks.delete(id); return { step: 0, streakSeed: seed, cum: add(null) }; }
  if (s && t - s.t < P.STREAK.ms) { s.n = Math.min(P.STREAK.max, s.n + 1); s.t = t; s.cum = add(s.cum); return { step: s.n, streakSeed: s.seed, cum: { ...s.cum } }; }
  if (streaks.size > 300) streaks.clear();
  const cum = add(null);
  streaks.set(id, { seed, n: 0, t, cum });
  return { step: 0, streakSeed: seed, cum: { ...cum } };
}

/* ---------- settings, hooks, start ---------- */
function registerSettings() {
  const has = (key) => game.settings.settings.has(`${MOD}.${key}`);
  /* GMALL (the owner, 2026-11-15: «wszystko mg wybiera dla stołu. wszystko»): on/off is the table's too (it was this client's own); all four
     are shown in the module's table settings window (scripts/table/), not in Foundry's list */
  if (!has(KEY.enabled)) game.settings.register(MOD, KEY.enabled, { name: t("ITR.Settings.Enabled.Name"), hint: t("ITR.Settings.Enabled.Hint"), scope: "world", config: false, type: Boolean, default: true, onChange: (v) => syncOwner(v) });
  /* SAMEPIC (owner 2026-11-14: the token reactions' options are the GM's, for the table, «dla stołu»; ADVX 9): size and layer are the table's */
  if (!has(KEY.size)) game.settings.register(MOD, KEY.size, { name: t("ITR.Settings.Size.Name"), hint: t("ITR.Settings.Size.Hint"), scope: "world", config: false, type: String, default: "normal",
    choices: { small: t("ITR.Settings.Size.small"), normal: t("ITR.Settings.Size.normal"), large: t("ITR.Settings.Size.large") } });
  if (!has(KEY.lang)) game.settings.register(MOD, KEY.lang, { name: t("ITR.Settings.Lang.Name"), hint: t("ITR.Settings.Lang.Hint"), scope: "world", config: false, type: String, default: "en",
    choices: { en: t("ITR.Settings.Lang.en"), pl: t("ITR.Settings.Lang.pl") } });
  if (!has(KEY.layer)) game.settings.register(MOD, KEY.layer, { name: t("ITR.Settings.Layer.Name"), hint: t("ITR.Settings.Layer.Hint"), scope: "world", config: false, type: String, default: "overlay",
    choices: Object.fromEntries(LAYERS.map((id) => [id, t(`ITR.Settings.Layer.${id}`)])) });
}
async function syncOwner(v = enabled()) {
  try {
    if (!v) { Owner.setOn(false); return; }
    await runningEngine();
    Owner.setOn(!!engine && enabled());
  } catch (err) { Owner.setOn(false); once(err); }
}
function registerHooks() {
  Hooks.on("canvasReady", () => { rememberAll(); pending.clear(); playing.clear(); streaks.clear(); inflight.clear(); });
  Hooks.on("drawToken", (tok) => { if (!seen.has(tok.id)) remember(tok); });
  /* SYNC: every stamped change this seat hears teaches the table's clock the server's epoch (shared-clock noteEpoch) */
  for (const k of ["updateActor", "updateToken", "updateCombat", "updateScene", "updateUser"]) Hooks.on(k, (_d, _c, options) => { try { Clock.noteEpoch(options?.modifiedTime); } catch { /* a courtesy */ } });
  Hooks.on("createChatMessage", (m) => { try { Clock.noteEpoch(m?._stats?.createdTime); } catch { /* a courtesy */ } });
  Hooks.on("updateCombat", (c, changes, options) => { try { noteFight(c, changes, options); } catch (err) { once(err); } });      // KOSAME
  Hooks.on("updateActor", (actor, changes, options) => {
    try {
      const d = changes?.system?.derived ?? foundry.utils.getProperty(foundry.utils.expandObject(changes ?? {}), "system.derived");
      if (!d || (!("health" in d) && !("resolve" in d))) return;
      for (const tok of actor.getActiveTokens?.() ?? []) changed(tok, options);
    } catch (err) { once(err); }
  });
  Hooks.on("updateToken", (doc, changes, options) => { try { if (changes?.delta || changes?.actorData) changed(doc.object, options); if ("hidden" in (changes ?? {}) || "x" in (changes ?? {}) || "y" in (changes ?? {})) setTimeout(recheck, 0); } catch (err) { once(err); } });
  Hooks.on("deleteToken", (doc) => { try { cut(doc.id); seen.delete(doc.id); } catch (err) { once(err); } });
  Hooks.on("sightRefresh", () => { if (playing.size) recheck(); });
  Hooks.on("createChatMessage", onMessage);
  Hooks.on("updateChatMessage", (message) => { try { if (message?.speakerActor && message.rolls?.some?.((r) => P.choseStress(r))) markPush(message.speakerActor); } catch (err) { once(err); } });
  Hooks.on("deleteChatMessage", onDeleteMessage);
  Hooks.on("moinenMapsDirector", onDirector);
  Hooks.on(TAC_HOOK, onEvent);
  Hooks.on(TAC_HOOK_GM, onEvent);
  Hooks.on(SPLASH_HOOK, onSplash);
  Hooks.on(REACT_HOOK, (d) => { if (d?.phase === "ink") inkNow(d.rects); });
}
export function start(phases = {}) {
  try {
    if (started) return true;
    started = true;
    const run = atPhase(phases);      // cleanup C6 (IPU-18): the one phase runner (sync-local.mjs)
    run("init", () => { try { registerSettings(); registerHooks(); } catch (err) { once(err); } });
    run("ready", () => { syncOwner(); if (canvas?.ready) rememberAll(); Clock.start(); });
    /* for a look from the console: api.tokenReact.test(token, { stat, from, to }) plays a change on this client alone */
    run("ready", () => setTimeout(() => {      // the phase may have passed already (the import resolved after ready): run() then attaches at once
      try {
        const mod = game.modules.get(MOD);
        if (mod) mod.api = Object.assign(mod.api ?? {}, { tokenReact: { state: () => ({ on: Owner.isOn(), pending: pending.size, seen: seen.size, playing: playing.size }),
          test: (tok, ch = {}) => { const o = tok?.object ?? tok; const e = entry(o, ch.stat ?? "health"); Object.assign(e, { from: ch.from, to: ch.to, max: ch.max ?? null, pub: ch.pub ?? null, cause: ch.cause ?? null, seed: ch.seed ?? `${o.id}|${Math.random()}` }); arm(e, 0); } } });
      } catch (err) { once(err); }
    }, 0));
    return true;
  } catch (err) { console.warn(LOG, "start failed", err); return false; }
}
