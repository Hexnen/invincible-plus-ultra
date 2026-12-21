/* Tactical combat, the surfaces: MODEL -> RENDER DATA. NO Foundry or browser globals (node-tested in check-ui.mjs).
   The two surfaces (dock.mjs: the player's action dock, also the GM driving an NPC; desk.mjs: the GM desk) draw ONLY what these functions
   return, and send ONLY the requests found in it (api.tactics.request). Nothing here decides a rule: the models of desk-pure.mjs carry the
   options, their reasons and the ready requests; this file gives them words, an order and a layout-free shape.
     dockData(model, own, facts, t) -> what the dock shows      model = playerModel(view, viewer, ctx)  |  { bars: [barModel], ... } for staff
     deskData(model, own, facts, t) -> what the desk shows      model = deskModel(state, log, ctx)
     askData(p, o)                 -> one question (a prompt of the player, a card of the desk): the same shape for both surfaces
   facts = { view, c(id) -> { name, npc, img? } | null, attrs(id) -> { fighting, ... } | null, userName(userId), me: userId, staff: bool,
             move(cid) -> { options: [movement-pure.moveOptions], why: reason | null } | null (no map),   doors(cid) -> [flows/move.doorOptions],
             zone(spot) -> { id, level, floor, area, roof } | null }      the last three are asked only for the combatant the dock drives
   own    = the surface's own state (which action is armed, the picked targets, drafts of text, open panels); never part of the fight.
   HIDDEN INFORMATION (spec 10): a player's data is built from the player's view only. `attrsFor` refuses an NPC's numbers unless the view
   says its stats are revealed, whatever `facts.attrs` would answer; the roster of possible targets is the view's ledger (a concealed
   combatant is not in it). The chance shown to a player is a BAND from the player's own pool [D]; the desk shows the GM percentages. */
import { dice } from "../../rules/index.mjs";
import { sceneData } from "./scene-pure.mjs";
import { allRows, CAT_OF } from "../kit-pure.mjs";
import * as Lg from "../ledger-pure.mjs";
import { outOf } from "../desk-pure.mjs";
import { conditions } from "../mods-pure.mjs";
import * as Keys from "./keys-pure.mjs";
import { whyOf, whyLine, poolTip, rollPool, chaseT } from "./feedback-pure.mjs";
import { BANDS, bandOf } from "../flows/kit.mjs";      // the bands of a chance: one definition for the dock and for the engine's reaction cards (U11)
import * as Sg from "./signs-pure.mjs";      // U100: the marks where the map draws (moinen-maps zones-api.md section 40)
import * as NewsP from "./news-pure.mjs";      // UXB (U141): which lines of the news still stand, which are told together
import { rollLabel, titleOf } from "./model-ask-pure.mjs";      // cleanup C7 (IPU-28): model-ask-pure.mjs
import { NEWS_ICON } from "./model-dock-pure.mjs";      // cleanup C7 (IPU-28): model-dock-pure.mjs
export { carryPicks, askData } from "./model-ask-pure.mjs";      // cleanup C7 (IPU-28): the old import path keeps these names
export { kitLabel, kitParts, isFree, priceWords, PRICE_UNITS, priceOf, KIT_LINES, kitCols, GROUPS, groupOf, slotsOf, pvOf, pvCost, NEWS_ICON, targetActs, CAMERA, CAMERA_OLD, cameraOf, dockData } from "./model-dock-pure.mjs";      // cleanup C7 (IPU-28): the old import path keeps these names
export { previewKey, envNotes, overrideControls, manualData, UNIT_LAST, unitData, hazardFit, deskData } from "./model-desk-pure.mjs";      // cleanup C7 (IPU-28): the old import path keeps these names
export { BANDS, bandOf };

export const isKey = (s) => typeof s === "string" && s.startsWith("ITAC.");
export const has = (t, key) => t(key, {}, null) !== null;
export const cap = (s) => { const x = String(s ?? ""); return x.charAt(0).toUpperCase() + x.slice(1); };
/** the journal's `{ITAC.key}` marks (the engine has no language) in the reader's language; an unknown key reads as its last part */
/* ... and `{zone:key}` is a place, named as the map names it (zoneText below) */
export const marks = (t, text, facts = null) => String(text ?? "").replace(/\{(ITAC\.[\w.]+)\}/g, (m, key) => t(key, {}, key.split(".").pop())).replace(/\{zone:([^{}]+)\}/g, (m, spot) => zoneText(facts ?? {}, t, spot));
/** a label of the models: an ITAC key, or text as it is */
export const labelOf = (t, label, fallback = "") => (isKey(label) ? t(label, {}, label.split(".").pop()) : String(label ?? fallback));
export const reasonText = (t, reason, params = {}) => (reason ? t(`ITAC.reason.${reason}`, params, String(reason)) : null);
/* U54 / U68: why a greyed thing cannot be used, as a WHOLE SENTENCE (feedback-pure.whyOf): the short word of the reason table
   under a price ("full action" / "no action") read as a second price. `whyText` is that sentence alone, where the way round it is
   already on screen (the panel with the request to the GM) or there is none. */
export const whyText = (t, reason, params = {}, o = {}) => whyOf(t, reason, params, o)?.text ?? null;
/* U89: why a way of moving or a door cannot be taken AND what to do about it, for the row's tooltip and its aria-label (the row itself
   keeps its size). A click on such a row opens the question to the GM, so a reason with no remedy of its own gets that one. */
/* FXK2 (U208): a way of moving says why in the words of a move (ITAC.why.move.*: "too far for one move"), not those of an attack ("too
   far for this attack"), where a reason has words of both kinds; `MOVE` is that context for every refusal of the move panel */
export const MOVE = Object.freeze({ ctx: "move" });
export const moveWhy = (t, reason, params = {}, o = {}) => whyOf(t, reason, params, { ...o, ...MOVE });
export const wayWhy = (t, facts, reason, params = {}) => { const w = moveWhy(t, reason, params, { staff: facts.staff }); return w ? { text: w.text, fix: w.fix ?? t(facts.staff ? "ITAC.fix.gm" : "ITAC.fix.ask") } : null; };
/** FXP (D161): the desk's cards that were not waiting a moment ago. At the first look at a fight (`was` null: a fight just started or
    started again, the page just loaded) every waiting card is new: the Now tab comes forward over whatever tab the GM left open. */
export const freshCards = (was, ids) => (Array.isArray(ids) ? ids : []).some((id) => !(Array.isArray(was) ? was : []).includes(id));
/** FXU (U195, ver12): WHAT WAITS ON THE GM'S OWN HAND on the desk's Now tab: its cards, and the rolls asked of the GM (an NPC's dice to
    throw, or its result to accept or push: "You: accept or push"). Only the cards brought the Now tab forward, so a roll of the GM's
    waited there while the desk stayed on the Scene tab and nothing on screen could be clicked. A chase round's rolls are left out: the
    chase panel offers them. -> ids for freshCards (a roll counts again when its state moves from "owed" to "push") */
export function deskDue(desk) {
  const info = Array.isArray(desk?.info) ? desk.info : [], chase = new Set(info.filter((i) => i?.flow === "chase").map((i) => i.inst));
  const rolls = info.filter((i) => i && !chase.has(i.inst) && !chase.has(i.parent)).flatMap((i) => (Array.isArray(i.rolls) ? i.rolls : [])
    .filter((r) => (r?.state === "owed" || r?.state === "push") && Array.isArray(r.users) && r.users.includes("gm")).map((r) => `roll:${i.inst}:${r.key}:${r.state}`));
  return [...(Array.isArray(desk?.cards) ? desk.cards : []).map((c) => c.id), ...rolls];
}
export const costText = (t, cost) => (cost ? t(`ITAC.ui.cost.${cost}`, {}, String(cost)) : null);
export const attrText = (t, attr) => (attr ? t(`ITAC.ui.attr.${attr}`, {}, cap(attr)) : "");
/** FXR2 (FF8-D4): the attribute as it reads after "na" in Polish ("rzucając na Siłę"): the Polish name is put in the accusative of the
    system's glossary (i18n/terms.mjs TERMS.pl -> ATTR_ACC_PL; a pure module may not import it: check-fxr2 holds the two equal); any other
    language reads as attrText */
export const ACC_PL = new Map([["Walka", "Walkę"], ["Zwinność", "Zwinność"], ["Siła", "Siłę"], ["Rozum", "Rozum"], ["Intuicja", "Intuicję"], ["Prezencja", "Prezencję"]]);
export const attrAccText = (t, attr) => { const s = attrText(t, attr); return ACC_PL.get(s) ?? s; };
export const nameOf = (facts, id, t) => (id ? facts.c?.(id)?.name ?? facts.left?.(id) ?? t("ITAC.Someone") : "");      // FXR2 (FF8-D5): one who left in sight keeps its name
export const pct = (p) => `${Math.round(p * 100)}%`;
/** a place in words: "Zone 4", "Zone 4, on the roof", "Sky high" (the map's zone number; never a raw key when the map answers) */
export function zoneText(facts, t, spot) {
  if (!spot) return "";
  const z = facts.zone?.(spot) ?? null, s = String(spot);
  if (z?.title) return String(z.title);                                              // the map's own words for the place (number in the scene's numerals, level, off-map area)
  const area = z?.area ?? (s.startsWith("@") ? s.slice(1) : null);
  if (area) return t(`ITAC.ui.area.${area}`, {}, cap(area));
  const base = t("ITAC.ui.zone", { n: z?.id ?? s.split(":")[0] });
  if (z?.level === "floor" && z.floor != null) return t("ITAC.ui.zone.floor", { zone: base, n: z.floor });
  if (z?.level === "elevated" || /:elevated$/.test(s)) return t(z?.roof ? "ITAC.ui.zone.roof" : "ITAC.ui.zone.air", { zone: base });
  return base;
}
export const bare = (spot) => String(spot ?? "").split(":")[0];

/* ------------------------------------------------------------------ chance (spec 10: bands for players, [D] thresholds) */
/** the numbers of `id` that `facts` may use: an NPC's only for staff or when the view says its stats are revealed */
export function attrsFor(facts, id) {
  const c = facts.c?.(id);
  if (!c) return null;
  if (c.npc && !facts.staff && !facts.view?.revealed?.[id]?.stats) return null;
  return facts.attrs?.(id) ?? null;
}
/** { p, band, level } for a pool against nobody, plus `defended` when the defender's pool is known */
export function chanceOf(pool, defPool = null) {
  const one = (p) => ({ p, level: bandOf(p), band: BANDS[bandOf(p)].id });
  const out = one(dice.pSuccess(Math.max(1, pool)));
  if (Number.isFinite(defPool) && defPool > 0) out.defended = one(dice.pHit(Math.max(1, pool), defPool));
  return out;
}
export const DEF_ATTR = { block: "fighting", dodge: "agility" };
/** The chance of a roll of `n` dice of action `a` (its `opposeAttr` / `defense`) against `tgt`, in the words this user gets [D9]: a
    band for a player, the number for the GM (`say`); `defended` only when the defender's pool is this user's to know.
    D60: against a DEFENCE (block, dodge) the defender's dice are the engine's (`def` = the `def` of its answer: the pool the roll
    will have, sheet dice and injuries in it), never a count of this client's; without that answer nothing is said of a defence.
    Against a resisting attribute the number is still the attribute this user may see (attrsFor). */
/* FXV (P8f-5): an opposed roll's "if they resist" is the engine's number (def.resist, the defender's pool as the roll builds it), never
   the bare attribute the client may read: without the engine's number there is no "if they resist" chance */
export function oddsFor(a, n, tgt, facts, t, def = null) {
  if (!Number.isFinite(n)) return null;
  const dAttr = a?.opposeAttr ?? DEF_ATTR[a?.defense], dp = !tgt || !dAttr ? NaN : a?.opposeAttr ? Number(def?.resist ?? NaN) : Number(def?.[a.defense] ?? NaN), c = chanceOf(n, Number.isFinite(dp) ? dp : null), say = (x) => (facts.staff ? pct(x.p) : t(`ITAC.ui.band.${x.band}`));
  return { level: c.level, text: t(`ITAC.ui.band.${c.band}`), say: say(c), defended: c.defended ? { level: c.defended.level, text: t(`ITAC.ui.band.${c.defended.band}`), say: say(c.defended), label: a.opposeAttr ? t("ITAC.ui.ifResists", { attr: attrText(t, a.opposeAttr) }) : t("ITAC.ui.ifDefends", { how: t(`ITAC.action.${a.defense}`) }) } : null };
}

/* ------------------------------------------------------------------ the roster a target is picked from */
/** ANSE (U17-1): the side a character fights on, as mods-pure teamOf reads it (the facts' `team`: a friendly NPC with the heroes; else by `npc`) */
export const teamOf = (c) => (c?.team === "heroes" || c?.team === "gm" ? c.team : c?.npc ? "gm" : "heroes");
/** everybody of the view except `cid`: { id, name, npc, unseen, side } ; `side` = "own" for the actor's own side (heroes / the GM's: teamOf) */
export function rosterOf(facts, cid) {
  const view = facts.view, me = facts.c?.(cid);
  return Object.keys(view?.ledger ?? {}).filter((id) => id !== cid && facts.c?.(id)).map((id) => {
    const c = facts.c(id);
    return { id, name: c.name, npc: !!c.npc, img: c.img ?? null, side: teamOf(c) === teamOf(me) ? "own" : "other", unseen: view.knowledge?.[cid]?.[id] === "unseen" };
  });
}
/** candidates in the order the action most likely wants them (an attack: the other side first; orders: the own side first) */
export function targetsFor(action, facts, cid) {
  if (action.targetWho === "challenge" || action.targetWho === "vehicle") return specialOf(facts, action.targetWho);
  const first = action.targetWho === "ally" ? "own" : "other";
  const list = rosterOf(facts, cid), ride = (facts.view?.statuses?.[cid] ?? []).find((s) => s.id === "inVehicle")?.data?.vehicle ?? null;
  return [...[...list.filter((r) => r.side === first), ...list.filter((r) => r.side !== first)].map((r) => ({ ...r, likely: r.side === first })), ...(action.flow === "attack" ? specialOf(facts, "vehicle", false).filter((x) => x.id !== ride) : [])];
}
/* P7: what stands in the fight without a card (a challenge, a vehicle); a concealed one is not in facts.special() */
const specialOf = (facts, kind, likely = true) => (facts.special?.() ?? []).filter((x) => x.kind === kind).map((x) => ({ id: x.id, name: x.name, npc: true, img: x.img ?? null, side: "other", unseen: false, likely }));
const ATTR_IDS = ["fighting", "agility", "strength", "reason", "intuition", "presence"];
/* P7 [B2839]: how the hero goes about a challenge: one of its listed ways (attribute, a minimum, a power), or an idea of the player's own
   (an attribute and a few words; the GM accepts it on a card) */
export function approachOf(facts, ch, own, bar, t) {
  const cfg = ch ? facts.view?.challenges?.[ch] : null, mine = attrsFor(facts, bar.combatant) ?? {};
  const groups = (cfg?.objectives ?? []).map((o) => ({ id: o.id, label: t(`ITAC.ui.objective.${o.id}`, {}, String(o.id)), rows: (o.options ?? []).map((x, i) => {
    const id = `${o.id}.${i}`, low = x.minAttr && Number(mine[x.attr]) < x.minAttr;
    return { id, attr: x.attr, label: [[attrText(t, x.attr), x.minAttr ? t("ITAC.ui.approach.min", { n: x.minAttr }) : null].filter(Boolean).join(" "), x.power ? String(x.power) : null].filter(Boolean).join(" \u00b7 "),
      tip: low ? reasonText(t, "attrTooLow") : x.power ? t("ITAC.ui.approach.power", { power: String(x.power) }) : null, dim: !!low, picked: own.opt === id };
  }) }));
  const rows = groups.flatMap((g) => g.rows), sel = rows.find((r) => r.picked) ?? null, ownOn = !sel && (own.opt === "own" || !rows.length), attr = ATTR_IDS.includes(own.attr) ? own.attr : null, text = (own.text ?? "").trim();
  const why = sel ? null : !ownOn ? t("ITAC.ui.need.approach") : !attr ? t("ITAC.ui.need.attr") : rows.length && !text ? t("ITAC.ui.need.text") : null;
  return { label: t("ITAC.ui.approach"), groups, attr: sel?.attr ?? (ownOn ? attr : null), why, decl: sel ? { mode: sel.id } : ownOn && attr ? { attr, text } : {},
    own: { label: t("ITAC.ui.approach.own"), picked: ownOn, lone: !rows.length, tip: t("ITAC.ui.approach.own.tip"), attrLabel: t("ITAC.ui.approach.attr"), attrs: ownOn ? ATTR_IDS.map((k) => ({ id: k, label: attrText(t, k), picked: attr === k })) : null } };
}

/* ------------------------------------------------------------------ who the table waits for */
/** -> [{ who, mine, gm, what: [text] }] grouped by addressee; `mine` = this client is asked.
    U59, staff only: `since` = when the oldest thing asked of that addressee was asked (ms of the executor's clock; null when not kept),
    `nudge` = { label, tip, req } for others who are at the table (the engine sends them one line; no limit of time comes with it). */
/* what a card waits for, said as a thing (a noun), not as the card's question: the word of the wait if it has one, else the title of the
   GM's card of that kind without its question mark ("Counterattack?" -> "Counterattack") */
function waitWord(w, t, facts) {
  if (w.kind === "triggerQueue") return String(titleOf({ ...w, to: "player" }, t, facts)).trim();      // U188: no round number here, so no stray space before the comma ("Początek rundy , stary czas")
  const own = t(`ITAC.ui.wait.k.${w.kind}`, {}, null);
  if (own) return own;
  const card = t(`ITAC.card.${w.kind}`, {}, null) ?? titleOf({ ...w, to: "desk" }, t, facts);
  return String(card).replace(/\s*\?+\s*$/, "").toLowerCase();
}
export function waitingData(waiting, facts, t) {
  const rows = new Map();
  for (const w of waiting ?? []) {
    const list = Array.isArray(w.to) ? w.to : [], gm = w.to === "gm" || (list.length > 0 && list.every((u) => u === "gm")), users = gm ? [] : list;      // a roll of an NPC waits for "gm" as a user
    const mine = gm ? !!facts.staff : users.includes(facts.me);
    /* UXB (U159): the line speaks ABOUT whoever is waited for, never TO them: "Waiting for the GM: reaction (Doc Seismic)", "Waiting for
       you: ..." (the question a card asks its own addressee, "Will you react?", stays on that card) */
    const who = mine ? t("ITAC.ui.wait.you") : gm ? t("ITAC.ui.who.gm") : users.map((u) => facts.userName?.(u) ?? t("ITAC.Someone")).join(", ") || t("ITAC.Someone");
    const what = w.what === "roll" || w.what === "push" ? t(w.what === "push" ? "ITAC.ui.wait.push" : "ITAC.ui.wait.roll", { roll: rollLabel(t, w.key, { c: () => null }) }) : waitWord(w, t, facts);
    const named = w.kind === "triggerQueue" && /^turn/.test(String(w.data?.at ?? ""));      // D108: "Start of turn: Atom Eve" names the character itself
    const text = w.aboutName && !named ? t("ITAC.ui.wait.about", { what, name: w.aboutName }) : what;
    const key = gm ? "gm" : users.join(",");
    if (!rows.has(key)) rows.set(key, { who, mine, gm, what: [], ids: [], since: null, nudge: null });
    const row = rows.get(key);
    row.what.push(text); row.ids.push(w.prompt ?? (w.inst ? `${w.inst}:${w.key}` : null));      // FXN (D132): what each piece is about, so a card held back while the dice roll leaves the strip too (news-pure holdWaiting)
    if (facts.staff && Number.isFinite(w.at) && (row.since === null || w.at <= row.since)) {
      row.since = w.at;
      row.nudge = !gm && !mine && w.nudgeReq && users.some((u) => facts.online?.(u)) ? { label: t("ITAC.ui.nudge", { name: who }), tip: t("ITAC.ui.nudge.tip"), req: w.nudgeReq } : null;
    }
  }
  return [...rows.values()].sort((a, b) => Number(b.mine) - Number(a.mine));
}

/* ------------------------------------------------------------------ U1 / U2: the rolls this client owes, and the news of the table (U10 / U3)
   Both are DATA for whatever draws them (the dock's waiting line today): no markup, no placement here. */
export const usersText = (r, facts, t) => (r.users ?? []).map((u) => (u === "gm" ? t("ITAC.ui.who.gm") : facts.userName?.(u) ?? t("ITAC.Someone"))).join(", ") || t("ITAC.ui.who.gm");
/** May this client throw / accept / push that roll itself? A player: asked of it. Staff: the GM's own rolls ("gm": NPCs, absent players). */
export const rollMine = (r, facts) => (r.users ?? []).includes(facts.me) || (!!facts.staff && (r.users ?? []).includes("gm"));
/** The buttons of one roll row (desk-pure.rollRow). `act` is done on THIS client (main.mjs rollAct: the system's own roll, accept, push);
    `req` goes to the executor (the GM settling somebody else's roll). -> [{ id, label, tip, act? | req? }] */
export function rollButtons(r, facts, t) {
  const mine = rollMine(r, facts), ref = { inst: r.inst, key: r.key, rid: r.rid, messageId: r.messageId };
  if (r.state === "owed") return mine ? (facts.rollBusy?.(r.rid) ? [] : [{ id: "roll", label: t("ITAC.ui.rollbar.roll"), tip: null, act: { do: "roll", ...ref } }])
    : r.askReq ? [{ id: "ask", label: t("ITAC.ui.rollbar.ask"), tip: t("ITAC.ui.rollbar.ask.tip"), req: r.askReq }] : [];
  if (r.state !== "push") return [];
  /* U93: Push carries the mark of pushing and the bolt of stress (what a push may cost; how much is not known before the dice lie) */
  if (mine && r.messageId) return [{ id: "accept", label: t("ITAC.ui.rollbar.accept"), tip: t("ITAC.ui.rollbar.accept.tip"), act: { do: "accept", ...ref } }, { id: "push", label: t("ITAC.ui.rollbar.push"), tip: t("ITAC.ui.rollbar.push.tip"), marks: [{ mark: "push" }, { mark: "stress" }], act: { do: "push", ...ref } }];
  return r.acceptReq ? [{ id: "acceptFor", label: t(mine ? "ITAC.ui.rollbar.accept" : "ITAC.ui.rollbar.acceptFor"), tip: t("ITAC.ui.rollbar.accept.tip"), req: r.acceptReq }] : [];
}
/** -> [{ id, state, text, buttons }] : the rolls this client has to do something about */
export function rollsData(rows, facts, t) {
  return (rows ?? []).filter((r) => r.state !== "done" && rollMine(r, facts)).map((r) => {
    const roll = rollLabel(t, r.key, facts), busy = r.state === "owed" && !!facts.rollBusy?.(r.rid);
    const pool = rollPool(r, t, r.attr ? attrText(t, r.attr) : null);      // U55: where the dice of a roll this user owes come from
    return { id: `${r.inst}:${r.key}`, inst: r.inst, state: busy ? "rolling" : r.state, tip: pool ? poolTip(pool, t) : null, text: r.state === "push" ? t("ITAC.ui.rollbar.sixes", { roll, sixes: r.sixes ?? 0 }) : t(busy ? "ITAC.ui.rollbar.rolling" : "ITAC.ui.rollbar.owed", { roll, dice: r.dice ?? "?" }), buttons: rollButtons(r, facts, t),
      /* FXN (U162): how the row reads while its 3D dice are still in the air (news-pure holdRollsIn): the result and Push / Accept wait */
      ...(r.state === "push" ? { wait: { state: "rolling", text: t("ITAC.ui.rollbar.rolling", { roll, dice: r.dice ?? "?" }), buttons: [] } } : {}) };
  });
}
const newsNo = NewsP.newsNo;      // BH4-1: the seq of "n<seq>_<fight>", not every digit of the id
/* D123: a hazard is named by its kind or, for the engine's own damage, by what dealt it; never by the raw kind word */
function newsText(n, facts, t) {
  const who = n.unseen ? t("ITAC.ui.news.unseen") : n.actor ? nameOf(facts, n.actor, t) : "";
  /* FXE3 (U205): the fire roll of a round's start is told by its zone ("Zone 10: the fire goes out"), never as the bare question */
  const fireAt = n.action === "fireSpread" && typeof n.zone === "string" && n.zone ? zoneText(facts, t, n.zone) : null;
  const act = fireAt ? fireAt : n.unseen ? "" : n.counter ? t("ITAC.action.counterattack") : n.name ? String(n.name) : n.hazard ? t(n.hzCause ? `ITAC.ui.hz.cause.${n.hzCause}` : `ITAC.ui.hz.kind.${n.hazard}`, {}, t("ITAC.ui.hz.kind.fixed")) : n.action ? t(`ITAC.action.${n.action}`, {}, String(n.action)) : "";
  /* U110: what a challenge did is said as that ("Device: a blast"), and the GM's words about it follow the result */
  const fx = n.fx?.challenge ? `${nameOf(facts, n.fx.challenge, t)}: ${t(`ITAC.ui.effect.${n.fx.kind}`, {}, String(n.fx.kind))}` : null;
  const head = fx ?? [who, act].filter(Boolean).join(": ");
  if (n.kind === "nudge") return t(n.roll ? "ITAC.ui.news.nudge.roll" : "ITAC.ui.news.nudge");      // U59: the GM asks for the answer the table waits for
  if (n.kind === "ally") return t(n.team === "heroes" ? "ITAC.ui.news.allyGained" : "ITAC.ui.news.allyLost", { name: who, owner: nameOf(facts, n.owner, t) });      // FXR2 (FF8-D3): an ally whose owner left is back on its own side
  if (n.kind === "undo") return head ? t("ITAC.ui.news.undo", { what: head }) : t("ITAC.ui.news.undoAny");
  if (n.kind === "exception") {
    const note = n.note ? ` ("${String(n.note)}")` : "";
    if (!n.granted) return t("ITAC.ui.news.denied", { action: act || t("ITAC.card.exception") }) + note;
    return (n.ran === 1 ? t(n.held ? "ITAC.ui.news.granted.goes" : "ITAC.ui.news.granted.ran", { action: act }) : n.ran === 2 ? t("ITAC.ui.news.granted.hand") : t("ITAC.ui.news.granted.wait", { reason: reasonText(t, n.why ?? "busy") })) + note;
  }
  /* UXB (U141 / U146): a row says what the dice did to that character: the miss with the defence that made it, the damage (a hazard has
     no hit or miss, only what it dealt, "no damage" too), the minions that fell, a character put out of the fight */
  const rows = (n.rows ?? []).filter((r) => typeof r.hit === "boolean" || Number.isFinite(r.taken) || r.land).map((r) => {
    if (r.land && !Number.isFinite(r.taken) && typeof r.hit !== "boolean") return `${nameOf(facts, r.target, t)}: ${[t("ITAC.ui.news.land", { zone: zoneText(facts, t, r.land) }), r.seat ? t("ITAC.ui.news.thrownOut", { vehicle: nameOf(facts, r.seat, t) }) : null].filter(Boolean).join(", ")}`;      // FXP (U181)
    const verdict = typeof r.hit !== "boolean" ? null : r.hit ? t("ITAC.result.hit") : r.def ? t("ITAC.ui.news.missBy", { how: t(`ITAC.action.${r.def}`).toLowerCase() }) : t("ITAC.result.miss");
    /* FXR (U188): a hit that dealt nothing (armour took it all) says "no damage", and the Double Damage that doubled nothing is not told */
    const dealt = !Number.isFinite(r.taken) ? null : r.taken === 0 ? (r.hit === false ? null : t("ITAC.ui.news.noDamage")) : t(r.stress ? "ITAC.ui.news.stress" : "ITAC.ui.news.taken", { n: r.taken });
    /* U192 (UX review 2): what the hit did to the character (minions down, broken, the injury) comes before the stunts that made it: a
       line cut at its place's end loses the stunts' names (they stand in the tooltip), never "broken" or the injury */
    const bits = [verdict, dealt, r.out > 0 ? t("ITAC.ui.news.out", { n: r.out }) : null, r.down ? t("ITAC.status.broken").toLowerCase() : null, r.crit && Number.isFinite(r.crit.n) ? t("ITAC.float.crit", { n: r.crit.n, name: t(`ITAC.crit.${r.crit.id}`, {}, "") }) : null, r.fate ? t(`ITAC.ui.news.fate.${r.fate}`, {}, "") : null,      /* FXA2 (U198): an injury that kills says so */
      r.land ? t("ITAC.ui.news.land", { zone: zoneText(facts, t, r.land) }) : null, r.seat ? t("ITAC.ui.news.thrownOut", { vehicle: nameOf(facts, r.seat, t) }) : null,      // FXP (U181) where a knockback landed
      ...(r.stunts ?? []).filter((s) => !(s === "doubleDamage" && r.taken === 0)).map((s) => { const n = t(`ITAC.stunt.${s}`, {}, String(s)); return r.taken === 0 && (s === "stun" || s === "suppressed") ? t("ITAC.ui.news.noEffect", { what: n }) : n; })].filter(Boolean);      // D127; 2026-12-21: these two need damage [B2436], [B2517]
    return `${nameOf(facts, r.target, t)}: ${bits.join(", ")}`;
  });
  /* a hazard that hurt nobody says so once, with the names after it (four "no damage" in a row is one fact) */
  const none = (n.rows ?? []).filter((r) => typeof r?.hit !== "boolean" && r?.taken === 0 && !r.out && !r.down && !r.crit && !r.fate && !(r.stunts ?? []).length);      // SEAM: uxc's injury (D127) is a fact of its own too
  if (rows.length > 1 && none.length === rows.length) rows.splice(0, rows.length, `${t("ITAC.ui.news.noDamage")}: ${none.map((r) => nameOf(facts, r.target, t)).join(", ")}`);
  /* FXR (U188): a drive says where it went ("Drive: reaches Zone 7"), not only that it was done */
  const went = !rows.length && typeof n.to === "string" && n.to && ["done", "stopped"].includes(n.result) ? t(n.result === "stopped" ? "ITAC.ui.news.stopAt" : "ITAC.ui.news.reach", { zone: zoneText(facts, t, n.to) }) : null;
  const spread = fireAt && n.result === "spreads" && typeof n.to === "string" && n.to ? t("ITAC.ui.news.spreadTo", { zone: zoneText(facts, t, n.to) }) : null;
  const res = rows.length ? rows.join("; ") : spread ?? went ?? (n.result ? t(`ITAC.result.${n.result}`, {}, String(n.result)) : "");
  /* D113: what a reaction came to (Discretion, Warning Call, one the GM settled by hand) is said after the result */
  const rx = (Array.isArray(n.reacts) ? n.reacts : []).map((r) => t(`ITAC.ui.news.react.${r.result}`, { who: nameOf(facts, r.who, t), what: r.name ? String(r.name) : r.label ? t(r.label, {}, "") : "", about: r.about ? nameOf(facts, r.about, t) : "" }, "")).filter(Boolean);
  return [head, res].filter(Boolean).join(rows.length ? " > " : ": ") + (n.kind === "action" && fx && n.note ? ` ("${String(n.note)}")` : "") + (rx.length ? ` (${rx.join("; ")})` : "") + (n.forced ? ` (${t("ITAC.ui.news.forced")})` : "") + (n.undone ? ` (${t("ITAC.ui.news.undone")})` : "");
}
/** FXK2 (U209): the desk's "Fall" that came to nothing (one on a roof stays there [ANSF], one on the ground has nowhere to fall from):
    nothing changed, so no journal line, and the news line keeps a fall without a landing quiet (newsData). The GM who pressed it is
    told in words. `state` = the fight's state, `inst` = the answer's instance. -> the sentence, or null */
export function fallNote(state, inst, t, name) {
  const n = inst ? (state?.news ?? []).find((x) => x?.inst === inst && x.flow === "fall") : null;
  return n && (n.result === "onRoof" || n.result === "noFall") ? t(`ITAC.ui.fall.${n.result}`, { name: String(name ?? "") }) : null;
}
/** What the table was told lately, for a player (view.news; nothing for staff: the journal is theirs). own.newsSeen = the number of the
    last line this user put away. A plain move is on the map already and is left out. -> null | { id, text, tone, older: [text], seen } */
export function newsData(view, own, facts, t) {
  if (facts.staff) return null;
  /* UXB (U141): a line stands through its own turn and the next (own.newsFrom: ui/news-pure.mjs newsWindow), not for the rest of the round */
  /* BH4-1: what this user put away counts only for the lines of the same fight (own.newsSeen = news-pure markOf) */
  const fight = NewsP.fightOfList(view?.news), kept = NewsP.seenNo(own?.newsSeen, fight);
  const round = view?.round ?? 0, seen = Math.max(kept, Number(own?.newsFrom) || 0);
  const list = (view?.news ?? []).filter((n) => newsNo(n) > seen && (n.round == null || n.round >= round - 1) && !NewsP.chaseGone(n, view) && !(n.kind === "action" && ["move", "forced", "fall", "release", "seat"].includes(n.flow) && !(n.rows ?? []).some((r) => typeof r.hit === "boolean" || r.land)));      // FXP (U181): a knockback's landing is told
  /* a line that stands brings the lines it set off along (the counter closes first, so its number may be under the window) */
  const insts = new Set(list.map((n) => n.inst).filter(Boolean));
  for (let more = true; more;) { more = false; for (const n of view?.news ?? []) if (typeof n?.parent === "string" && insts.has(n.parent) && newsNo(n) > kept && !list.includes(n)) { list.push(n); if (n.inst) insts.add(n.inst); more = true; } }
  list.sort((a, b) => newsNo(a) - newsNo(b));
  if (!list.length) return null;
  /* an attack and the counterattack that answered it are told together; one hazard on several characters is one line (news-pure groups) */
  const told = NewsP.groups(list).map(NewsP.merged), lastG = told[told.length - 1], head = lastG[0], mine = (id) => !!id && Object.keys(view?.knowledge ?? {}).includes(id);
  const hurt = lastG.some((x) => (x.rows ?? []).some((r) => (r.hit || (typeof r.hit !== "boolean" && r.taken > 0)) && mine(r.target))), scored = lastG.some((x) => mine(x.actor) && (x.rows ?? []).some((r) => r.hit));
  const tone = head.kind === "nudge" ? "nudge" : head.kind === "exception" ? (head.granted ? "good" : "bad") : head.kind === "undo" || head.undone ? "warn" : hurt ? "bad" : scored ? "good" : "info";
  const say = (g) => g.map((n) => newsText(n, facts, t)).join(" · ");
  return { id: lastG.reduce((a, b) => (newsNo(b) > newsNo(a) ? b : a)).id, kind: head.kind, text: say(lastG), tone, icon: NEWS_ICON[tone] ?? NEWS_ICON.info, older: told.slice(-4, -1).reverse().map(say), seen: NewsP.markOf(fight, Math.max(...lastG.map(newsNo))), label: t("ITAC.ui.news.dismiss") };
}
