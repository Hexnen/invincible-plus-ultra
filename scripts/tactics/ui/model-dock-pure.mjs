/* scripts/tactics/ui/model-dock-pure.mjs -- the player's dock: kit, prices, slots, vitals, the declare / move / door / mine panels and dockData.
   Moved unchanged out of model-pure.mjs by cleanup C7 (IPU-28); model-pure.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Pure like model-pure.mjs (no Foundry or browser globals, node-tested in check-ui.mjs). */
import { dice } from "../../rules/index.mjs";
import * as Lg from "../ledger-pure.mjs";
import { outOf } from "../desk-pure.mjs";
import * as Keys from "./keys-pure.mjs";
import { whyOf, whyLine, poolTip, chaseT } from "./feedback-pure.mjs";
import * as Sg from "./signs-pure.mjs";
import { has, cap, marks, labelOf, reasonText, whyText, MOVE, moveWhy, wayWhy, costText, attrText, attrAccText, nameOf, zoneText, bare, attrsFor, oddsFor, targetsFor, approachOf, waitingData, rollsData, newsData } from "./model-pure.mjs";
import { rollLabel, comboLabel, instText, askData } from "./model-ask-pure.mjs";
import { STATE_ICON } from "./model-desk-pure.mjs";

/* ------------------------------------------------------------------ the player's dock */
/* P6: an action of the character's own sheet reads as "Sniper: Aim"; a plain use as the item's name; a switch says what it is now */
export const kitLabel = (t, a) => { const act = labelOf(t, a.label), k = String(a.label ?? "").split(".").pop(); return !a.name ? act : k === "toggle" ? t(a.fxOn ? "ITAC.ui.kit.on" : "ITAC.ui.kit.offNow", { name: a.name }) : k === "use" || act.toLowerCase() === String(a.name).toLowerCase() ? a.name : t("ITAC.ui.kit.name", { name: a.name, act }); };
const actLabel = (t, a) => (a.kit ? kitLabel(t, a) : labelOf(t, a.label));
/* U49: an ability of the sheet as its two halves: the thing it belongs to (the power, the talent: said ONCE per entry of the list) and
   the use itself. `of` = the item's own name (the bar's kitRows); a use that is just the item reads as the item alone. -> { name, use | null } */
export function kitParts(t, a, of = null) {
  const full = kitLabel(t, a), item = String(of ?? "").trim(), low = full.toLowerCase(), il = item.toLowerCase();
  if (!item || low === il) return { name: full, use: null };
  for (const sep of [": ", " - ", " \u2013 "]) if (low.startsWith(il + sep)) return { name: item, use: full.slice(item.length + sep.length).trim() || null };
  return { name: item, use: full };
}
/* U50: what a thing costs, in words. What takes no action says so in a whole sentence, with what it still costs (the user asked: "what
   does 'No action' mean, is it free?"); a full or a quick action is named with its price beside it. */
export const isFree = (cost) => cost === "none" || cost === "free";
/* FXP (U183): `also` = a second unit the action takes besides its own (a charge: a full AND a quick action [B2490]), said with it */
const alsoOf = (also) => (also === "full" || also === "quick" ? also : null);
export function priceWords(t, cost, stress = 0, also = null) {
  const n = Number(stress) || 0;
  if (isFree(cost)) return n > 0 ? t("ITAC.ui.free.costs", { n }) : t("ITAC.ui.free.only");
  return [[costText(t, cost), alsoOf(also) ? costText(t, also) : null].filter(Boolean).join(" + "), n > 0 ? t("ITAC.ui.stress", { n }) : null].filter(Boolean).join(", ");
}
/* U93: THE PRICE AS MARKS (scripts/kit.mjs: one language of cost for every surface). A surface draws `unit` (full | quick | none | gm),
   `out` (taken out of turn: the hook before the bar) and `stress` as marks and never writes the words beside them; the words are the
   NAMES of the marks: `parts` (each mark with its name, the price line of a tooltip) and `say` (one string, for a screen reader).
   -> null (nothing known to draw) | { unit, out, stress, parts: [{ mark, out?, n?, name }], say } */
export const PRICE_UNITS = Object.freeze(["full", "quick", "none", "gm"]);
export function priceOf(t, cost, stress = 0, { out = false, also = null } = {}) {
  const unit = cost === "free" ? "none" : PRICE_UNITS.includes(cost) ? cost : null, n = Number(stress) || 0;
  if (!unit && !n) return null;
  const outOf = !!out && (unit === "full" || unit === "quick"), parts = [];
  if (unit) parts.push({ mark: unit, out: outOf, name: outOf ? `${t("ITAC.ui.cost.out")}: ${costText(t, unit)}` : costText(t, unit) });
  if (unit && alsoOf(also)) parts.push({ mark: also, out: outOf, name: costText(t, also) });      // FXP (U183): the second unit, its own mark
  if (n > 0) parts.push({ mark: "stress", n, name: t("ITAC.ui.cost.stress") });
  return { unit, out: outOf, stress: n, parts, say: parts.map((p) => (p.n ? `${p.name}: ${p.n}` : p.name)).join(", ") };
}
export const instTitle = (t, i) => (i.label?.name ? kitLabel(t, i.label) : labelOf(t, `ITAC.action.${i.action}`));     // P6: a running action of the sheet is called by its own name
export const CAT_ORDER = ["power", "boost", "limit", "talent", "drawback", "gear"];
/* U49: the columns of the abilities list. An entry (a power with its uses) is never cut in two; a column holds KIT_LINES lines (a row
   is one line, the name over several uses one more), an entry longer than that stands alone. -> [[entry index]] */
export const KIT_LINES = 6;
export function kitCols(entries) {
  const cols = []; let room = 0;
  entries.forEach((e, i) => { const n = e.rows.length + (e.rows.length > 1 ? 1 : 0); if (!cols.length || n > room) { cols.push([]); room = KIT_LINES; } cols[cols.length - 1].push(i); room -= n; });
  return cols;
}
export const GROUPS = Object.freeze(["attack", "move", "act", "power", "free"]);
export const groupOf = (a) => (a.kind === "custom" || a.tags?.includes("power") ? "power" : a.flow === "attack" || a.tags?.includes("attack") ? "attack" : a.flow === "move" || a.flow === "barrier" || a.tags?.includes("move") ? "move" : a.cost === "free" ? "free" : "act");

/* U31 [B2289] [B2291]: the two slots of a turn (ledger-pure.slots: the big one is the full action or a second quick one, the small one the
   quick action), and a further unit only when the character has one (Quickness, a defence grant, the GM's word).
   -> [{ key: "a" | "b" | "g:<id>", kind: "full" | "quick", unit, state, as, extra, label, tip, req }] */
export function slotsOf(bar, t) {
  const b = bar?.budget;
  if (!b) return [];
  const word = (u) => t(`ITAC.ui.pip.${u}`, {}, String(u ?? ""));
  const base = Lg.slots(b).map((s) => {
    const big = s.id === "A", kind = big ? "full" : "quick";
    const tipKey = s.state === "used" ? (big && s.as === "quick" ? "usedQuick" : "used") : s.state === "open" ? (s.only ? "openQuick" : "open") : "lost";
    return { key: big ? "a" : "b", kind, unit: s.unit, state: s.state, as: s.as ?? null, extra: false, label: word(s.only ?? kind), tip: t(`ITAC.ui.slot.${big ? "a" : "b"}.${tipKey}${tipKey !== "lost" && !bar.markReq ? ".ro" : ""}`),      /* ANSH (CU8): no hand marks, no click in the tip */
      req: s.state === "lost" ? null : bar.markReq?.(s.unit, s.state === "open") ?? null };
  });
  const more = (b.grants ?? []).filter((g) => (g.state === "open" || g.state === "pending") && (g.unit === "full" || g.unit === "quick")).map((g) => ({ key: `g:${g.id}`, kind: g.unit, unit: g.unit, state: g.state, as: null, extra: true,
    label: t("ITAC.ui.grant", { unit: word(g.unit) }), tip: [t("ITAC.ui.grant", { unit: word(g.unit) }), g.stress ? t("ITAC.ui.stress", { n: g.stress }) : null, g.state === "pending" ? t("ITAC.ui.slot.pending") : null].filter(Boolean).join(". "), req: null }));
  return [...base, ...more];
}
/* U30: WHAT AN ACTION WOULD SPEND, shown on hover where the resource lives (the slot, the Resolve bar). Built only from the bar of a
   combatant this user drives (never from another's ledger). -> { slot: "a" | "b" | "g:<id>" | null, forfeits, stress } | null */
const slotKey = (grant) => (grant === Lg.BASE_A ? "a" : grant === Lg.BASE_B ? "b" : grant ? `g:${grant}` : null);
/** an action of the bar: the unit the ledger itself named for it (desk-pure.barModel `pay`) */
export function pvOf(a) {
  if (!a || a.disabled) return null;
  const slot = slotKey(a.pay?.grant), stress = (Number(a.stress) || 0) + (Number(a.pay?.stress) || 0);
  return slot || stress ? { slot, forfeits: !!a.pay?.forfeitsFull, stress } : null;
}
/** a thing with a cost of its own (a way of moving, an answer on a card): the order the ledger pays in [L1] [L3]: the quick unit, then the big one, then a grant */
export function pvCost(bar, cost, stress = 0) {
  const sl = bar?.budget ? Lg.slots(bar.budget) : [], open = (i) => sl[i]?.state === "open";
  const grant = (u) => (bar?.budget?.grants ?? []).find((g) => g.state === "open" && g.unit === u) ?? null;
  let slot = null, forfeits = false, extra = 0;
  const viaGrant = (u) => { const g = grant(u); if (g) { slot = `g:${g.id}`; extra = Number(g.stress) || 0; } };
  if (cost === "full") { if (open(0) && !sl[0].only) slot = "a"; else viaGrant("full"); }
  else if (cost === "quick") { if (open(1)) slot = "b"; else if (open(0)) { slot = "a"; forfeits = !sl[0].only; } else viaGrant("quick"); }
  const n = (Number(stress) || 0) + extra;
  return slot || n ? { slot, forfeits, stress: n } : null;
}
/* Health and Resolve of the driven character (facts.vitals answers only for a sheet this user may read) */
export function vitalsOf(facts, cid, t) {
  const v = facts.vitals?.(cid) ?? null;
  if (!v) return [];
  const group = facts.c?.(cid)?.kind === "minions";      // U99: a group's Health is its count, said apart (membersOf); the system's top of ten is no fact of it
  return [["health", v.health, v.maxHealth], ["resolve", v.resolve, v.maxResolve]].filter(([id, n, max]) => !(group && id === "health") && Number.isFinite(n) && Number.isFinite(max) && max > 0)
    .map(([id, n, max]) => ({ id, v: Math.max(0, n), max, label: t(`ITAC.ui.vital.${id}`), say: t("ITAC.ui.vital.of", { label: t(`ITAC.ui.vital.${id}`), v: Math.max(0, n), max }) }));
}
/* U99: how many of a minion group stand (its Health [B2827]), for a group this user drives -> { n, label } | null */
export function membersOf(facts, cid, t) {
  if (facts.c?.(cid)?.kind !== "minions") return null;
  const v = facts.vitals?.(cid) ?? null;
  return v && Number.isFinite(v.health) ? { n: Math.max(0, v.health), label: t("ITAC.ui.unit.members", { n: Math.max(0, v.health) }) } : null;
}
/* the picture of an action: its own id, or for something of the sheet its category (dom.mjs has the glyphs) */
/* U63: the tone of the news line is told by its PICTURE too, never by its colour alone */
export const NEWS_ICON = Object.freeze({ info: "fa-comment-dots", good: "fa-circle-check", bad: "fa-triangle-exclamation", warn: "fa-rotate-left", nudge: "fa-bell" });
const iconOf = (a) => (a.kit ? `kit:${a.kit.cat}` : a.id);
/* everything a tooltip says about an action: its name, what it costs, and when it cannot be done why */
/* U54 / U68: `why` = feedback-pure.whyOf ({ text, fix }): the tooltip then draws the reason and what to do about it apart from the price */
export const tipOf = (title, cost, why = null, lines = [], price = null) => ({ title, cost: cost || null, ...(price ? { price } : {}), lines: lines.filter(Boolean), note: null, ...(why && typeof why === "object" ? { why } : why ? { why: { text: String(why), fix: null } } : {}) });
/* the price line of a tooltip: under a reason it says that it is the price ("Costs: full action"), so the two cannot be read as one */
export const tipCost = (t, cost, stress, why, also = null) => { const p = priceWords(t, cost, stress, also); return why && p && !isFree(cost) ? t("ITAC.ui.tip.cost", { cost: p }) : p; };
/* U93: the same price line as marks, each with its name (dom.mjs tipHtml draws the pairs; `cost` above stays the words a screen reader
   is told). `lead`: under a reason the line says that it is the price; `tail`: words that close the line (the attribute rolled);
   `later`: what takes no action may still cost Resolve by what it leads to (U50). */
export const tipPrice = (t, cost, stress, why, o = {}) => { const p = priceOf(t, cost, stress, o);
  return p ? { lead: why && !isFree(cost) ? t("ITAC.ui.tip.costLead") : null, parts: p.parts, ...(o.tail ? { tail: o.tail } : {}), ...(isFree(cost) && !p.stress ? { later: t("ITAC.ui.free.later") } : {}) } : null; };
function extrasOf(bar, t, facts = {}) {
  const out = [];
  for (const g of bar.budget?.grants ?? []) if (g.state !== "used" && g.state !== "refused" && g.unit !== "full" && g.unit !== "quick") out.push({ kind: "grant", label: t("ITAC.ui.grant", { unit: t(`ITAC.ui.pip.${g.unit}`, {}, String(g.unit ?? "")) }), tip: g.stress ? t("ITAC.ui.stress", { n: g.stress }) : "", stress: Number(g.stress) || 0 });      // a full or quick unit is a slot (slotsOf)
  for (const k of bar.tokens ?? []) out.push({ kind: "token", label: t("ITAC.ui.bonusDice", { n: k.dice }), tip: t(`ITAC.mod.${k.source?.name}`, {}, String(k.source?.name ?? "")) + (k.needsGm ? ` (${t("ITAC.ui.needsGm")})` : "") });
  /* U22: a status that somebody else keeps up says who (held: the holder; holding: the one held); a name the viewer is not shown reads "somebody" */
  const st = facts.view?.statuses?.[bar.combatant] ?? [], other = (id) => (id && facts.view?.ledger?.[id] && facts.c?.(id) ? facts.c(id).name : t("ITAC.Someone"));
  for (const s of bar.statuses ?? []) { const d = st.find((x) => x.id === s)?.data ?? {};
    out.push({ kind: "status", id: s, icon: STATE_ICON[s] ?? "fa-circle-dot", label: t(`ITAC.status.${s}`, {}, cap(s)), tip: s === "grappled" ? t("ITAC.ui.status.heldBy", { name: other(d.by) }) : s === "grappling" && d.held ? t("ITAC.ui.status.holds", { name: other(d.held) }) : s === "carried" && d.by ? t("ITAC.ui.status.carriedBy", { name: other(d.by) }) : "" }); }
  return out;
}
/* what an attack is made with and how [P4]: the weapon (slugfest: bare hands or a melee weapon; shooting: a weapon with a range), and the options of
   the declaration the rules give it: wrecking the zone (a slugfest blow), an area or full auto (a weapon or an entry that has it). The executor
   judges every one of them again; this only keeps impossible choices off the panel.
   -> { weapons: { label, empty, items } | null, opts: [{ id, label, tip, on }], maxTargets, decl, dice: [{ label, dice }], why, notes: [text] } */
const FULL_AUTO_MAX = 12;
function armsOf(bar, a, own, facts, t) {
  /* FXA2 (D194): an action of the sheet that takes several targets (Mass Healing: 1-4 allies [B1934]) keeps as many as its entry allows;
     every other non-attack keeps one (a second pick replaces the first) */
  const none = { weapons: null, opts: [], maxTargets: a.flow !== "attack" && Number(a.targetMax) > 1 ? Math.min(12, Math.trunc(Number(a.targetMax))) : 1, decl: {}, dice: [], why: null, notes: [] };      // PWC (PW012): no more than 12
  if (a.flow !== "attack") return none;
  const shooting = a.attack === "shooting", melee = a.attack === "slugfest", grapple = a.attack === "grapple";      // PWA (PW048): a grapple may be made with the plants of Plant Control [B1779]
  const list = a.unarmed ? [] : shooting || melee ? (facts.weapons?.(bar.combatant) ?? []).filter((w) => w.state !== "off" && !w.reactOnly && (shooting ? Array.isArray(w.range) : !Array.isArray(w.range))) : grapple ? (facts.weapons?.(bar.combatant) ?? []).filter((w) => w.state !== "off" && !w.reactOnly && w.grip) : [];
  const ids = [...(melee || grapple ? ["unarmed"] : []), ...list.map((w) => w.id)];
  const wname = (x) => `${x.name}${x.tag ? ` + ${x.tag}` : ""}${x.opt ? ` (${t(`ITAC.kit.opt.${x.opt}`, {}, x.opt)})` : ""}${x.alt ? ` (${t("ITAC.kit.opt.alt", { attr: attrAccText(t, x.alt) })})` : ""}`;      // P6: a power's attack and its variants; PWC (PW007): rolled with the attack's own attribute
  const sel = ids.includes(own.weapon) ? own.weapon : ids[0] ?? null, w = list.find((x) => x.id === sel) ?? null;
  const rangeText = (x) => (Array.isArray(x.range) ? t(x.range[0] === x.range[1] ? "ITAC.ui.weapon.rangeOne" : "ITAC.ui.weapon.range", { min: x.range[0], max: x.range[1] }) : null);
  const tipOf = (x) => [x.bonus ? t("ITAC.ui.weapon.bonus", { n: x.bonus }) : null, x.damage != null ? t("ITAC.ui.weapon.damage", { n: x.damage }) : null, rangeText(x), x.sharp ? t("ITAC.ui.weapon.sharp") : null, x.stunEffect ? t("ITAC.ui.weapon.stunEffect") : null, x.singleUse ? t("ITAC.ui.weapon.singleUse") : null, x.noMove ? t("ITAC.ui.weapon.noMove") : null,
    x.noDamage ? t("ITAC.ui.weapon.noDamage") : null, x.toStress ? t("ITAC.ui.weapon.toStress") : null, x.onHit?.status ? t("ITAC.ui.weapon.gives", { status: t(`ITAC.status.${x.onHit.status}`, {}, x.onHit.status) }) : x.onHit?.stun ? t("ITAC.ui.weapon.stun") : null,
    x.attr ? attrText(t, x.attr) : null, x.stress ? t("ITAC.ui.stress", { n: x.stress }) : null].filter(Boolean).join(", ");
  /* U93: what a weapon brings in numbers is written with the marks (bonus dice, damage, the least and the greatest range, its price in
     stress), each with its name; what it does besides stays in words. `say` is all of it in words, for a screen reader. */
  const factsOf = (x) => [x.bonus ? { mark: "dice", n: `+${x.bonus}`, name: t("ITAC.ui.fact.dice") } : null, x.damage != null ? { mark: "damage", n: x.damage, name: t("ITAC.ui.fact.damage") } : null,
    /* ANSH (FXJ-4, the user 2026-11-12): a range of two ends is one mark too, "Range" with the span ("0–2"); its tooltip says both ends */
    ...(Array.isArray(x.range) ? [x.range[0] === x.range[1] ? { mark: "range", n: x.range[1], name: t("ITAC.ui.fact.range") } : { mark: "range", n: `${x.range[0]}–${x.range[1]}`, name: t("ITAC.ui.fact.range") }] : []),
    x.stress ? { mark: "stress", n: x.stress, name: t("ITAC.ui.cost.stress") } : null].filter(Boolean);
  const restOf = (x) => [x.sharp ? t("ITAC.ui.weapon.sharp") : null, x.stunEffect ? t("ITAC.ui.weapon.stunEffect") : null, x.singleUse ? t("ITAC.ui.weapon.singleUse") : null, x.noMove ? t("ITAC.ui.weapon.noMove") : null,
    x.noDamage ? t("ITAC.ui.weapon.noDamage") : null, x.toStress ? t("ITAC.ui.weapon.toStress") : null, x.onHit?.status ? t("ITAC.ui.weapon.gives", { status: t(`ITAC.status.${x.onHit.status}`, {}, x.onHit.status) }) : x.onHit?.stun ? t("ITAC.ui.weapon.stun") : null,
    x.attr ? attrText(t, x.attr) : null].filter(Boolean).join(", ");
  const wtip = (x) => { const facts = factsOf(x), rest = restOf(x); return facts.length || rest ? { say: tipOf(x), ...(facts.length ? { facts } : {}), lines: rest ? [rest] : [] } : null; };
  const weapons = ids.length > 1 || shooting ? { label: t("ITAC.ui.weapon"), empty: ids.length ? null : t("ITAC.ui.weapon.none"),
    items: ids.map((id) => { const x = list.find((y) => y.id === id); return { id, name: x ? wname(x) : t("ITAC.ui.weapon.unarmed"), tip: x ? wtip(x) : null, picked: id === sel }; }) } : null;
  const can = { wreck: a.id === "slugfest" && !w?.always && !facts.wrecked?.(bar.combatant),      /* U102: not for a zone wrecked already (the refusal came only after the click) */
    area: a.area || !!w?.area, fullAuto: shooting && (a.fullAuto || !!w?.fullAuto) };
  const on = { wreck: can.wreck && !!own.opts?.wreck, area: can.area && !!own.opts?.area, fullAuto: can.fullAuto && !!own.opts?.fullAuto && !own.opts?.area };
  /* U85: an option is a picture; its name and what it does are its tooltip (the line that used to appear under a switched-on option says nothing the tooltip does not, except for full auto, whose line is carried there) */
  const opts = ["wreck", "area", "fullAuto"].filter((k) => can[k]).map((k) => ({ id: k, label: t(`ITAC.ui.arm.${k}`), tip: { title: t(`ITAC.ui.arm.${k}`), lines: [t(`ITAC.ui.arm.${k}.tip`), ...(k === "fullAuto" ? [t("ITAC.ui.arm.fullAuto.note")] : [])] }, on: on[k] }));
  return { weapons, opts, maxTargets: on.fullAuto ? FULL_AUTO_MAX : w?.several > 1 ? w.several : w?.quake > 1 ? w.quake : 1,      // PWC: Multiple Snares (PW006), a quake over several zones, one target named per zone (PW018)
    decl: { ...(w ? { weapon: w.id } : {}), ...(on.wreck ? { wreck: true } : {}), ...(on.area ? { area: true } : {}), ...(on.fullAuto ? { fullAuto: true } : {}) },
    attr: w?.attr ?? null, dice: w?.bonus ? [{ label: w.name, dice: w.bonus }] : [], why: shooting && !w ? t("ITAC.ui.weapon.none") : null,
    notes: [on.wreck ? t("ITAC.ui.arm.wreck.note") : null, on.area ? t("ITAC.ui.arm.area.note") : null, on.fullAuto ? t("ITAC.ui.arm.fullAuto.note") : null].filter(Boolean) };
}
/* U55: a pool is its number; where the dice come from is its tooltip (feedback-pure.poolTip), nothing is spelled out beside it */
const poolOf = (pool, t) => ({ ...pool, tip: poolTip(pool, t) });
/* the panel above the bar: what the selected action needs before it can be declared (or why it cannot be, and the way to ask) */
function declarePanel(bar, a, own, facts, t) {
  /* U93: the price beside the name is its marks (`price`: priceOf); `cost` is the same price in words, for a screen reader */
  const title = actLabel(t, a), price = priceOf(t, a.cost, a.stress, { also: a.also }), cost = price?.say ?? "";
  if (a.disabled && (facts.staff || a.flow === "move" || a.flow === "barrier")) {      // (a move names its place on the map, a door on its row: their panels cannot be drawn for an action the bar refuses)
    /* the bar's reasons (not your turn, busy, nothing left to pay with) are refused by "declare" outright, so the way round them is the
       free-standing request to the GM; the action and the targets meant ride in its words */
    const names = (own.targets ?? []).map((id) => facts.view?.ledger?.[id] && facts.c?.(id)?.name).filter(Boolean).join(", ");
    return { kind: "blocked", action: a.id, title, cost, price, unit: a.cost, stress: Number(a.stress) || 0, reason: whyText(t, a.disabled), text: own.text ?? "", placeholder: t("ITAC.ui.exception.placeholder"),
      submit: { label: t("ITAC.ui.exception.ask"), disabled: (own.text ?? "").trim() ? null : t("ITAC.ui.exception.needText"), req: (own.text ?? "").trim() ? bar.exception.req(`${title}${names ? ` (${names})` : ""}: ${own.text.trim()}`.slice(0, 400), null, { reason: a.disabled }) : null } };
  }
  const arm = armsOf(bar, a, own, facts, t);
  /* P5 (flow "act"): the attribute the player names, a target that may be left out (the action is then about the actor), a few words for the GM */
  const list = a.attrs ?? [], chooser = list.length > 1, mineA = attrsFor(facts, bar.combatant) ?? {};
  const best = list.length === 2 ? list.slice().sort((x, y) => (Number(mineA[y]) || 0) - (Number(mineA[x]) || 0))[0] : null;
  const attr = chooser ? (list.includes(own.attr) ? own.attr : a.attrOptional ? null : best) : a.attr;
  const attrs = chooser ? { label: t("ITAC.ui.attrPick"), hint: attr ? null : t(a.attrOptional ? "ITAC.ui.attr.noRoll" : "ITAC.ui.need.attr"),
    items: list.map((id) => ({ id, label: attrText(t, id), dice: Number.isFinite(Number(mineA[id])) ? Number(mineA[id]) : null, picked: id === attr })) } : null;
  const wantsTarget = a.needsTarget || a.optTarget, carries = (id) => !a.about || (facts.view?.statuses?.[id] ?? []).some((s) => s.id === a.about);
  const pool0 = wantsTarget ? targetsFor(a, facts, bar.combatant) : [], fit = pool0.filter((r) => carries(r.id)), all = wantsTarget ? (fit.length ? fit : pool0) : null;
  const lone = all && ["challenge", "vehicle"].includes(a.targetWho) && all.length === 1 ? [all[0].id] : null;      // P7: one challenge, one vehicle: nothing to pick
  const picked = lone ?? (own.targets ?? []).filter((id) => all?.some((x) => x.id === id)).slice(-arm.maxTargets);
  const targets = all ? all.map((r) => ({ id: r.id, name: r.name, img: r.img, likely: r.likely, picked: picked.includes(r.id), note: r.unseen ? t("ITAC.reason.unseen") : null })) : null;
  const ap = a.flow === "challenge" ? approachOf(facts, picked[0], own, bar, t) : null;
  /* P6: only the dice that can go on THIS roll are offered (a +2 for a FIGHTING attack is not a choice on a shot, nor on an action without a roll) */
  const rAttr = ap?.attr ?? arm.attr ?? attr ?? null, rKind = a.flow === "attack" ? "attack" : "other", rolls = a.flow === "attack" || a.flow === "challenge" || !!rAttr || chooser;
  const fits = (k) => rolls && !k.forced && !k.standing && (!k.scope?.rolls?.length || k.scope.rolls.includes(rKind)) && (!k.scope?.attrs?.length || !rAttr || k.scope.attrs.includes(rAttr));
  const tokens = (bar.tokens ?? []).filter(fits).map((k) => ({ id: k.id, label: t("ITAC.ui.bonusDice", { n: k.dice }), source: t(`ITAC.mod.${k.source?.name}`, {}, String(k.source?.name ?? "")), needsGm: !!k.needsGm, picked: (own.tokens ?? []).includes(k.id) }));
  /* P6: the choice an ability asks for (a plan, good or bad luck, how much) */
  const pickId = a.pick?.includes(own.choice) ? own.choice : a.pick?.length === 1 ? a.pick[0] : null;
  const choice = a.pick?.length ? { label: t("ITAC.ui.kit.choice"), hint: a.kit?.state === "assist" && facts.staff ? t("ITAC.ui.kit.gmWord") : null, items: a.pick.map((id) => ({ id, label: comboLabel(t, id), picked: id === pickId })) } : null;
  const text = (own.text ?? "").trim();
  const needsZone = a.flow === "fastball" || a.flow === "drive";      // drive (P7): where the vehicle goes
  const decl = { ...(wantsTarget ? { targets: picked.slice() } : {}), ...arm.decl, ...(chooser && attr ? { attr } : {}), ...(a.wantsText && text ? { text } : {}), ...(needsZone && own.to ? { to: own.to } : {}), ...((own.tokens ?? []).length ? { tokens: own.tokens.slice() } : {}), ...(a.needsText ? { text } : {}), ...(ap?.decl ?? {}), ...(pickId ? { opt: pickId } : {}) };
  /* THE POOL: the engine's own answer for this very declaration (op "preview": the builder the roll uses, the flows' preview), so the
     panel, the reaction card, "in progress" and the dice thrown say one number. facts.preview is asked by main.mjs through the relay
     and remembered; until it answers, and where nobody can know yet (no target), no number is shown rather than a guess. */
  const pv = facts.preview?.(bar.combatant, { ...decl, action: a.id }) ?? null;
  /* W1 (U33 / U34 / U13): THE TARGETS ARE CHOSEN ON THE MAP. facts.reach asks the engine (op "preview" with `of`) about every candidate
     of this very declaration: the answer of the legality the declaration will meet, the dice of the roll, what a hit would do. One
     question per change of the declaration or of the fight (never per mouse move; the words typed for the GM are not part of it).
     A target that stands on this user's map (`map`) is marked there and has no chip in the panel; a chosen one the engine refuses
     shows the reason at once, with the way to ask, before anything is declared. Nothing is marked until the engine answered.
     FXV (P9-13): asked without a map too: a chip of a target out of reach is marked at once (dashed, its reason as the tooltip), not
     refused only after "Declare"; it can still be picked, which opens the reason with the way to ask for an exception. */
  const { targets: tg0, text: tx0, ...core } = decl;
  /* D52: a declaration of several targets (full auto) is asked about WITH the ones already chosen: the dice over each token are then
     those of the one roll at all of them, and a candidate the chosen ones rule out (another zone) is refused before "Declare" */
  const reach = all?.length && !lone ? facts.reach?.(bar.combatant, { ...core, action: a.id, ...(arm.maxTargets > 1 && picked.length ? { targets: picked.slice() } : {}) }, all.map((r) => r.id)) ?? null : null;
  const oddsOf = (n, tgt, def) => oddsFor(a, n, tgt, facts, t, def);
  if (targets) for (const x of targets) {
    const r = reach?.[x.id] ?? null;
    x.map = !!facts.board && !!facts.onMap?.(x.id);
    x.reach = r ? (r.ok ? "in" : "out") : reach && x.note ? "out" : null;
    const w = r && !r.ok ? whyOf(t, r.reason, r.params, { staff: facts.staff }) : x.reach === "out" ? whyOf(t, "unseen", {}, { staff: facts.staff }) : null;
    x.why = whyLine(w); x.whyText = w?.text ?? null;      // U54: over the token the reason and what to do about it; in the panel (the way to ask stands there) the reason alone
    x.odds = r?.ok ? oddsOf(r.dice, x.id, r.def) : null;
    x.hit = r?.ok ? r.hit ?? null : null;
  }
  const early = (targets ?? []).find((x) => x.picked && x.reach === "out") ?? null, onMap = (targets ?? []).some((x) => x.map);
  /* D49: dice that still wait for the GM's word are listed apart and are not in the total */
  const pool = pv && Number.isFinite(pv.dice) ? { total: pv.dice, parts: [{ id: pv.attr ?? "base", dice: pv.base ?? 0 }, ...(pv.mods ?? []).map((m) => ({ label: t(`ITAC.mod.${String(m.source).split(":")[0]}`, {}, String(m.source)), dice: m.dice })),
    ...(pv.pending ?? []).map((m) => ({ label: `${t(`ITAC.mod.${String(m.source).split(":")[0]}`, {}, String(m.source))} (${t("ITAC.ui.needsGm")})`, dice: m.dice, pending: true }))], pending: (pv.pending ?? []).reduce((n, m) => n + m.dice, 0) } : null;
  const chance = pool && !onMap ? oddsOf(pool.total, picked[0], pv.def) : null;      // W1: with the targets on the map the chance stands over each token, not in the panel
  /* U85: WHAT IS STILL MISSING is marked where it is chosen (the empty target place in the head, the caption of the group); the words are the tooltip of Declare */
  const need = arm.why ? "weapon" : choice && !pickId ? "choice" : a.needsTarget && !picked.length ? "target" : chooser && !attr && !a.attrOptional ? "attr" : needsZone && !own.to ? "zone" : a.needsText && !text ? "text" : ap?.why ? "approach" : null;
  const why = arm.why ?? (choice && !pickId ? t("ITAC.ui.need.choice") : a.needsTarget && !picked.length ? t("ITAC.ui.need.target") : chooser && !attr && !a.attrOptional ? t("ITAC.ui.need.attr") : needsZone && !own.to ? t("ITAC.ui.need.zone") : a.needsText && !text ? t("ITAC.ui.need.text") : ap?.why ?? null);
  /* the executor refused this very declaration as against the rules (out of reach, no line of sight...): the reason stays in the panel
     with the way round it, a declaration that carries a request for an exception (a card on the GM desk; the GM's own goes there too) */
  const ref = own.refused && own.refused.action === a.id && own.refused.key === (needsZone ? own.to ?? "" : picked.join(",")) ? own.refused : early ? { early: 1 } : null;      // FXP (D164): a declaration of a zone (drive, fastball) is refused for that zone (main.mjs keys it so)
  const refused = ref ? { reason: ref.early ? early.whyText : whyText(t, ref.reason, ref.params), text: facts.staff ? null : own.why ?? "", placeholder: t("ITAC.ui.exception.placeholder"),
    submit: { label: facts.staff ? t("ITAC.ui.exception.anyway") : t("ITAC.ui.exception.ask"), disabled: why ?? (facts.staff || (own.why ?? "").trim() ? null : t("ITAC.ui.exception.needText")),
      req: !why && (facts.staff || (own.why ?? "").trim()) ? a.exceptionReq(decl, facts.staff ? t("ITAC.ui.who.gm") : own.why.trim()) : null } }
    /* U3: the bar itself says no (not your turn, no action left, the table is busy): the panel stays whole, so the request to the GM
       carries the very declaration it is about, and a grant can run it */
    : a.disabled ? { reason: whyText(t, a.disabled), text: own.why ?? "", placeholder: t("ITAC.ui.exception.placeholder"),
      submit: { label: t("ITAC.ui.exception.ask"), disabled: why ?? ((own.why ?? "").trim() ? null : t("ITAC.ui.exception.needText")),
        req: !why && (own.why ?? "").trim() ? bar.exception.req(`${title}${picked.length ? ` (${picked.map((id) => nameOf(facts, id, t)).join(", ")})` : ""}: ${own.why.trim()}`.slice(0, 400), null, { reason: a.disabled, decl: { ...decl, action: a.id } }) : null } } : null;
  /* FXA2 (D194): each target beyond the first costs its stress (Mass Healing [B1934]; flows/acts.mjs charges it), shown in the price as it is picked */
  const extra = a.stressExtra ? Math.max(0, picked.length - 1) : 0, stress = (Number(a.stress) || 0) + extra, price2 = extra ? priceOf(t, a.cost, stress, { also: a.also }) : price;
  return { kind: "declare", action: a.id, title, cost: extra ? price2?.say ?? cost : cost, price: price2, unit: a.cost, stress, need, pv: pvOf(a), choice, targets, picking: !!a.needsTarget && !picked.length, tokens, refused, onMap, reached: !!reach, area: !!arm.decl.area,
    slot: a.needsTarget && !picked.length && onMap ? { label: t(arm.maxTargets > 1 ? "ITAC.ui.slot.picks" : "ITAC.ui.slot.pick"), tip: t("ITAC.ui.slot.tip") } : null,
    aim: onMap ? picked.map((id) => (targets ?? []).find((x) => x.id === id)).filter(Boolean).map((x) => ({ id: x.id, name: x.name, img: x.img })) : null, attrs, approach: ap, maxTargets: arm.maxTargets, weapons: arm.weapons, opts: arm.opts, notes: arm.notes,
    self: a.optTarget && !picked.length ? t("ITAC.ui.target.self", { name: bar.name ?? "" }) : null,
    dest: needsZone ? { label: t("ITAC.ui.dest"), value: own.to ? zoneText(facts, t, own.to) : null, pick: t(own.to ? "ITAC.ui.move.again" : "ITAC.ui.pick.zone") } : null,
    pool: pool ? poolOf({ total: pool.total, parts: pool.parts.map((x) => (x.label ? { label: x.label, dice: x.dice, ...(x.pending ? { pending: true } : {}) } : x.id === "token" ? { label: t(`ITAC.mod.${x.source}`, {}, String(x.source || t("ITAC.ui.bonus"))), dice: x.dice } : x.id === "sheet" ? { label: t("ITAC.mod.sheet"), dice: x.dice } : { label: attrText(t, x.id), dice: x.dice })) }, t) : null, chance,
    text: a.needsText || a.wantsText || ap?.own.picked ? { value: own.text ?? "", placeholder: t(ap ? "ITAC.ui.approach.placeholder" : a.needsText ? "ITAC.ui.text.placeholder" : "ITAC.ui.text.optional") } : null,
    submit: { label: own.amend ? t("ITAC.ui.amend") : t("ITAC.ui.declare"), disabled: a.disabled ? whyText(t, a.disabled) : why ?? early?.whyText ?? null, quiet: !why && !a.disabled && !!early, req: why || a.disabled || early ? null : own.amend ? { op: "amend", inst: own.amend, decl: { ...decl, action: a.id } } : a.req(decl) } };
}
/* W1 (U35): WHAT THE DRIVEN CHARACTER COULD DO TO `tid` (the menu at a token on the map): the actions of its bar that take a target
   and count `tid` among their candidates, each with the declaration it would start from (the first weapon, no options). The engine
   answers for every one of them whether it is legal and what it rolls (op "preview" with `acts`); this only names them.
   -> [{ id, label, icon, cost, stress, disabled, decl, opposeAttr, defense }] */
export function targetActs(bar, tid, facts, t) {
  const holding = (bar?.statuses ?? []).includes("grappling");
  return (bar?.actions ?? []).filter((a) => a.id !== "other" && (a.needsTarget || a.optTarget) && !["move", "barrier", "challenge", "drive"].includes(a.flow) && !["challenge", "vehicle"].includes(a.targetWho)
    && (holding || (a.id !== "release" && a.id !== "grappleAttack")) && (!a.about || (facts.view?.statuses?.[tid] ?? []).some((s) => s.id === a.about)) && targetsFor(a, facts, bar.combatant).some((r) => r.id === tid && (r.likely || (a.flow === "attack" && r.side === "other"))))      // U75: only what the action is meant for (the other side for an attack, the own side for help; a vehicle can be attacked): the rest stays in the dock, where any target can still be chosen
    .slice(0, 12).map((a) => { const arm = armsOf(bar, a, {}, facts, t);
      return { id: a.id, label: actLabel(t, a), icon: iconOf(a), cost: a.cost, stress: Number(a.stress) || 0, disabled: a.disabled ? whyLine(whyOf(t, a.disabled, {}, { staff: facts.staff })) : arm.why, decl: { action: a.id, ...arm.decl }, opposeAttr: a.opposeAttr ?? null, defense: a.defense ?? null }; });
}
/* ---- movement (P3): the map answers "where" (a zone picked on it, or a token dragged), the panel answers "how" and what it costs ---- */
const COST_RANK = { none: 0, free: 0, quick: 1, full: 2, gm: 3 };
const shortCost = (t, o) => [t(`ITAC.ui.costShort.${o.cost ?? "none"}`, {}, String(o.cost ?? "")), o.stress ? t("ITAC.ui.stress", { n: o.stress }) : null].filter(Boolean).join(", ");
/** the way round a refusal: the GM's own client declares anyway; a player writes why and asks. `unpaid`: only the action economy says
    no, which a declaration cannot carry past the executor, so the question goes to the GM as a free request. */
function askBox(a, bar, decl, o, reason, own, facts, t, what) {
  const text = (own.why ?? "").trim();
  if (facts.staff) return { reason, text: null, placeholder: "", submit: { label: t(o.unpaid ? "ITAC.ui.move.gmFree" : "ITAC.ui.exception.anyway"), disabled: null,
    req: o.unpaid ? { ...a.req(decl), gm: true } : a.exceptionReq(decl, t("ITAC.ui.who.gm")) } };
  return { reason, text: own.why ?? "", placeholder: t("ITAC.ui.exception.placeholder"), submit: { label: t("ITAC.ui.exception.ask"), disabled: text ? null : t("ITAC.ui.exception.needText"),
    req: !text ? null : o.unpaid ? bar.exception.req(`${what}: ${text}`.slice(0, 400), null, { reason: typeof o.disabled === "string" ? o.disabled : undefined, decl: { ...decl, action: a.id } }) : a.exceptionReq(decl, text) } };
}
function movePanel(bar, a, own, facts, t) {
  const title = labelOf(t, a.label), m = facts.move?.(bar.combatant) ?? null, opts = m?.options ?? [];
  const base = { kind: "move", action: a.id, title, cost: null, dest: null, near: [], nearLabel: t("ITAC.ui.move.near"), zones: [], picking: false, hint: null, ask: null, empty: null };
  if (!m) return { ...base, empty: t("ITAC.ui.move.noMap") };
  if (!opts.length) {
    const reason = t("ITAC.move.cannot", { reason: reasonText(t, m.why ?? "noRoute") });
    return { ...base, empty: reason, ask: askBox(a, bar, {}, { unpaid: 1 }, null, own, facts, t, title) };
  }
  const ref = own.refused?.action === a.id ? own.refused : null;
  const row = (o) => {
    const mine = ref && ref.key === o.id, disabled = mine ? whyText(t, ref.reason, ref.params, MOVE) : o.disabled ? whyText(t, o.disabled, {}, MOVE) : null;
    const where = o.area ? zoneText(facts, t, `@${o.area}`) : o.floor ? t("ITAC.ui.way.floor", { n: o.floor }) : o.elevated === "roof" ? t("ITAC.ui.way.roof") : o.elevated === "air" ? t("ITAC.ui.way.air") : o.here ? t("ITAC.ui.way.down") : null;      // FXL2 (U212): a storey
    const decl = { to: o.to, mode: o.mode, ...(o.stress ? { stress: 1 } : {}), ...(o.force ? { force: true } : {}), ...(o.wreck ? { wreck: 1 } : {}) };      // PWE (PW095): the wrecking burrow
    /* U93: what a way costs is drawn on its row (the mark of speed, the bolt of stress); `notes` keep what has no mark, `say` is the
       price in words (a screen reader, the map's menu, which draws text only) */
    const more = [o.barriers?.length ? t("ITAC.move.force", { n: o.barriers.length }) : null, o.wreck ? t("ITAC.move.wreck") : null, o.gm ? t("ITAC.ui.needsGm") : null].filter(Boolean);
    return { id: o.id, label: [t(`ITAC.mode.${o.mode}`, {}, cap(o.mode)), where].filter(Boolean).join(", "), cost: o.cost ?? null, stress: Number(o.stress) || 0,
      notes: more, say: [priceOf(t, o.cost, o.stress)?.say ?? null, ...more].filter(Boolean),
      warn: !!(o.stress || o.barriers?.length), disabled, why: disabled ? (mine ? wayWhy(t, facts, ref.reason, ref.params) : wayWhy(t, facts, o.disabled)) : null, asking: own.ask === o.id, req: disabled ? null : a.req(decl), o, decl, pv: disabled ? null : pvCost(bar, o.cost, o.stress) };
  };
  const board = !!facts.board;
  const hazardsOf = (o) => [...(o.barriers ?? []).map((b) => ({ border: b.border, text: t(b.element === "door" ? "ITAC.map.haz.door" : "ITAC.map.haz.wall", { n: b.armor ?? 0 }), color: "danger",
    signs: { text: [`${t(b.element === "door" ? "ITAC.map.haz.door.do" : "ITAC.map.haz.wall.do")} `, Sg.armorSign(b.armor ?? 0, t("ITAC.ui.fact.armor"))] } })), ...(facts.hazards?.(bar.combatant, o.enters ?? o.route ?? [o.zone], o.to) ?? [])];      // D57: the spots the way enters (each with its level), else its zones
  const far = opts.filter((o) => !o.here && !o.area && o.zone), byZone = new Map();
  for (const o of far) { if (!byZone.has(o.zone)) byZone.set(o.zone, []); byZone.get(o.zone).push(o); }
  /* what the map offers: every zone one action reaches, in the colour of its cheapest way (blocked ones are shown too, so the reason can be read and the GM asked) */
  const zones = [...byZone].map(([zone, list]) => {
    const can = list.filter((o) => !o.disabled).sort((x, y) => (COST_RANK[x.cost] ?? 9) - (COST_RANK[y.cost] ?? 9) || (x.stress ?? 0) - (y.stress ?? 0) || (x.barriers?.length ?? 0) - (y.barriers?.length ?? 0) || (x.floor ? 1 : 0) - (y.floor ? 1 : 0));      // FXL2 (U212): one click never climbs a storey; the storeys are in the menu
    const best = can[0] ?? list[0], mode = t(`ITAC.mode.${best.mode}`, {}, cap(best.mode));
    /* U100: the label on the zone, its tip and (on the board) the price in the pick's tooltip as the dock's marks too */
    const ps = can.length ? Sg.priceSigns(priceOf(t, best.cost, best.stress), { free: true }) : [];
    const e = can.length ? { zone, label: shortCost(t, best), tip: `${mode}: ${shortCost(t, best)}`, color: best.barriers?.length ? "danger" : best.stress ? "stress" : "move", ...(ps.length ? { signs: { label: ps, tip: [`${mode}: `, ...ps] } } : {}) }
      : { zone, label: "", tip: `${mode}. ${whyLine(moveWhy(t, best.disabled, {}, { staff: facts.staff }))}`, color: "blocked", style: "dashed" };
    /* W1 (U32 / U14): the same zone as an entry of the map's move preview: the default way (the cheapest that can be paid) goes with
       one click, its price in words, the zones it enters, what waits on it; `more`: there is another way (a right click lists them) */
    return board ? { ...e, cost: can.length ? `${mode}: ${priceWords(t, best.cost, best.stress)}` : `${mode}. ${whyText(t, best.disabled, {}, MOVE)}`, ...(ps.length ? { signs: { ...e.signs, cost: [`${mode}: `, ...ps] } } : {}), ...(best.route?.length ? { route: best.route } : {}), hazards: can.length ? hazardsOf(best) : [], more: list.length > 1, way: can.length ? best.id : null, ask: can.length ? null : best.id } : e;
  });
  if (board) {
    const all = opts.map(row), asked = all.find((r) => r.asking && r.disabled) ?? null, here = opts.filter((o) => o.here || o.area), spot = facts.where?.(bar.combatant) ?? null;
    /* U106: on the GM's own client a refused way carries the GM's "move anyway" itself: the map's menu sends it at once, to the zone the
       token was dragged to (it opened the panel to ask "where to?" again) */
    const item = (r) => ({ id: r.id, label: r.label, cost: r.cost, hint: r.say.join(" · "), disabled: r.disabled, req: r.req, pv: r.pv,
      /* U100: the price of a way as the dock's marks in the map's menu, what has no mark in words after it */
      ...((h) => (h ? { signs: { hint: h } } : {}))(Sg.joined([Sg.priceSigns(priceOf(t, r.cost, r.stress), { free: true }), ...r.notes])),
      ...(facts.staff && r.disabled ? { gm: askBox(a, bar, r.decl, r.o, null, own, facts, t, "").submit.req } : {}) });
    const ways = {}; for (const [zone, list] of byZone) ways[zone] = list.map((o) => item(all.find((r) => r.id === o.id)));
    /* up, down and off the map have no zone of their own to click: they hang on the zone the character stands in */
    if (here.length && spot) { const z = bare(spot), rows = here.map((o) => item(all.find((r) => r.id === o.id))), can = rows.filter((r) => !r.disabled);
      ways[z] = rows; zones.push({ zone: z, label: t("ITAC.map.move.here"), tip: t("ITAC.ui.move.near"), cost: t("ITAC.ui.move.near"), color: can.length ? "move" : "blocked", ...(can.length ? {} : { style: "dashed" }), hazards: [], more: rows.length > 1, way: rows.length === 1 && can.length ? rows[0].id : null, ask: null, menu: rows.length > 1 || !can.length }); }
    return { ...base, zones, ways, picking: zones.length > 0, bare: !asked, hint: zones.length ? t("ITAC.map.move.hint") : null,
      ask: asked ? askBox(a, bar, asked.decl, asked.o, asked.why?.text ?? t("ITAC.ui.blocked", { reason: asked.disabled }), own, facts, t, `${title}, ${zoneText(facts, t, asked.o.to)} (${asked.label})`) : null,
      empty: !zones.length ? t("ITAC.move.cannot", { reason: reasonText(t, "noRoute") }) : null };
  }
  const to = own.to && byZone.has(bare(own.to)) ? bare(own.to) : null;
  const rows = to ? byZone.get(to).map(row) : [], near = opts.filter((o) => o.here || o.area).map(row);
  const asked = [...rows, ...near].find((r) => r.asking && r.disabled) ?? null;
  const strip = (r) => ({ id: r.id, label: r.label, cost: r.cost, stress: r.stress, notes: r.notes, say: r.say, warn: r.warn, disabled: r.disabled, why: r.why, asking: !!asked && asked.id === r.id, req: r.req, pv: r.pv });
  return { ...base, zones, picking: !to && zones.length > 0, hint: !to && zones.length ? t("ITAC.move.pickHint") : null,
    dest: to ? { zone: to, label: zoneText(facts, t, to), rows: rows.map(strip), again: t("ITAC.ui.move.again") } : null, near: to ? [] : near.map(strip),   // a zone is chosen: only its ways; "another zone" brings the rest back
    ask: asked ? askBox(a, bar, asked.decl, asked.o, asked.why?.text ?? t("ITAC.ui.blocked", { reason: asked.disabled }), own, facts, t, `${title}, ${zoneText(facts, t, asked.o.to)} (${asked.label})`) : null,
    empty: !zones.length && !near.length ? t("ITAC.move.cannot", { reason: reasonText(t, "noRoute") }) : null };
}
/* a door as an action (open, break a locked one, work the lock): the doors of the mover's own zone, each with its state */
function doorPanel(bar, a, own, facts, t) {
  const title = labelOf(t, a.label), ref = own.refused?.action === a.id ? own.refused : null;
  const rows = (facts.doors?.(bar.combatant) ?? []).map((d) => {
    const state = t(`ITAC.ui.door.${d.state}`, {}, String(d.state)), why = ref?.key === d.to ? ref.reason : d.actions?.[a.id] ?? null;
    const disabled = !why ? null : why === "doorState" ? t("ITAC.ui.door.is", { state }) : whyText(t, why, ref?.key === d.to ? ref.params : {});
    /* U89: a door in the wrong state says which state and what to do with such a door ("This door is locked." / "Break it open.") */
    const w = !why ? null : why === "doorState" && has(t, `ITAC.why.doorState.${d.state}`) ? wayWhy(t, facts, `doorState.${d.state}`) : wayWhy(t, facts, why, ref?.key === d.to ? ref.params : {});
    return { id: d.to, label: t("ITAC.ui.door.to", { zone: zoneText(facts, t, d.zone) }), notes: [state], marks: [{ mark: "armor", n: d.armor ?? 0, name: t("ITAC.ui.fact.armor") }], say: [state, t("ITAC.ui.armor", { n: d.armor ?? 0 })], cost: a.cost, warn: false, disabled, why: w, asking: own.ask === d.to && !!disabled, req: disabled ? null : a.req({ to: d.to }), d, pv: disabled ? null : pvOf(a) };
  });
  const asked = rows.find((r) => r.asking) ?? null;
  return { kind: "door", action: a.id, title, cost: costText(t, a.cost), unit: a.cost, price: priceOf(t, a.cost, a.stress), stress: Number(a.stress) || 0, rows: rows.map(({ d, ...r }) => r), borders: rows.map((r) => ({ border: r.id, label: r.notes[0], color: r.disabled ? "blocked" : "target" })),
    empty: rows.length ? null : t("ITAC.ui.door.none"),
    ask: asked ? askBox(a, bar, { to: asked.id }, {}, asked.why?.text ?? t("ITAC.ui.blocked", { reason: asked.disabled }), own, facts, t, `${title}, ${asked.label}`) : null };
}
/* U46: `asked` = the table waits for this very user (a card above, a roll of its own): the panel must not tell them to wait for the others */
/* U52: THE ROLL LIVES HERE. `rolls` = the rows of rollsData that belong to this action (the dice or the sixes, with Roll / Accept /
   Push): while there is one the panel says nothing else about the roll and the status line carries no chip for it. The targets come
   with their pictures, for those the viewer's own view holds (the same rule as the target chips of the declare panel: a concealed
   combatant is not in the view's ledger and gets no picture). A question of the user's own stands as a card right above: the panel
   then says only that the action is declared. */
const seenImg = (facts, id) => (facts.view?.ledger?.[id] ? facts.c?.(id)?.img ?? null : (facts.special?.() ?? []).find((x) => x.id === id)?.img ?? null);
function minePanel(i, facts, t, rolls = [], asked = false) {
  const roll = i.rolls?.[0];
  /* UXB (U146): the defence beside the attack: "Doc Seismic, Dodge: [six] 0", and once the dice are compared, hit or miss */
  const opp = (i.opp ?? []).map((o) => ({ id: o.who, text: [t("ITAC.ui.mine.vs", { name: nameOf(facts, o.who, t), how: o.defence ? t(`ITAC.action.${o.defence}`) : t("ITAC.ui.mine.defence"), sixes: o.sixes ?? 0 }),
    typeof o.hit === "boolean" ? t(o.hit ? "ITAC.result.hit" : "ITAC.result.miss") : null].filter(Boolean).join(" · ") }));
  return { kind: "mine", inst: i.inst, title: instTitle(t, i), targets: (i.targets ?? []).map((x) => ({ id: x.id, name: x.name ?? nameOf(facts, x.id, t), img: seenImg(facts, x.id) })), text: instText(t, facts, i), rolls, opp,
    status: rolls.length ? null : roll ? t("ITAC.ui.mine.roll", { dice: roll.dice ?? "?", roll: rollLabel(t, roll.key, facts) }) : i.status === "manual" ? t("ITAC.ui.mine.manual") : [t(asked ? "ITAC.ui.mine.declared" : "ITAC.ui.mine.open"),
      i.help?.dice ? t("ITAC.ui.mine.help", { dice: i.help.dice, names: (i.help.who ?? []).filter(Boolean).join(", ") }) : null].filter(Boolean).join(" "),      // FXV (P8e-7): the helpers' dice before the roll      // `asked`: the card above or the line below already says who the table waits for
    rolling: !!roll || rolls.length > 0, commands: (i.commands ?? []).map((c) => ({ id: c.id, label: labelOf(t, c.label), req: c.needs ? null : c.req, amend: c.id === "amend" })) };      // U85: drawn as small picture buttons (dock.mjs CMD_ICON), the label is the tooltip
}
/* W1 (U42): the camera is the player's. The map moves the view at the start of a turn only when the active character is off this
   user's screen ("turn", what this module asks for); the switch goes round turn -> off -> all. Null where the map has no such stage. */
export const CAMERA = Object.freeze(["action", "turn", "off"]);      // U98: the action camera (the default) -> turned down -> off
export const CAMERA_OLD = Object.freeze(["turn", "off", "all"]);     // a map without shots (before U98)
export function cameraOf(facts, t) {
  const c = facts.camera?.() ?? null, round = c?.shots ? CAMERA : CAMERA_OLD, now = ["action", "turn", "off", "all"].includes(c?.follow) ? c.follow : null;
  if (!now) return null;
  const next = round[(round.indexOf(now) + 1) % round.length];      // (a setting outside the round, the older "all": a click gives the round's first)
  const skip = now === "action" ? ` ${t("ITAC.map.cam.skip")}.` : "";
  return { follow: now, next, label: t(`ITAC.map.cam.${now}`), tip: `${t(`ITAC.map.cam.${now}`)}.${skip} ${t("ITAC.map.cam.next", { next: t(`ITAC.map.cam.${next}`) })}` };
}
/** Everything the dock draws. -> { show: false } | { show, rest, chars, who, slots, vitals, extras, groups, other, holdOff, hotbar, end, panel, prompts, waiting, turn } */
export function dockData(model, own, facts, t) {
  if (facts?.view?.kind === "chase" && facts.view.chase) t = chaseT(t);      // FXS2 (U231): a chase has no turns: "not your turn" is said in the chase's words
  const bars = model?.bars ?? [];
  const info = model?.stack ?? [];
  const prompts = (model?.prompts ?? []).map((p) => askData(p, { t, facts, own, info, round: model?.turn?.round, bars }));
  if (!bars.length) return Keys.number({ show: false, prompts, waiting: waitingData(model?.waiting, facts, t), rolls: [], news: null, keys: { on: !own.hotbar, enter: t("ITAC.ui.key.enter"), chosen: own.kopt ?? null } }, own);
  const asked = new Set((model?.prompts ?? []).map((p) => p.about));
  const bar = bars.find((b) => b.combatant === own.sel) ?? bars.find((b) => b.onTurn) ?? bars.find((b) => asked.has(b.combatant)) ?? bars[0];
  /* U51: a card about the very character the bar below it shows does not name it again in its head (the name stands on the bar);
     a card about another of the user's characters keeps the name */
  for (const a of prompts) if (a.aboutId && a.aboutId === bar.combatant) a.aboutHead = false;
  const c = facts.c?.(bar.combatant);
  /* a door action is a button only where a door stands that it could be tried on (no door at the zone: no button; a locked door: only breaking it) */
  const doors = bar.actions.some((a) => a.flow === "barrier") ? facts.doors?.(bar.combatant) ?? [] : [];
  const doorFits = (a) => doors.some((d) => d.actions?.[a.id] !== "doorState");
  const holding = (bar.statuses ?? []).includes("grappling");                                   // the holder's two actions show only while it holds someone [P4]
  /* the Fastball Special stands on the bar only for somebody who has a friend to throw: one of the own side, weaker where both Strengths are known [B2390] */
  const myStr = Number(attrsFor(facts, bar.combatant)?.strength);
  const canThrow = (a) => targetsFor(a, facts, bar.combatant).some((r) => { const s = Number(attrsFor(facts, r.id)?.strength); return r.side === "own" && (!Number.isFinite(myStr) || !Number.isFinite(s) || s < myStr); });
  const acts = bar.actions.filter((a) => a.id !== "other" && (a.flow !== "barrier" || doorFits(a) || own.armed === a.id) && (holding || (a.id !== "release" && a.id !== "grappleAttack")) && (a.flow !== "fastball" || canThrow(a) || own.armed === a.id));
  /* P5: the bar keeps what is asked for most; the other rows of the action tables wait behind one "More actions" button, except the ones
     the situation calls for (break free, put out the fire, stabilize, rally), which stand on the bar while they apply */
  const inMenu = (a) => !a.kit && a.flow === "act" && !a.situational && groupOf(a) === "act", menu = acts.filter(inMenu);
  /* P6: what the character's own sheet brings stands behind ONE button (the bar stays as short as it was); its list says for every entry
     what it does and what it costs (U67: how it is run is the GM's business; a mark of it is drawn for the GM only) */
  const kitActs = acts.filter((a) => a.kit).sort((x, y) => CAT_ORDER.indexOf(x.kit.cat) - CAT_ORDER.indexOf(y.kit.cat)), kitRows = bar.kitRows ?? [], hasKit = kitActs.length > 0 || kitRows.some((r) => r.state === "hand");
  const loose = hasKit ? acts.filter((a) => !a.kit && groupOf(a) === "power") : [];        // "Use a power" and the like: with a kit they go to the end of its list, so the bar is no longer than before
  const stateText = (s) => t(`ITAC.kit.state.${s}`, {}, String(s));
  /* U29: a button of the bar is a picture with the mark of its speed; its name, its price and (greyed) the reason are its tooltip and its aria-label */
  const item = (a) => { const label = actLabel(t, a), w = a.disabled ? whyOf(t, a.disabled, {}, { staff: facts.staff }) : null, why = w?.text ?? null;
    return { id: a.id, label, cost: a.cost, costText: a.also ? priceWords(t, a.cost, 0, a.also) : costText(t, a.cost), ...(a.also ? { also: a.also } : {}), stress: Number(a.stress) || 0, disabled: why, armed: own.armed === a.id, urgent: !!a.situational, icon: iconOf(a), pv: pvOf(a),
      tip: tipOf(label, tipCost(t, a.cost, a.stress, w, a.also), w, [a.pay?.forfeitsFull ? t("ITAC.ui.pv.forfeits") : null, a.situational ? t("ITAC.ui.urgent") : null], tipPrice(t, a.cost, a.stress, w, { also: a.also })) }; };
  /* the rows of a list behind one button (More actions, Abilities): the same facts, with the name written out */
  /* U51: the row shows its name; its tooltip says only what is not on it: the price in words (the marks of the row spelled out), the
     attribute, how it is run, and the reason of a greyed one. `notes` (all of it, for a screen reader) go to the aria-label. */
  const row = (a, notes, more = {}) => { const label = a.kit ? kitLabel(t, a) : labelOf(t, a.label), w = a.disabled ? whyOf(t, a.disabled, {}, { staff: facts.staff }) : null, why = w?.text ?? null;
    const attr = a.attr ? attrText(t, a.attr) : a.attrs?.length && !a.kit ? t(a.attrOptional ? "ITAC.ui.attr.maybe" : "ITAC.ui.attr.yours") : null;
    return { id: a.id, label, cost: a.cost, stress: Number(a.stress) || 0, icon: iconOf(a), notes, disabled: why, pv: pvOf(a), tip: tipOf(null, isFree(a.cost) ? [attr, priceWords(t, a.cost, a.stress)].filter(Boolean).join(". ") : [tipCost(t, a.cost, a.stress, w, a.also), attr].filter(Boolean).join(", "), w, more.fx ?? [], tipPrice(t, a.cost, a.stress, w, { tail: attr, also: a.also })), ...more }; };
  /* FXN (D133): a list button whose every row is greyed is greyed too, with the reason of its rows (it still opens: the rows say theirs) */
  const allOff = (list) => (list.length && list.every((a) => a.disabled) ? whyOf(t, list[0].disabled, {}, { staff: facts.staff }) : null);
  const moreOff = allOff(menu), kitOff = allOff([...kitActs, ...loose]);
  const groups = GROUPS.map((g) => ({ id: g, label: t(`ITAC.ui.group.${g}`), items: [...acts.filter((a) => !a.kit && groupOf(a) === g && !inMenu(a) && !loose.includes(a)).sort((x, y) => Number(!!y.situational) - Number(!!x.situational)).map(item),
    ...(g === "act" && menu.length ? [{ id: "@more", more: true, icon: "@more", label: t("ITAC.ui.more"), tip: tipOf(t("ITAC.ui.more"), null, moreOff, [t("ITAC.ui.more.tip")]), disabled: moreOff?.text ?? null, armed: own.mode === "menu" || menu.some((a) => a.id === own.armed) }] : []),
    ...(g === "power" && hasKit ? [{ id: "@kit", more: true, mode: "kit", icon: "@kit", label: t("ITAC.ui.kit"), tip: tipOf(t("ITAC.ui.kit"), null, kitOff, [t("ITAC.ui.kit.tip")]), disabled: kitOff?.text ?? null, armed: own.mode === "kit" || kitActs.some((a) => a.id === own.armed) || loose.some((a) => a.id === own.armed) }] : [])] })).filter((g) => g.items.length);
  const mine = (model?.mine ?? []).filter((i) => i.actor === bar.combatant);
  /* FXA2 (D196): CHANGING ONE'S OWN OPEN ACTION ("Zmień", op "amend": the same action, other targets or words) is not a new action: the
     bar's reasons against declaring one (the table busy with this very action, its unit already paid, not one's turn any more) do not
     hold against it. The engine judges the amend itself (legality, a move's price: engine-pure opAmend) and its refusal shows as any other. */
  const amending = own.amend ? mine.find((i) => i.inst === own.amend) ?? null : null;
  const armed0 = own.armed ? bar.actions.find((a) => a.id === own.armed) : null;
  const armed = armed0 && amending && amending.action === armed0.id && armed0.disabled ? { ...armed0, disabled: null } : armed0;
  let panel = null;
  if (own.mode === "other") panel = { kind: "other", title: t("ITAC.action.other"), text: own.text ?? "", placeholder: t("ITAC.ui.other.placeholder"), hint: t("ITAC.ui.other.hint"),
    submit: { label: t("ITAC.ui.other.send"), disabled: (own.text ?? "").trim() ? null : t("ITAC.ui.need.text"), req: (own.text ?? "").trim() ? bar.other.req(own.text.trim()) : null } };
  else if (own.mode === "menu") { const rows = menu.map((a) => row(a, [costText(t, a.cost), a.attr ? attrText(t, a.attr) : a.attrs?.length ? t(a.attrOptional ? "ITAC.ui.attr.maybe" : "ITAC.ui.attr.yours") : null].filter(Boolean)));
    panel = { kind: "menu", list: "menu", title: t("ITAC.ui.more"), rows, groups: [{ id: "all", label: null, rows }] }; }
  else if (own.mode === "kit") { const hand = kitRows.filter((r) => r.state === "hand").map((r) => r.name);
    /* U23: the abilities are sorted by what they are (powers with their boosts and limits, talents, drawbacks, gear); each row says its
       price by the mark of its speed; its tooltip says what it does (U67: the effect line of the entry, then of its boosts and limits). How it
       is run is told to the GM alone, by a small mark. */
    const stateOf = (st) => (facts.staff ? { state: st, stateText: stateText(st) } : {}), said = (st) => (facts.staff ? stateText(st) : null);
    const fxOf = (key) => (key ? t(`ITAC.kit.fx.${key}`, {}, "") : ""), rowOf = (a) => kitRows.find((r) => r.item === a.kit.item) ?? null;
    const fxLines = (a) => { const r = rowOf(a), kids = r && !r.of ? kitRows.filter((k) => k.of === r.name && k.state !== "off" && fxOf(k.key)) : []; return [fxOf(a.kit.key ?? r?.key) || null, ...kids.map((k) => `${k.name}: ${fxOf(k.key)}`)].filter(Boolean).slice(0, 6); };
    /* U49: ONE ENTRY PER POWER. The uses of one item stand together under its name, said once; a row then carries only the use
       ("Create a copy"), an item with a single use is one row (its name, the use after it). The rows are ordered entry by entry (so
       the digits of the keyboard run down the list as it is drawn) and laid out in columns that never split an entry (KIT_LINES). */
    const itemName = (a) => kitRows.find((r) => r.item === a.kit.item)?.name ?? null, catOf = (a) => (["boost", "limit"].includes(a.kit.cat) ? "power" : a.kit.cat);
    const made = kitActs.map((a) => { const p = kitParts(t, a, itemName(a));
      return row(a, [costText(t, a.cost), a.stress ? t("ITAC.ui.stress", { n: a.stress }) : null, a.attr ? attrText(t, a.attr) : null, said(a.kit.state)].filter(Boolean), { cat: catOf(a), entry: `${catOf(a)}|${a.kit.item ?? p.name}`, of: p.name, use: p.use, fx: fxLines(a), ...stateOf(a.kit.state) }); })
      .concat(loose.map((a) => row(a, [costText(t, a.cost), said("assist")].filter(Boolean), { cat: "power", entry: `power|@${a.id}`, of: labelOf(t, a.label), use: null, ...stateOf("assist") })));
    const cats = CAT_ORDER.filter((c) => c !== "boost" && c !== "limit"), entriesOf = (c) => { const out = []; for (const r of made.filter((x) => x.cat === c)) { let e = out.find((x) => x.id === r.entry); if (!e) out.push((e = { id: r.entry, name: r.of, rows: [] })); e.rows.push(r); } return out; };
    const groups = cats.map((c) => { const entries = entriesOf(c).map((e) => ({ ...e, head: e.rows.length > 1 })); return { id: c, label: t(`ITAC.kit.cat.${c}`), entries, rows: entries.flatMap((e) => e.rows), cols: kitCols(entries) }; }).filter((g) => g.rows.length);
    const kRows = groups.flatMap((g) => g.rows);
    panel = { kind: "menu", list: "kit", title: t("ITAC.ui.kit"), rows: kRows, groups,
      foot: [kitActs.length ? null : t("ITAC.ui.kit.none"), hand.length ? t("ITAC.ui.kit.hand", { list: hand.join(", ") }) : null].filter(Boolean) }; }
  else if (own.mode === "holdOff") panel = { kind: "holdOff", title: t("ITAC.ui.holdOff"), hint: t("ITAC.ui.holdOff.hint"), targets: (bar.holdOff?.targets ?? []).map((x) => ({ slot: x.slot, card: x.card, names: x.names.join(", "), req: bar.holdOff.req(x.slot) })) };
  else if (armed && (!armed.disabled || facts.staff) && armed.flow === "move") panel = movePanel(bar, armed, own, facts, t);
  else if (armed && !armed.disabled && armed.flow === "barrier") panel = doorPanel(bar, armed, own, facts, t);
  else if (armed) panel = declarePanel(bar, armed, own, facts, t);
  const allRolls = rollsData(model?.rolls, facts, t), waitAll = waitingData(model?.waiting, facts, t);
  if (!panel && mine.length && !facts.staff) { const i = mine[mine.length - 1]; panel = minePanel(i, facts, t, allRolls.filter((r) => r.inst === i.inst), prompts.length > 0 || waitAll.length > 0); }      // U51: the line over the bar names who the table waits for: the panel does not say "waiting for the others" beside it
  /* U51 / U52: ONE HOME PER FACT on the line over the bar. A roll that the panel of the own action carries has no chip there; and what
     the table waits for FROM THIS USER is not listed again when every piece of it is already in front of them (a card above, a roll
     with its buttons): the line then names only the others. */
  const rolls = panel?.kind === "mine" ? allRolls.filter((r) => !panel.rolls.includes(r)) : allRolls;
  /* UXB (U159): while the table also waits for somebody else, the line names this user too, so it never reads as if only the others hold it up */
  const others = waitAll.some((w) => !w.mine), waiting = waitAll.filter((w) => !w.mine || others || w.what.length > prompts.length + allRolls.length);
  const slots = slotsOf(bar, t), unused = slots.filter((p) => p.state === "open").map((p) => p.label);
  /* U144: ONE rule for ending a turn. Nothing left (every slot spent, nothing owed: no card, no roll, no open action) -> the turn passes by
     itself a moment later (`auto`, main.mjs); a click on the button passes it at once. Something left -> one click; "Sure?" is asked only
     where a WHOLE full action would be lost by a slip on a player's seat (a spare quick action is left over on most turns). The tip says
     "click again" only where a second click is really asked for. */
  /* ANSA (UXC-1, K1: «pytanie czy koniec»): ending a turn ALWAYS asks "End the turn?", on every seat (also the GM's NPCs, also with both
     actions spent: `noConfirm` no longer spares the second step). Only the auto-skip tick on the initiative bar (facts.autoSkip, the
     user's own) lets a turn with nothing left pass without the question. */
  /* (a turn that passes by itself with the tick has nothing to ask: a click on it passes it at once, as the countdown would) */
  const auto =!!bar.endTurn && !bar.endTurn.disabled && !bar.free && !unused.length && !prompts.length && !allRolls.some((r) => r.state !== "done") && bars.filter((b) => b.onTurn).length === 1 && !armed && !own.mode && !own.quiet && !bar.out;
  /* FXN (D133): a turn that STARTS with nothing left (the round's actions went on reactions before it) passes by itself as well, but it
     says why where the actions stand (the U9 line of the bar, `out`), longer (news-pure AUTO_SPENT_MS), and offers no first-turn hint */
  const spent = auto && !!bar.endTurn?.fresh;
  /* ANSA (FXP-6, FXN-1: «Tick działa też u MG, 3,5 s zostaje»): a turn with nothing left passes by itself ONLY with the auto-skip tick
     on, and then on every seat, the GM's NPCs included (FXP U179's "GM always clicks" is gone); a turn that started spent still stands
     3.5 s with its hourglass line (news-pure autoDelay). Without the tick it waits for End turn and its question. */
  const tick = !!facts.autoSkip, autoEnd = auto && tick, confirm = !autoEnd;
  /* the question over the button (dock.mjs endAsk): what is still unused, or that nothing is left */
  const ask = { title: t("ITAC.ui.endq.title"), line: unused.length ? t("ITAC.ui.endq.left", { list: unused.join(", ") }) : t("ITAC.ui.endq.none"), yes: t("ITAC.ui.endq.yes"), no: t("ITAC.ui.endq.no"), yesKey: t("ITAC.ui.key.space"), noKey: "Esc" };
  const end = bar.endTurn ? { label: autoEnd ? t("ITAC.ui.end.auto") : t("ITAC.ui.end"), key: t("ITAC.ui.key.endTurn"),
    tip: bar.endTurn.disabled ? whyLine(whyOf(t, bar.endTurn.disabled, {}, { ask: false })) : `${autoEnd ? t(spent ? "ITAC.ui.out.spent" : "ITAC.ui.end.autoTip") : auto ? t("ITAC.ui.end.readyTip") : unused.length ? t("ITAC.ui.end.left", { list: unused.join(", ") }) : t("ITAC.ui.end.tip")} [${t("ITAC.ui.key.endTurn")}]`,
    disabled: bar.endTurn.disabled ? whyText(t, bar.endTurn.disabled) : null, req: bar.endTurn.req, confirm, armed: !!own.endArmed && confirm && !bar.endTurn.disabled, auto: autoEnd, ready: auto && !autoEnd, ask, ...(spent ? { spent: true } : {}) }
    : { label: t("ITAC.ui.end"), tip: whyLine(whyOf(t, "notYourTurn", {}, { ask: false })), disabled: whyText(t, "notYourTurn"), req: null, confirm: false, armed: false, auto: false };
  const canRest = !bar.onTurn || !!own.quiet;        // own.quiet: the GM's dock while a connected player's hero has the turn
  const chase = facts.view?.chase ? t("ITAC.ui.chase.line", { n: facts.view.chase.distance }) : null;
  /* U52: whose turn it is stands on the initiative bar, so the line does not say it again. It keeps what that bar cannot say: the
     distance of a chase (P7: a chase has no turns), and during the turn of somebody this user is not shown (a hidden NPC acts; the
     bar shows no card for it) that the turn is not theirs (U15) */
  const turn = chase ?? (!model?.turn?.combatant && model?.turn?.phase === "turns" && !facts.staff ? t("ITAC.ui.turn.notYours") : "");
  /* U8: where the driven character stands, in the words the cards use ("Zone 5"), with the legend of the map's badges behind it */
  const spot = facts.where?.(bar.combatant) ?? null, zoneNow = spot ? zoneText(facts, t, spot) : "";
  return Keys.number({
    show: true, canRest, rest: canRest && !panel && !own.peek, onTurn: !!bar.onTurn, round: model?.turn?.round ?? null,
    chars: bars.length > 1 ? bars.map((b) => ({ id: b.combatant, name: b.name, img: facts.c?.(b.combatant)?.img ?? null, onTurn: !!b.onTurn, sel: b.combatant === bar.combatant, asked: asked.has(b.combatant) })) : [],
    who: { id: bar.combatant, name: bar.name ?? c?.name ?? "", img: c?.img ?? null, onTurn: !!bar.onTurn, free: !!bar.free, freeLabel: t("ITAC.ui.freeMode"),
      zone: zoneNow ? { label: zoneNow, say: facts.staff ? t("ITAC.ui.here.of", { name: bar.name ?? c?.name ?? "", zone: zoneNow }) : t("ITAC.ui.here", { zone: zoneNow }), tip: t("ITAC.ui.legend") } : null },      // U51: the chip says the zone; its tooltip only what the chip does not (the legend of the map's badges); `say` is for a screen reader
    slots, vitals: vitalsOf(facts, bar.combatant, t), group: membersOf(facts, bar.combatant, t), extras: extrasOf(bar, t, facts), groups,
    out: bar.out ? { reason: bar.out.reason, text: t(bar.out.label) } : spent ? { reason: "spent", text: t(tick ? "ITAC.ui.out.spent" : "ITAC.ui.out.spentAsk") } : null,      /* ANSA (FXN-1): "passes by itself" only with the tick */      // U9: why nothing (or only getting up) is offered: said where the actions were; FXN (D133): also a turn that started with everything spent
    camera: cameraOf(facts, t),      // W1 (U42): how much the map's camera follows the fight, this user's own switch
    /* TEMPO-3, TEMPO-5 (2026-12-21): what this user no longer wants to be asked: a hit accepts itself; a Combat Veteran always draws */
    autos: [{ id: "autoAccept", icon: "fa-check-double", on: !!facts.autoAccept }, ...(facts.veteran?.(bar.combatant) ? [{ id: "autoDraw", icon: "fa-layer-group", on: !!facts.autoDraw }] : [])]
      .map((x) => ({ ...x, label: t(`ITAC.ui.${x.id}`), tip: tipOf(t(`ITAC.ui.${x.id}`), null, null, [t(`ITAC.ui.${x.id}.${x.on ? "on" : "off"}`)]) })),
    hotbar: { open: !!own.hotbar, label: t(own.hotbar ? "ITAC.ui.hotbar.hide" : "ITAC.ui.hotbar.show"), tip: `${t(own.hotbar ? "ITAC.ui.hotbar.hide" : "ITAC.ui.hotbar.show")}. ${t(own.hotbar ? "ITAC.ui.keys.macros" : "ITAC.ui.keys")}` },      // U28: Foundry's macro bar is folded away while the dock is up; this brings it back
    other: { label: t("ITAC.action.other"), armed: own.mode === "other", tip: tipOf(t("ITAC.action.other"), null, null, [t("ITAC.ui.other.hint")]) },
    holdOff: { label: t("ITAC.ui.holdOff"), armed: own.mode === "holdOff", disabled: bar.holdOff?.disabled ? whyText(t, bar.holdOff.disabled, {}, { ctx: "holdOff", ask: false }) : null,
      tip: tipOf(t("ITAC.ui.holdOff"), null, bar.holdOff?.disabled ? whyOf(t, bar.holdOff.disabled, {}, { ctx: "holdOff", ask: false }) : null, [t("ITAC.ui.holdOff.hint")]) },
    end, panel, prompts, waiting, turn,
    rolls, news: newsData(facts.view, own, facts, t),      // U1 / U2 / U10 / U3
    keys: { on: !own.hotbar, enter: t("ITAC.ui.key.enter"), chosen: own.kopt ?? null },      // U41 (keys-pure.mjs): what a digit reaches carries `key`
  }, own);
}
