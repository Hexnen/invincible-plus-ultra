/* Tactical combat, the surfaces: FEEDBACK TO THE PLAYER, the Foundry side (ledger rows U53, U56, U57, U58; the words and the sums are
   ui/feedback-pure.mjs). Everything here happens ON THIS CLIENT, from what this client already holds:
     U56  numbers over tokens    the public events of a fight (spec 16: already without anybody concealed; the executor also hears the
                                 full stream) become Foundry's own scrolling text over the token, only for a token this user's canvas shows
     U57  the summary card       summed from the news of this user's own view as it comes; shown by the dock (a card above the bar) when
                                 the round number moves on and when the fight is deleted; goes away by itself
     AWRD the titles of the fight  the fight's card has a second tab (and opens on it): the titles the GM's client counted for that fight
                                 into the statistics (scripts/stats/titles-pure.mjs), read from the statistics store like the
                                 statistics window does; the card follows the store until they come
     U58  two sounds             "your turn" and "the table waits for you", files that ship with Foundry itself, played on this client
                                 alone at the table's volume (the world setting tacticsSoundVolume; 0 = off), scaled by this seat's
                                 own Foundry interface volume (feedback-pure.mjs seatVolume)
     U53  first-fight hints      one line over the bar, each once per user and device (the setting tacticsHintsSeen), gone once the
                                 thing was used or the line was put away; the switch is the setting tacticsHints
   Nothing is written to the fight, nothing is sent to anybody. Everything is in try / catch: feedback must never break the dock. */
import * as Store from "../store.mjs";
import { tacticsApi as Api } from "../api.mjs";
import * as FP from "./feedback-pure.mjs";
import * as Gate from "./dicegate.mjs";
import * as StatStore from "../../stats/store.mjs";
import * as TP from "../../stats/titles-pure.mjs";
import * as SP from "../../stats/show-pure.mjs";      // POLS: the titles grouped, the reveal's clock, the lift over windows
import { setVar } from "./vars.mjs";
import { t as st } from "../../stats/lang.mjs";
import * as Owner from "../../tokenreact/owner.mjs";      // LTOK: while token reactions run on this client they letter the losses and "Broken"

const MOD = Store.MOD, LOG = `${MOD} (tactics feedback) |`;
/* hunt-r4: per user: a GM tab and a player tab of one browser share localStorage, and a GM's tally holds lines a player may not read */
const SUM_KEY = () => `${MOD}.tactics.sum.${game.user?.id ?? ""}`, DONE_KEY = () => `${MOD}.tactics.sumDone.${game.user?.id ?? ""}`;
const ROUND_MS = 20000, FIGHT_MS = 45000, HOLD_MS = 4000, FLOAT_GAP = 420, CUE_GAP = 1200, HIT_AFTER = 8000;
let H = null;                       // main.mjs: { t, refresh() }
let started = false;
let tally = null, snap = {}, statusesWere = {}, roundWas = null, combatWas = null;
let sum = null, sumTimer = 0;       // the card on screen: { card, until }
let cueWas = null, cueAt = 0;
let hintShown = null;
const heard = new Set(), pending = {}, lossAt = {};      // U56: events already taken; the batch of one combat that waits for its last event

const t = (...a) => H.t(...a);
const setting = (key, fallback) => Store.setting(key, fallback);

/* ---------- U57: the summary ---------- */
function loadTally(combatId) {
  try { return FP.tallyOf(JSON.parse(globalThis.localStorage?.getItem(SUM_KEY()) ?? "null"), combatId); } catch { return null; }      // S085: with its fight's tag
}
/* D131: the fights whose summary this device already showed (feedback-pure.fightOver) */
let doneMem = null;      // the page's own copy, written through; read again from storage each time (another tab of this user may have added to it)
function loadDone() { try { const raw = globalThis.localStorage?.getItem(DONE_KEY()); if (raw != null || !doneMem) doneMem = FP.doneOf(JSON.parse(raw ?? "[]")); } catch { doneMem ??= []; } return doneMem; }
function saveDone(list) { doneMem = FP.doneOf(list); try { globalThis.localStorage?.setItem(DONE_KEY(), JSON.stringify(doneMem)); } catch { /* private window */ } }
function saveTally() { try { if (tally) globalThis.localStorage?.setItem(SUM_KEY(), JSON.stringify(tally)); else globalThis.localStorage?.removeItem(SUM_KEY()); } catch { /* private window */ } }
function showCard(card, ms, how = null) {
  clearTimeout(sumTimer);
  if (!card) { sum = null; return; }
  sum = { card, how };
  if (card.kind === "fight") { awTab = null; awSig = null; awAt = 0; }      // AWRD: a new fight card opens on its titles
  armAway(ms);
}
/* it goes away by itself, but never from under the pointer or the keyboard focus of somebody reading it */
function armAway(ms) {
  clearTimeout(sumTimer);
  const away = () => { try { if (document.querySelector(".ita-sum:hover, .ita-sum:focus-within")) { sumTimer = setTimeout(away, HOLD_MS); return; } } catch { /* no page */ } sum = null; H.refresh(); };
  sumTimer = setTimeout(away, ms);
}
export function closeSum() { clearTimeout(sumTimer); sum = null; H?.refresh(); }

/* ---------- AWRD: the titles of the fight on its card ---------- */
let awTab = null, awSig = null, awAt = 0;      // the tab the user picked (null: the card's own choice), what the titles were at the last draw, when they first came
/** the statistics' record of the fight a card belongs to: the newest record of that combat */
function recOf(combatId) {
  try { return Object.values(StatStore.all().fights ?? {}).filter((r) => r?.c === combatId).sort((a, b) => (b.t0 ?? 0) - (a.t0 ?? 0))[0] ?? null; } catch { return null; }
}
function awards(card) {
  const rec = recOf(FP.cardFight(card)), gm = !!game.user?.isGM, staff = Store.isStaff(game.user);
  /* the names and pictures this user's view held (a player's own namesake numbering); the record's for anybody else */
  const names = (cid) => { const c = snap[cid]; if (c) return { n: c.name, i: c.img, mine: !staff && !!c.mine }; const p = rec?.pc?.[cid]; return p && !staff ? { mine: !!game.actors?.get(p.a)?.isOwner } : null; };      // POLS: after a reload the view is gone: an own character is still yours
  const m = SP.titlesView(rec, { gm }, st, names);      // POLS (U219): a shared title is one entry with all its holders
  const noGm = m.state === "wait" && !game.users?.activeGM;
  return { ...m, note: m.state === "ok" ? null : st(m.state === "small" ? "IPU.Awrd.small" : m.state === "none" ? "IPU.Awrd.none" : noGm ? "IPU.Awrd.waitGm" : "IPU.Awrd.wait"), quiet: noGm,
    quietAuto: m.state === "small" || m.state === "none" || noGm, you: st("IPU.Awrd.you"), tie: st("IPU.Awrd.tie"), tieTip: st("IPU.Awrd.tie.tip"), below: st("IPU.Awrd.below") };
}
/* POLS (U222): while a fight's card stands, the dock is one step above every window that was open when it came (show-pure.cardLift) */
let liftZ = null;
function lift(card) {
  try {
    const on = card?.kind === "fight";
    if (on && liftZ === null) {
      let top = Number(foundry.applications?.api?.ApplicationV2?._maxZ) || 0;
      for (const el of document.querySelectorAll(".application:not(.minimized), .app.window-app")) { const z = Number(getComputedStyle(el).zIndex); if (Number.isFinite(z) && z > top) top = z; }
      liftZ = SP.cardLift(card, top);
    } else if (!on) liftZ = null;
    setVar("--ita-card-z", liftZ === null ? null : String(liftZ));
    document.body.classList.toggle("ita-card-up", liftZ !== null);
  } catch { /* the card keeps the dock's place */ }
}
/** the card as the dock draws it: a fight's card with its two tabs */
function decorate(card) {
  try {
    if (!card || card.kind !== "fight") return card;
    const aw = awards(card), sig = `${aw.state}|${aw.count}`;
    if (aw.state === "ok" && !awAt) { awAt = Date.now(); armAway(FIGHT_MS); }      // the titles came: the card stays its full time from now
    awSig = sig;
    const tab = awTab ?? (aw.quietAuto ? "sum" : "titles");
    /* POLS (U221): the reveal runs on the clock of the titles' arrival; a redraw in the middle carries on from there (dom.mjs --aw-el) */
    const el = aw.state === "ok" ? Date.now() - awAt : null;
    aw.el = SP.revealOn(el, aw.list.length, !!aw.mvp) ? el : null;
    return { ...card, title: st("IPU.Awrd.over"), end: sum?.how ? st(SP.endKey(sum.how)) : null, tab, aw, fresh: aw.el !== null, tabs: { titles: st("IPU.Awrd.tab"), sum: st("IPU.Awrd.tabSum") } };
  } catch (e) { console.warn(LOG, "titles failed", e); return card; }
}
export function sumTab(v) { awTab = v === "sum" ? "sum" : "titles"; armAway(FIGHT_MS); H?.refresh(); }
function onStats() {
  try {
    if (sum?.card?.kind !== "fight") return;
    const aw = awards(sum.card);
    if (`${aw.state}|${aw.count}` !== awSig) H?.refresh();
  } catch { /* a courtesy */ }
}
const who = (id) => snap[id] ?? null;

/* ---------- U58: the two sounds ---------- */
function play(cue) {
  try {
    const volume = FP.seatVolume(setting("tacticsSoundVolume", 0.5), (() => { try { return game.settings.get("core", "globalInterfaceVolume"); } catch { return undefined; } })()), now = Date.now();
    if (!cue || !(volume > 0) || now - cueAt < CUE_GAP) return;
    cueAt = now;
    foundry.audio.AudioHelper.play({ src: FP.SOUNDS[cue], volume, autoplay: true, loop: false }, false);      // false: this client only
  } catch (e) { console.warn(LOG, "sound failed", e); }
}

/* ---------- U53: the hints ---------- */
const seenNow = () => { try { const x = JSON.parse(setting("tacticsHintsSeen", "[]")); return Array.isArray(x) ? x.filter((s) => typeof s === "string") : []; } catch { return []; } };
function markSeen(ids) {
  try {
    const cur = seenNow(), next = [...new Set([...cur, ...ids])];
    if (next.length !== cur.length) game.settings.set(MOD, "tacticsHintsSeen", JSON.stringify(next));
    return next;
  } catch { return seenNow(); }
}
/* FXU3 (U207): "once per user and device" means SHOWN once: a hint on screen is written to the setting at once, so a reload (in the
   middle of the player's turn, before the hint was used or put away) does not bring it back. This page still shows it until it is used
   or put away: what counts here is what the device had seen when the page loaded (`boot`) and what this page used or closed (`done`). */
let boot = null;                    // the setting as this page found it
const done = new Set();             // used or put away on this page (the setting is written async)
const seenHere = () => [...new Set([...(boot ??= seenNow()), ...done])];
export function closeHint(id) { done.add(id); markSeen([id]); hintShown = null; H?.refresh(); }
/** U186 / U192: may a hint still come on this seat (feedback-pure hintsLeft)? The frame keeps the hint's place only then */
export function hintsLeft(staff) { try { return FP.hintsLeft(seenHere(), staff); } catch { return false; } }
/** the switch was turned (main.mjs registers the setting): on again = every hint once more */
export function hintsSwitched(on) { try { if (on) { boot = []; done.clear(); game.settings.set(MOD, "tacticsHintsSeen", "[]"); } H?.refresh(); } catch { /* not started */ } }

/* ---------- U56: numbers over tokens ---------- */
/* U93: what was lost is the mark of the language (the heart of Health, the bolt of stress), drawn by the picture font Foundry already
   loaded: the canvas takes it as a fallback family of the same text. No such font in this browser: null, the words stand. */
const FLOAT_GLYPH = { health: "\uf004", stress: "\uf0e7" };
function floatGlyph(mark) {
  try {
    const fams = [getComputedStyle(document.documentElement).getPropertyValue("--font-awesome").trim().replace(/^["']|["']$/g, ""), "Font Awesome 7 Pro", "Font Awesome 7 Free", "Font Awesome 6 Pro", "Font Awesome 6 Free"].filter(Boolean);
    const font = fams.find((f) => document.fonts.check(`900 16px "${f}"`, FLOAT_GLYPH[mark]));
    return font && FLOAT_GLYPH[mark] ? { ch: FLOAT_GLYPH[mark], font } : null;
  } catch { return null; }
}
const TONE = { health: 0xff8178, resolve: 0x3bb8e8, miss: 0xffffff, none: 0xd5dff0, state: 0xffe72a };
/* the action instance an event belongs to (the engine stamps `inst`): the number and the "Hit" of one blow share it */
const blowOf = (list, target, type) => { const e = list.find((x) => x && x.type === type && (x.target === target || x.target?.combatant === target)); return e?.inst ?? null; };
const heldHits = {};      // ANSH (U10-6): per fight, the "Hit" of a blow still open (feedback-pure holdHits)
const sameBlow = (prev, blow, at) => !!prev && at - prev.at < HIT_AFTER && (prev.blow == null || blow == null || prev.blow === blow);
function flush(combatId) {
  try {
    /* ANSC (U10-9, the user 2026-11-12: «Wszystko czeka, także liczby nad żetonem»): the numbers wait until the 3D dice of the roll in
       flight on this client have landed, as the card, the line and the camera's result shot do (ui/dicegate.mjs; at most HOLD_MS). The
       events heard meanwhile join the same batch. No 3D dice on this client: at once. */
    if (Gate.on()) { Gate.after(() => flush(combatId)); return; }
    const list = pending[combatId] ?? []; pending[combatId] = null;
    const combat = game.combats?.get(combatId), scene = globalThis.canvas?.scene;
    if (!combat || !scene || !canvas.ready || (combat.scene && combat.scene.id !== scene.id)) return;
    const staff = Store.isStaff(game.user), n = new Map();
    /* the text lives on the map (Foundry draws it at font size x the scene s interface scale x the zoom), so a map seen from far
       away would shrink it to nothing: sized by what the SCREEN shows (about 30 px) */
    const zoom = Math.max(0.05, Math.min(3, Number(canvas.stage?.scale?.x) || 1)), ui = Math.max(0.25, Number(canvas.dimensions?.uiScale) || 1);
    const px = (v) => Math.round(v / (zoom * ui)), far = (v) => Math.round(v / zoom);
    const hh = FP.holdHits(heldHits[combatId], list, FP.floats(list, t));      // ANSH (U10-6): a bare "Hit" waits for its blow's number or close
    heldHits[combatId] = hh.held;
    for (const f of hh.show) {
      const doc = combat.combatants.get(f.target)?.token ?? null, tok = doc?.object ?? null;
      /* only over a token this user's canvas draws: a token Foundry hides from a player, or one out of that player's sight, gets no number */
      if (!tok || tok.visible === false || (!staff && doc.hidden === true)) continue;
      const at = Date.now();
      const blow = blowOf(list, f.target, f.loss ? "damage" : "outcome");
      if (f.hit && sameBlow(lossAt[f.target], blow, at)) continue;      // the number of THIS blow already stood there (a later, separate blow still gets its "Hit")
      if (f.loss) lossAt[f.target] = { at, blow };
      if (Owner.claims(f)) continue;      // LTOK: the token's comic reaction says this loss (or "Broken"): one change is said once
      const k = n.get(f.target) ?? 0; n.set(f.target, k + 1);
      setTimeout(() => {
        try {
          const glyph = f.mark ? floatGlyph(f.mark) : null;      // U93: "-3" and the heart / the bolt; the words when the picture font is not there
          canvas.interface.createScrollingText(tok.center, glyph ? `${f.num} ${glyph.ch}` : f.text, { anchor: CONST.TEXT_ANCHOR_POINTS.CENTER, direction: CONST.TEXT_ANCHOR_POINTS.TOP, distance: Math.max(far(64), (tok.h ?? 100) * 0.9), duration: 2600, jitter: 0.1,
            fontSize: px(30), fontFamily: glyph ? `Titles, Comic, "${glyph.font}", Signika, sans-serif` : "Titles, Comic, Signika, sans-serif", fill: TONE[f.tone] ?? 0xffffff, stroke: 0x0c1a2e, strokeThickness: Math.max(4, px(5)) });
        } catch (e) { console.warn(LOG, "float failed", e); }
      }, k * FLOAT_GAP);
    }
  } catch (e) { console.warn(LOG, "floats failed", e); }
}
function onEvent(ev) {
  try {
    if (!ev || typeof ev !== "object" || !["outcome", "damage", "broken", "crit", "actionClosed"].includes(ev.type) || !ev.combat) return;
    if (ev.type === "actionClosed" && !Object.values(heldHits[ev.combat] ?? {}).some((h) => h.blow === ev.inst)) return;      // ANSH (U10-6): only the close of a blow whose "Hit" waits
    const key = FP.eventKey(ev);
    if (heard.has(key)) return;
    if (heard.size > 600) heard.clear();
    heard.add(key);
    if (!pending[ev.combat]) { pending[ev.combat] = []; setTimeout(() => flush(ev.combat), 120); }
    pending[ev.combat].push(ev);
  } catch (e) { console.warn(LOG, "event failed", e); }
}

/* ---------- main.mjs calls ---------- */
/** Once per redraw of the surfaces. ctx = { combat, facts, model, data, cards, staff, own } -> { sum, hint } for the dock */
export function sync(ctx) {
  try {
    if (!started) return { sum: null, hint: null };
    const { combat, facts, model, data, staff, own } = ctx, view = facts.view;
    /* who this user's view holds, kept for the card that is shown when the fight (and the view with it) is gone */
    if (combatWas !== combat.id) {
      combatWas = combat.id; tally = loadTally(combat.id); snap = {}; roundWas = null; cueWas = null;
      if (sum && FP.cardFight(sum.card) !== combat.id) { clearTimeout(sumTimer); sum = null; }      // U130: a new fight: the summary of the one before does not stand over it
    }
    if (sum && FP.sumStale(sum.card, combat.id, view)) { clearTimeout(sumTimer); sum = null; }      // FXP (D161): the same Combat fights again: the stopped fight's summary goes
    const mine = new Set((model?.bars ?? []).map((b) => b.combatant));
    for (const id of Object.keys(view?.ledger ?? {})) { const c = facts.c?.(id); if (c) snap[id] = { name: c.name, img: c.img ?? null, mine: staff ? (c.team ? c.team === "heroes" : !c.npc) : mine.has(id) }; }      // ANSE (U17-1): a friendly NPC counts with the heroes
    statusesWere = view?.statuses ?? {};
    /* AWRD (found live): this list was called `done`, shadowing the hints' Set below, so a hint being used threw ("done.add is not a
       function") and the whole sync gave no card and no hint on every redraw while that hint stood */
    let sumDone = loadDone(); { const live = FP.doneLive(sumDone, combat.id, view); if (live.length !== sumDone.length) { sumDone = live; saveDone(live); } }
    const next = FP.tallyFor(tally, combat.id, view?.news, sumDone);      // D131: a fight already summed up keeps no tally
    if (next !== tally) { tally = next; saveTally(); }
    if (FP.viewOver(view) && endFight(combat, "scene")) return { sum: shown(), hint: null };      // D131: the scene ended: the fight's card now, once
    const round = Number.isFinite(view?.round) ? view.round : null;
    if (round !== null && roundWas !== null && round > roundWas && roundWas >= 1 && setting("tacticsSummary", true) !== false) showCard(FP.roundCard(tally, roundWas, who, statusesWere, t), ROUND_MS);
    if (round !== null) roundWas = round;
    /* U58 */
    const now = { turn: staff ? [] : (model?.bars ?? []).filter((b) => b.onTurn).map((b) => b.combatant), asks: [...FP.asksOf(model, game.user.id, staff, ctx.cards), ...(data?.news?.kind === "nudge" ? [`n:${data.news.id}`] : [])] };
    const c = FP.cues(cueWas, now); cueWas = c.next; play(c.cue);
    /* U53 */
    let hint = null;
    if (setting("tacticsHints", true) !== false) {
      const used = FP.hintsUsed(hintShown, data, own);
      if (used.length) { for (const id of used) done.add(id); markSeen(used); }
      const seen = seenHere();
      hint = FP.hintOf(data, seen, t, !!staff);      // U186: no player hints on a GM seat
      if (hint) markSeen([hint.id]);      // FXU3 (U207): shown = seen on this device (written once; this page keeps it until used or put away)
    }
    hintShown = hint?.id ?? null;
    return { sum: shown(), hint };
  } catch (e) { console.warn(LOG, "sync failed", e); return { sum: null, hint: null }; }
}
/** no fight on this scene: the card of the fight that just ended may still stand */
export function idle() {
  cueWas = null; hintShown = null;
  /* U130: a fight the GM stopped (its tactical state is gone, the combat still stands) is over NOW: its summary is shown now and its
     tally let go, so deleting that combat later (as the GM does before starting the next fight) brings no old card back */
  try { const c = combatWas ? game.combats?.get(combatWas) : null; if (c && tally?.combat === c.id && !Store.stateOf(c)) endFight(c, "stop"); } catch (e) { console.warn(LOG, "fight stop failed", e); }
  return { sum: shown(), hint: null };
}

/** the card as the dock draws it now, and the dock's lift that goes with it (POLS U222) */
function shown() { const c = decorate(sum?.card ?? null); lift(c); return c; }
function endFight(combat, how = "gone") {
  if (!combat?.id) return false;
  const over = FP.fightOver(tally, combat.id, loadDone());
  if (!over.card) { if (tally?.combat === combat.id) { tally = null; saveTally(); } return false; }
  saveDone(over.done);
  const card = setting("tacticsSummary", true) !== false ? FP.fightCard(tally, who, statusesWere, t) : null;
  tally = null; saveTally(); roundWas = null;
  showCard(card, FIGHT_MS, how);
  return true;
}
function onDelete(combat) {
  try { if (endFight(combat)) H.refresh(); } catch (e) { console.warn(LOG, "fight end failed", e); }
}

export function start(h) {
  try {
    if (started) return true;
    H = h; started = true;
    Hooks.on(Store.HOOK, onEvent);
    Hooks.on(Store.HOOK_GM, onEvent);
    Hooks.on("deleteCombat", onDelete);
    StatStore.subscribe(onStats);      // AWRD: the titles arrive in the statistics a moment after the fight ends
    Api.feedback = { state: () => ({ tally, sum, roundWas, hintShown, cueWas }), play, floats: (combatId, events) => { pending[combatId] = events; flush(combatId); },      // for a look from the console
      /* POLS: the fight's card of a fight the statistics keep, shown again on this client only (its titles tab; the summary is not kept) */
      preview: (combatId, how = "scene") => { showCard({ id: `f:${combatId}`, kind: "fight", title: t("ITAC.sum.fight"), rows: [], close: t("ITAC.sum.close") }, FIGHT_MS, how); H.refresh(); return !!recOf(combatId); } };
    return true;
  } catch (e) { console.warn(LOG, "start failed", e); return false; }
}
