/* scripts/tactics/ui/model-ask-pure.mjs -- one question (a player's prompt, a desk card): its title, lines, options and askData.
   Moved unchanged out of model-pure.mjs by cleanup C7 (IPU-28); model-pure.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Pure like model-pure.mjs (no Foundry or browser globals, node-tested in check-ui.mjs). */
import { dice } from "../../rules/index.mjs";
import { conditions } from "../mods-pure.mjs";
import { losesFull } from "../economy-pure.mjs";
import { whyOf } from "./feedback-pure.mjs";
import { BANDS, bandOf } from "../flows/kit.mjs";
import { isKey, has, cap, marks, labelOf, reasonText, costText, attrText, attrAccText, nameOf, pct, zoneText, bare, DEF_ATTR } from "./model-pure.mjs";
import { isFree, priceOf, pvCost, tipOf, tipCost, tipPrice } from "./model-dock-pure.mjs";

/* ------------------------------------------------------------------ one question (player prompt / desk card) */
/* U153: what each stunt of the book does, as the groups of a long stunt card */
const STUNT_THEMES = ["harm", "control", "reach", "own"];
const STUNT_THEME = { doubleDamage: "harm", deadlyHit: "harm", knockback: "control", slam: "control", stun: "control", trap: "control", disarm: "control", suppressed: "control", bangHeads: "reach", trickShot: "reach", special: "own", own: "own" };
const P1_KINDS = ["veteran", "reflexes", "triggerQueue", "grantConsent", "challengeFail"];
export const rollLabel = (t, key, facts) => {
  const [k, who] = String(key).split(":");
  const base = t(`ITAC.roll.${k}`, {}, k);
  return who && facts.c?.(who) ? `${base}: ${facts.c(who).name}` : base;
};
export function titleOf(p, t, facts, round) {
  if (p.kind === "triggerQueue") { const at = ["roundStart", "roundEnd", "turnStart", "turnEnd"].includes(p.data?.at) ? p.data.at : "roundStart"; return t(`ITAC.Prompt.triggerQueue.Title.${at}`, { round: round ?? "", name: p.aboutName ?? "" }); }
  if (P1_KINDS.includes(p.kind)) return t(`ITAC.Prompt.${p.kind}.Title`);
  const k = p.kind === "proxy" && p.of ? p.of : p.kind;
  if (k === "direction" && Array.isArray(p.data?.zones)) return t("ITAC.ui.card.forced");
  if (k === "dodgeMove" && p.data?.away) return t("ITAC.prompt.awayMove");      // PWB: the move of Untouchable Speed / Quick Teleport, not one after a dodge [B2018], [B2039]
  return t(`ITAC.${p.to === "desk" ? "card" : "prompt"}.${k}`, {}, null) ?? t(`ITAC.card.${k}`, {}, null) ?? t(`ITAC.Prompt.${k}.Title`, {}, cap(k));
}
/* a choice of several features at once ("more+more+powered"): each named once, with how many times */
export function comboLabel(t, id) {
  const parts = String(id).split("+"), uniq = [...new Set(parts)];
  return uniq.map((p) => { const n = parts.filter((x) => x === p).length, s = t(`ITAC.kit.pick.${p}`, {}, p); return n > 1 ? `${s} x${n}` : s; }).join(" + ");
}
function optLabel(p, o, t, facts, desk = false, oneTarget = false) {
  const kind = p.of ?? p.kind;
  if (kind === "reaction" && o.id === "pass") return t("ITAC.ui.noReaction");      // U11: one word for it on both seats
  if (kind === "triggerQueue" && o.data?.type) { const own = dueLabel(o, t, facts); if (own) return own; }
  if ((kind === "critPick" || kind === "critConfirm") && Number.isInteger(o.data?.d6)) return t(kind === "critPick" ? "ITAC.opt.critDie" : o.id === "approve" ? "ITAC.opt.critKeep" : "ITAC.opt.critOther", { d6: o.data.d6, n: o.data.n ?? "?", crit: t(`ITAC.crit.${o.data.id}`, {}, "") });      // P6b-6
  if (kind === "fireSpread" && o.data?.zone) return o.data.rolled ? t("ITAC.ui.spread.rolled", { zone: zoneText(facts, t, o.data.zone) }) : zoneText(facts, t, o.data.zone);
  /* D113: an answer about one of several characters (the ally Discretion puts in the way, the one a warning is for) names that character */
  if (kind === "reaction" && o.data?.about && String(o.id).includes("@")) return t("ITAC.ui.react.about", { what: o.name ? String(o.name) : labelOf(t, o.label), name: nameOf(facts, o.data.about, t) });
  if (kind === "surprise" && o.data) return nameOf(facts, o.id, t);      // ANSG (FXT-10) / ANSI-1: the defender; its INTUITION roll stands as marks after the name (askData `marks`)
  if (o.name) return String(o.name);
  if (isKey(o.label)) {
    const d = o.data ?? {};
    const base = d.zone || Number.isFinite(d.n) ? t(o.label, { zone: d.zone ? zoneText(facts, t, d.zone) : "", n: d.n ?? "" }, o.label.split(".").pop()) : labelOf(t, o.label);
    if (d.stunt && d.extra) return t("ITAC.ui.stunt.into", { stunt: base, name: nameOf(facts, d.extra, t) });       // Bang Heads, Trick Shot: the extra opponent is always named
    return d.stunt && d.target && (!oneTarget || d.onExtra) ? `${base}: ${nameOf(facts, d.target, t)}` : base;
  }
  if (kind === "reflexes") return t("ITAC.Prompt.reflexes.card", { card: o.id });
  const own = t(`ITAC.Prompt.${kind}.${o.id}`, { card: p.data?.card ?? o.data?.card ?? "" }, null) ?? t(`ITAC.ui.opt.${o.id}`, {}, null);
  return own ?? String(o.label ?? o.id);
}
/* D108: "<challenge>: <what it does>" with the effect said in the reader's words; the challenge named as this reader may see it */
function effectText(t, facts, kind, challenge, fallbackName = "") {
  const name = challenge && facts?.c?.(challenge) ? nameOf(facts, challenge, t) : String(fallbackName || "").split(":")[0].trim() || t("ITAC.Someone");
  return t("ITAC.ui.due.challenge", { name, effect: t(`ITAC.ui.effect.${kind}`, {}, String(kind)) });
}
/** the words of a by-hand item: a challenge's side effect in the reader's language, else what was written */
export const instText = (t, facts, i) => (i.effect?.kind ? effectText(t, facts, i.effect.kind, i.effect.challenge, i.effect.name) : i.text ?? null);
/* P5: one line of a round-point queue that a hazard put there, in words (who burns, where, how hard) */
function dueLabel(o, t, facts) {
  const d = o.data, names = (d.targets ?? []).map((id) => nameOf(facts, id, t)).join(", "), who = d.combatant ? nameOf(facts, d.combatant, t) : names;
  switch (d.type) {
    case "fireAttack": return d.zone ? t("ITAC.ui.due.fireZone", { zone: zoneText(facts, t, d.zone), n: d.intensity ?? "?", names }) : t("ITAC.ui.due.fireOn", { name: who, n: d.intensity ?? "?" });
    case "fireSpread": return t("ITAC.ui.due.spread", { zone: zoneText(facts, t, d.zone) });
    case "vacuum": return t("ITAC.ui.due.vacuum", { name: who });
    case "disease": return t("ITAC.ui.due.disease", { name: who });
    case "blast": case "area": return d.zone ? t("ITAC.ui.due.blastZone", { zone: zoneText(facts, t, d.zone), names }) : t("ITAC.ui.due.blastOn", { names: who });
    case "challenge": case "challengeRoll": return d.effect ? effectText(t, facts, d.effect, d.challenge) : null;      // D108: a challenge's side effect in the reader's words (was "Challenge B: toxin")
    default: return null;
  }
}
/* the sentence(s) under the title: what is being asked, in words */
const CRIT_TALENT = { killer: "killer", luckyBreak: "lucky", luck: "luck" };      // the talent or power whose dice a critPick card offers (P6b-6, ANSE PW030)
function linesOf(p, t, facts, x) {
  const d = p.data ?? {}, kind = p.of ?? p.kind, n = (id) => nameOf(facts, id, t), about = p.aboutName ?? n(p.about);
  const out = [];
  switch (kind) {
    case "reaction": {      // U11: who attacks whom with what; a bystander's card names the target; an attacker the viewer cannot see is "somebody"
      const action = x.inst?.label?.name ? String(x.inst.label.name) : t(`ITAC.action.${x.inst?.action ?? d.action ?? d.attack}`, {}, t("ITAC.ui.anAttack"));
      const targets = (d.targets ?? []).filter((id) => id !== p.about && id !== d.attacker).map(n).join(", ") || t("ITAC.Someone");      // ANSEL (A40): an attacker in its own area is not named as its own target
      if (d.bystander) out.push(t(d.attacker ? "ITAC.ui.line.attackBy" : "ITAC.ui.line.attackUnseenBy", { attacker: n(d.attacker), targets, action, name: about }));
      else if (d.attacker && d.attacker === p.about) out.push(t("ITAC.ui.line.ownArea", { name: about, action }));      // ANSE (A40) [B2542]: the attacker inside its own area: it dodges, never blocks
      else if (d.attacker) out.push(t("ITAC.ui.line.attack", { attacker: n(d.attacker), target: about, action }));
      else out.push(t(d.unseen ? "ITAC.ui.line.attackUnseen" : "ITAC.ui.line.window", { name: about }));
      if (d.warned) out.push(t(d.guided ? "ITAC.ui.line.guided" : "ITAC.ui.line.warned", { by: n(d.warned) }));      // D113 [B2170]; PWB: Guidance [B1709]
      break;
    }
    case "reactionByHand": {      // D113: a reaction the engine has no rule for: the GM settles it, the attack waits
      const what = d.name ? String(d.name) : d.label ? labelOf(t, d.label) : t("ITAC.ui.aReaction");
      out.push(t("ITAC.ui.line.reactionByHand", { name: about, what, attacker: d.attacker ? n(d.attacker) : t("ITAC.Someone"), targets: (d.targets ?? []).map(n).join(", ") || t("ITAC.Someone") }));
      break;
    }
    case "counter": out.push(t("ITAC.ui.line.counter", { name: about })); break;
    case "dodgeMove": out.push(t(d.away ? "ITAC.ui.line.awayMove" : "ITAC.ui.line.dodgeMove", { name: about })); break;      // PWB: the move of Untouchable Speed / Quick Teleport [B2018], [B2039]
    case "moveStop": if (d.slab) { out.push(t("ITAC.ui.line.slabStop", { name: about, slab: t(`ITAC.ui.slab.${d.slab}`, {}, String(d.slab)), zone: zoneText(facts, t, d.spot) })); break; }
      out.push(t("ITAC.ui.line.moveStop", { name: about, zone: zoneText(facts, t, d.spot), why: (d.why ?? []).map((w) => t(`ITAC.ui.why.${w}`, {}, String(w))).join(", ") })); break;
    case "moveApprove": out.push(t("ITAC.ui.line.moveApprove", { name: about, from: zoneText(facts, t, d.from), to: zoneText(facts, t, d.to) })); if (d.cost && d.cost !== "none") out.push(t("ITAC.ui.line.moveCost", { cost: costText(t, d.cost) })); break;
    case "stunts": out.push(t("ITAC.ui.line.stunts", { n: p.max ?? 0 })); break;
    case "exception": {      // U3: the player's words, the rule that said no, and what a grant will do
      if (d.text) out.push({ quote: String(d.text), by: about });
      /* D42: every rule that refuses it now (the engine's own list), and whether the grant waives the cost (P9F-R1) or the action is paid as always */
      const whys = Array.isArray(d.reasons) ? d.reasons : d.reason ? [d.reason] : [];
      if (whys.length) out.push(t("ITAC.ui.line.why", { reason: whys.map((r) => reasonText(t, r)).join(", ") }));
      const act = d.decl?.action ? t(`ITAC.action.${d.decl.action}`, {}, String(d.decl.action)) : null, to = (d.decl?.targets ?? []).map(n).join(", ");
      if (x.desk) out.push(p.inst ? t("ITAC.ui.line.grantGoes") : act && !d.other ? t(Array.isArray(d.reasons) && !d.waive ? "ITAC.ui.line.grantRunsPaid" : "ITAC.ui.line.grantRuns", { name: about, action: to ? `${act} (${to})` : act }) : t("ITAC.ui.line.grantHand"));
      break;
    }
    case "other": if (d.text) out.push({ quote: String(d.text), by: about }); break;
    case "direction": if (d.vertical) {                                                           // thrown straight up or down: levels of one zone, and what is in the way
        const who = n(d.who ?? p.about), up = d.vertical === "up";
        if (d.levels > 0) out.push(t(`ITAC.ui.line.forced${up ? "Up" : "Down"}${d.by ? "By" : ""}`, { name: who, by: n(d.by), n: d.levels }));
        else out.push(t("ITAC.ui.line.forcedNoRoom", { name: who }));
        if (d.slabs?.length) out.push(t("ITAC.ui.line.slabs", { list: d.slabs.map((s) => t(`ITAC.ui.slab.${s}`, {}, String(s))).join(", ") }));
        break;
      }
      if (Array.isArray(d.zones)) {                                                              // a forced move (P3): where the map says the character flies
        /* the distance is the one of the rule (Knockback: half the STRENGTH [B2435]), the same number the attacker's own card names; the
           chain is what the map has room for, and when that is shorter the card says so beside it (D28: it used to call the length of the
           chain the distance: "3 zones" on the player's card, "1 zone" on the GM's) */
        const chain = d.zones.map((z) => zoneText(facts, t, z)), who = n(d.who ?? p.about), room = chain.length - 1, dist = Number.isFinite(d.distance) && d.distance > 0 ? Math.trunc(d.distance) : room;
        if (chain.length > 1) { out.push(t(d.by ? "ITAC.ui.line.forcedBy" : "ITAC.ui.line.forced", { name: who, by: n(d.by), n: dist, chain: chain.join(" \u2192 ") })); if (room < dist) out.push(t("ITAC.ui.line.forcedShort", { n: room, of: dist })); }
        else out.push(t("ITAC.ui.line.forcedNowhere", { name: who }));
        for (const w of d.walls ?? []) out.push(t("ITAC.ui.line.forcedWall", { armor: w.armor ?? 0 }));
        if (d.edge) out.push(t("ITAC.ui.line.forcedEdge"));
        break;
      }
    // falls through: the direction of a stunt
    case "stunt": out.push(t("ITAC.ui.line.stunt", { by: n(d.by), stunt: t(`ITAC.stunt.${d.stunt}`, {}, String(d.stunt ?? "")), target: n(d.target) }));
      if (d.stunt === "disarm") out.push(t(d.how === "keep" ? "ITAC.ui.line.disarmKeep" : "ITAC.ui.line.disarmDrop", { by: n(d.by) }));        // the GM names the item in the note
      break;
    case "helpOverride": out.push(t("ITAC.ui.line.help", { helper: about, name: n(d.for), reason: reasonText(t, d.reason) })); break;
    case "revalidate": out.push(t("ITAC.ui.line.revalidate", { name: about, reasons: (d.reasons ?? []).map((r) => reasonText(t, r)).join(", ") })); break;
    case "npcBroken": out.push(t("ITAC.ui.line.npcBroken", { name: about })); break;
    case "minionLoss": out.push(t("ITAC.ui.line.minionLoss", { name: about, by: n(d.by), n: d.suggested ?? 0, members: d.members ?? 0 })); break;
    case "minionsQuick": out.push(t("ITAC.ui.line.minionsQuick", { name: about, by: d.by ? n(d.by) : t("ITAC.ui.who.gm"), n: d.suggested ?? 0, members: d.members ?? 0 })); break;
    case "minionsFate": out.push(t("ITAC.ui.line.minionsFate", { name: about, n: d.removed ?? 0, left: d.left ?? 0 })); break;
    case "knockDir": out.push(t("ITAC.ui.line.knockDir", { target: n(d.target), n: d.distance ?? 0 })); break;
    case "disarm": out.push(t("ITAC.ui.line.disarm", { target: n(d.target) })); break;
    case "gate": out.push(t("ITAC.ui.line.gate", { name: about, gate: t(`ITAC.gate.${d.gate}`, {}, String(d.gate ?? "")) })); break;
    case "tokenConfirm": for (const k of d.tokens ?? []) out.push(t("ITAC.ui.line.token", { dice: k.dice, source: t(`ITAC.mod.${k.source}`, {}, String(k.source || "")), name: about })); break;
    case "veteran": out.push(t("ITAC.Prompt.veteran.Body", { name: about, card: d.card ?? "?" })); break;
    case "reflexes": out.push(t("ITAC.Prompt.reflexes.Body", { name: about })); break;
    case "grantConsent": out.push(t("ITAC.Prompt.grantConsent.Body", { name: about, from: d.from ? n(d.from) : t("ITAC.Someone") })); break;
    case "challengeStale": out.push(t("ITAC.ui.line.challengeStale", { name: about, left: d.left ?? 0, max: d.max ?? 0 })); break;      // U157
    case "challengeFail": out.push(t("ITAC.Prompt.challengeFail.Body", { name: about })); if ((d.effects ?? []).length) out.push(t("ITAC.ui.line.failEffects", { list: d.effects.map((k) => t(`ITAC.ui.effect.${k}`, {}, String(k))).join(", ") })); else out.push(t("ITAC.ui.line.failNone")); break;      // U187: what Apply does when the challenge names no effect
    /* P7 */
    case "objective": out.push(t(d.why === "power" ? "ITAC.ui.line.objectivePower" : "ITAC.ui.line.objective", { name: about, challenge: n(d.challenge), attr: attrAccText(t, d.attr), power: String(d.power ?? "") })); if (d.text) out.push({ quote: String(d.text), by: about }); break;
    case "chaseCatch": out.push(t(d.ram ? "ITAC.ui.line.chaseRam" : "ITAC.ui.line.chaseCharge", { name: about, target: n(d.target) })); break;
    case "chaseOption": out.push(t("ITAC.ui.line.chaseOption", { name: about, obstacle: t(`ITAC.ui.chase.obstacle.${d.obstacle}`, {}, String(d.obstacle ?? "")), attr: attrAccText(t, d.attr) })); break;
    case "triggerQueue": out.push(t("ITAC.Prompt.triggerQueue.Body")); break;
    case "surprise": out.push(t("ITAC.Prompt.surprise.Body")); break;      // ANSG (FXT-10)
    /* P5: the GM's word on a narrative action, and the cards of the hazards */
    case "outcome": {
      const act = d.name ? String(d.name) : t(`ITAC.action.${d.action}`, {}, String(d.action ?? ""));
      out.push(d.rolled ? t(d.suggests === "fail" ? "ITAC.ui.line.outcomeFail" : "ITAC.ui.line.outcomeOk", { name: about, action: act, attr: attrText(t, d.attr), n: d.sixes ?? 0 }) : t("ITAC.ui.line.outcomeNoRoll", { name: about, action: act }));
      if (d.rolled && d.suggests !== "fail" && Number(d.net) > 1) out.push(t("ITAC.ui.line.outcomeSurplus", { n: Number(d.net) - 1 }));
      if (Array.isArray(d.animals) && d.animals.length) out.push(t("ITAC.ui.line.outcomeAnimal", { names: d.animals.map(n).join(", ") }));      // FXC2 (D202) [B1637]
      if (d.text) out.push({ quote: String(d.text), by: about });
      break;
    }
    case "hazardDodge": out.push(t(d.hazard === "area" ? "ITAC.ui.line.dodgeArea" : "ITAC.ui.line.dodgeBlast", { name: about, dice: d.dice ?? "?" })); break;
    case "hazardStunts": out.push(t("ITAC.ui.line.hazardStunts", { n: d.surplus ?? 0, names: (d.targets ?? []).map(n).join(", ") })); break;
    case "fireSpread": out.push(t("ITAC.ui.line.fireSpread", { zone: zoneText(facts, t, d.from), n: d.intensity ?? "?" })); break;
    case "vacuumDeath": out.push(t("ITAC.ui.line.vacuumDeath", { name: about })); break;
    case "critPick": out.push(t(`ITAC.ui.line.critPick.${CRIT_TALENT[d.talent] ?? "lucky"}`, { name: about, target: n(d.target) })); break;      // P6b-6 (K8); ANSE (PW030): Luck Control's re-roll
    case "critConfirm": out.push(t(`ITAC.ui.line.critConfirm.${CRIT_TALENT[d.talent] ?? "lucky"}`, { name: about, target: n(d.target), d6: d.pick?.d6 ?? "?", n: d.pick?.n ?? "?", crit: t(`ITAC.crit.${d.pick?.id}`, {}, "") })); break;
    case "luckReroll": out.push(t("ITAC.ui.line.luckReroll", { name: about, target: n(d.target), d6: d.d6 ?? "?", n: d.n ?? "?", crit: t(`ITAC.crit.${d.id}`, {}, "") })); if (d.must) out.push(t(`ITAC.ui.line.luckMust.${d.must}`)); break;      // ANSE (PW030) [B1727], [B1731-1732]
    case "hazardArmor": out.push(t(`ITAC.ui.line.hazardArmor.${d.cause === "fall" ? "fall" : "barrier"}`, { name: about, n: d.amount ?? "?", armor: d.armor ?? "?" })); break;      // ANSE (A10)
    case "heroDead": out.push(t("ITAC.ui.line.heroDead", { name: about, n: d.n ?? "?", crit: t(`ITAC.crit.${d.id}`, {}, "") })); break;      // FXP (D163)
    default: break;
  }
  if (p.kind === "proxy") out.unshift(t("ITAC.ui.line.proxy", { users: (p.absent ?? []).map((u) => facts.userName?.(u) ?? u).join(", ") }));
  return out;
}
/* FXV (FXF-11): a card made again with what is true now (U121: a stunt card when somebody joins or leaves the fight) has a new id, and
   the choices ticked on the old one (not sent yet) were lost. A vanished card's picks go over to the new card of the same kind, action,
   step and character, as far as the new card still offers them (an option gone or now disabled drops out).
   `picks` = own.picks ({ [promptId | "tk:"+promptId]: [ids] }); `prev` / `now` = the cards before and now. -> picks (the same object when nothing moved) */
export function carryPicks(picks, prev, now) {
  if (!picks || !Array.isArray(prev) || !Array.isArray(now) || !prev.length) return picks;
  const ids = new Set(now.map((q) => q?.id)), taken = new Set();
  let out = picks;
  for (const p of prev) {
    if (!p?.id || ids.has(p.id) || (!picks[p.id] && !picks[`tk:${p.id}`])) continue;
    const q = now.find((x) => x && !taken.has(x.id) && !picks[x.id] && (x.of ?? x.kind) === (p.of ?? p.kind) && (x.inst ?? null) === (p.inst ?? null) && (x.step ?? null) === (p.step ?? null) && (x.about ?? null) === (p.about ?? null));
    if (!q) continue;
    taken.add(q.id);
    const open = new Set((q.options ?? []).filter((x) => !x.disabled).map((x) => x.id));
    out = { ...out };
    if (Array.isArray(picks[p.id])) { const keep = picks[p.id].filter((id) => open.has(id)); if (keep.length) out[q.id] = keep; }
    if (Array.isArray(picks[`tk:${p.id}`])) out[`tk:${q.id}`] = picks[`tk:${p.id}`].slice();
    delete out[p.id]; delete out[`tk:${p.id}`];
  }
  return out;
}
/* U17-2 (the user, 2026-11-12, K6: «MG może wskazać każdego»): on the GM's stunt card, Bang Heads and Trick Shot may go into ANY character,
   also one the card does not list (the engine checks it: flows/attack.mjs gmExtraOk). Per stunt and target a select of the others of the
   fight (not the attacker, not a target, not one listed already, never a challenge or a vehicle); a name chosen there becomes one more
   answer of the card ("<stunt>@<target>|<who>", kept in the desk's own values `gx:<card>`) and is ticked at once. A player's card has none. */
const GM_EXTRA = ["bangHeads", "trickShot"];
function gmExtraOf(p, facts, own, t) {
  const opts = p.options ?? [], chosen = Array.isArray(own.vals?.[`gx:${p.id}`]) ? own.vals[`gx:${p.id}`].filter((x) => typeof x === "string") : [];
  const pairs = [];
  for (const o of opts) { const d = o.data ?? {}; if (GM_EXTRA.includes(d.stunt) && !d.onExtra && d.target && !pairs.some((q) => q.stunt === d.stunt && q.target === d.target)) pairs.push({ stunt: d.stunt, target: d.target }); }
  if (!pairs.length) return null;
  const hitT = new Set(opts.filter((o) => o.data?.target && !o.data.onExtra).map((o) => o.data.target));
  const members = [...new Set((facts.view?.init?.slots ?? []).flatMap((s) => (Array.isArray(s?.members) ? s.members : [])))];
  const added = [], rows = [];
  for (const q of pairs) {
    const pre = `${q.stunt}@${q.target}|`, listed = new Set(opts.filter((o) => String(o.id).startsWith(pre)).map((o) => o.data?.extra));
    const mine = chosen.filter((id) => id.startsWith(pre) && !listed.has(id.slice(pre.length)));
    for (const id of mine) added.push({ id, label: `ITAC.stunt.${q.stunt}`, data: { stunt: q.stunt, target: q.target, extra: id.slice(pre.length), gm: 1 } });
    const choices = members.filter((x) => x !== p.about && !hitT.has(x) && !listed.has(x) && !mine.includes(pre + x) && ((c) => !!c && !["challenge", "vehicle"].includes(c.kind))(facts.c?.(x)))
      .map((x) => ({ id: pre + x, label: nameOf(facts, x, t) }));
    if (choices.length) rows.push({ id: `gx:${p.id}:${q.stunt}:${q.target}`, label: t(pairs.length > 1 ? "ITAC.ui.stunt.gmAnyOf" : "ITAC.ui.stunt.gmAny", { stunt: t(`ITAC.stunt.${q.stunt}`), name: nameOf(facts, q.target, t) }), choices });
  }
  return { added, ctl: rows.length ? { key: `gx:${p.id}`, chosen, tip: t("ITAC.ui.stunt.gmAnyTip"), rows } : null };
}
/** One question as both surfaces draw it.
    o = { t, facts, own, desk: bool, info: [instance lines] (to name the action a reaction answers), round }
    -> { id, kind, title, about, lines, options: [{ id, label, cost, note, disabled, picked, req, zones }], multi: { min, max, n } | null,
         free: { text, placeholder } | null, always: { on } | null, submit: { label, req, disabled } | null } */
export function askData(p, o) {
  const { t, facts, own = {}, desk = false } = o;
  const pb = desk ? null : (o.bars ?? []).find((b) => b.combatant === p.about) ?? null;      // U30: the asked character's own bar, when this user drives it (the cost of an answer is previewed on its slots)
  const kind = p.of ?? p.kind, inst = (o.info ?? []).find((i) => i.inst === p.inst) ?? null;
  const text = (own.texts?.[p.id] ?? "").trim(), always = !!own.always?.[p.id];
  const allIds = (p.options ?? []).filter((x) => !x.disabled).map((x) => x.id);
  const picks = own.picks?.[p.id] ?? (kind === "triggerQueue" ? allIds : kind === "surprise" ? (Array.isArray(p.data?.failed) ? p.data.failed : []).filter((id) => allIds.includes(id)) : []);      // ANSG (FXT-10): who rolled no six stands ticked
  const queue = kind === "triggerQueue";
  /* what the GM sees on a reaction card: the attacker's dice and, per answer, the chance that the attack still lands. The pools are the
     ENGINE's (flows/attack.mjs oddsFacts: the same builder as the roll), never an attribute read here: the sheet's dice, a weapon, bonus
     dice, a penalty are all in them, so the card, the roll that follows and "in progress" say the same number (D28). */
  const gmOdds = desk && kind === "reaction" && p.data?.attacker ? p.data.gm ?? null : null;
  const attPool = Number.isFinite(gmOdds?.att?.dice) ? Math.max(1, gmOdds.att.dice) : null;
  /* U11: the defender's own card says how likely the attack is to land with each answer, in the dock's bands (the engine's word:
     flows/attack.mjs oddsBands; absent for an attacker the viewer cannot see) */
  const bands = !desk && kind === "reaction" && p.data?.odds ? p.data.odds : null;
  const odds = (optId) => {
    /* UXB (U156): every seat says the chance the same way, the sign of the target's token and the band's word ("atak trafi: ^ spora
       szansa"); the GM's card adds the per cent after them, so the GM and a player name the same odds alike */
    const word = (lv) => ({ lv: lv + 1, band: t(`ITAC.ui.band.${BANDS[lv].id}`).toLowerCase() });
    if (bands) { const how = String(optId).split(":")[0], lv = DEF_ATTR[how] ? bands[how] : optId === "pass" ? bands.open : null; return Number.isInteger(lv) && BANDS[lv] ? t("ITAC.ui.odds.band", word(lv)) : null; }
    if (attPool == null) return null;
    const how = String(optId).split(":")[0], dPool = DEF_ATTR[how] ? gmOdds.def?.[how] : null;
    if (Number.isFinite(dPool)) { const p = dice.pHit(attPool, Math.max(1, dPool)); return t("ITAC.ui.odds.defended", { dice: Math.max(1, dPool), p: pct(p), ...word(bandOf(p)) }); }
    if (optId !== "pass") return null;
    const p = dice.pSuccess(attPool);
    return t("ITAC.ui.odds.open", { p: pct(p), ...word(bandOf(p)) });
  };
  /* stunts against one target only: the name goes into the sentence once instead of onto every button */
  const stuntTargets = [...new Set((p.options ?? []).map((x) => x.data?.stunt && !x.data?.onExtra && x.data?.target).filter(Boolean))], oneTarget = stuntTargets.length === 1;
  const places = (p.options ?? []).filter((x) => typeof x.data?.to === "string" && !x.disabled);       // P3 (the move a dodge earns): one option per place and way of moving
  const chosen = places.length ? own.zone?.[p.id] ?? null : null, here = places.filter((x) => bare(x.data.zone ?? x.data.to) === chosen);
  const wayLabel = (x) => [x.data.mode ? t(`ITAC.mode.${x.data.mode}`, {}, cap(x.data.mode)) : labelOf(t, x.label), x.data.floor ? t("ITAC.ui.way.floor", { n: x.data.floor }) : x.data.elevated === "roof" ? t("ITAC.ui.way.roof") : x.data.elevated === "air" ? t("ITAC.ui.way.air") : null].filter(Boolean).join(", ");
  const placeOpts = !places.length ? [] : here.length
    ? [...here.map((x) => ({ id: x.id, label: wayLabel(x), cost: zoneText(facts, t, x.data.to), note: null, disabled: null, picked: false, pass: false, zones: null, req: x.req, zoneReq: null })),
      { id: "@again", label: t("ITAC.ui.move.again"), cost: null, note: null, disabled: null, picked: false, pass: true, zones: null, req: null, zoneReq: null, again: true }]
    : [{ id: "@zone", label: t(kind === "direction" ? "ITAC.ui.forced.correct" : "ITAC.ui.pick.zone"), cost: null, note: null, disabled: null, picked: false, pass: false, pickZone: true,
      zones: [...new Set(places.map((x) => bare(x.data.zone ?? x.data.to)))].map((z) => ({ zone: z, tip: [...new Set(places.filter((x) => bare(x.data.zone ?? x.data.to) === z).map(wayLabel))].join(" / ") })),
      /* the zone clicked on the map: one way to get there answers at once, several are shown as buttons (main.mjs keeps the zone) */
      zoneReq: (zone) => { const hit = places.filter((x) => bare(x.data.zone ?? x.data.to) === bare(zone)); return hit.length === 1 ? hit[0].req : null; }, req: null }];
  /* the bonus dice an answer may take along (a block or a dodge, spec 6.2): chips on the card, sent with the answer as { id, tokens } */
  const spare = new Map(); for (const x of p.options ?? []) for (const k of Array.isArray(x.data?.tokens) ? x.data.tokens : []) if (!spare.has(k.id)) spare.set(k.id, k);
  const tkPicked = (own.picks?.[`tk:${p.id}`] ?? []).filter((id) => spare.has(id));
  const tokens = [...spare.values()].map((k) => ({ id: k.id, label: t("ITAC.ui.bonusDice", { n: k.dice }), source: t(`ITAC.mod.${k.source}`, {}, String(k.source ?? "")), needsGm: !!k.needsGm, picked: tkPicked.includes(k.id) }));
  const gx = desk && kind === "stunts" ? gmExtraOf(p, facts, own, t) : null;      // U17-2: the GM names anybody as the extra opponent
  /* ANSH (ANSEL-3, U19-4): diving in to take the hit [B2115] needs a body free to move; a guardian held, snared or trapped AFTER the card
     came keeps the card, but its answer is greyed with the reason now, as the engine would refuse it (flows/kit.mjs reactionFit) */
  const bodyBound = kind === "reaction" && p.about && facts.view ? (() => { try { const k = conditions(facts.view, p.about); return k.held ? "held" : k.snared ? "snared" : k.trapped ? "trapped" : null; } catch { return null; } })() : null;
  /* TEMPO-1 (2026-12-21): the quick action is gone, so an answer paid with one takes the full action of the turn still to come: said on the card */
  const costly = p.about && facts.view && (p.options ?? []).some((x) => x.cost === "quick" && !x.disabled) ? (() => { try { return losesFull(facts.view, p.about); } catch { return false; } })() : false;
  const options = [...placeOpts, ...[...(p.options ?? []), ...(gx?.added ?? [])].filter((x) => !places.includes(x)).map((x0) => {
    const x = bodyBound && !x0.disabled && x0.data?.effect === "swapTarget" ? { ...x0, disabled: bodyBound } : x0;
    const mine =tkPicked.filter((id) => (x.data?.tokens ?? []).some((k) => k.id === id));
    const value = text && p.free ? { id: x.id, text } : always ? { id: x.id, always: true } : mine.length ? { id: x.id, tokens: mine } : null;
    const zones = Array.isArray(x.data?.zones) ? x.data.zones : null;
    /* U23: a stunt says what it does (tooltip), and the card sorts them: on the target, another opponent brought in, on that opponent */
    const st = x.data?.stunt ?? null, stTip = st && has(t, `ITAC.ui.stunt.tip.${st}`) ? t(`ITAC.ui.stunt.tip.${st}`) : null;
    const group = !st ? null : x.data.onExtra ? { id: `on:${x.data.target}`, label: t("ITAC.ui.stunt.g.on", { name: nameOf(facts, x.data.target, t) }) } : x.data.extra ? { id: "more", label: t("ITAC.ui.stunt.g.more") } : { id: "main", label: null };
    /* U93: the price of an answer as marks (the unit, taken out of turn on a reaction card, the stress); `cost` is the same price in
       words, for a screen reader */
    const price = priceOf(t, x.cost, x.stress, { out: kind === "reaction" }), unit = price?.unit ?? null, costWords = price?.say ?? (x.cost ? costText(t, x.cost) : null);
    const why = x.disabled ? whyOf(t, x.disabled, {}, { ask: false, ...(x.data?.stunt ? { ctx: "stunt" } : {}) }) : null;
    return { id: x.id, label: st && x.data.onExtra ? labelOf(t, x.label) : optLabel(p, x, t, facts, desk, oneTarget), cost: costWords,
      unit, out: !!price?.out, stress: Number(x.stress) || 0, icon: st ? `stunt:${st}` : kind === "reaction" ? `react:${String(x.id).split(":")[0]}` : null, group,
      /* U83: a greyed answer keeps the size of the others: why it cannot be chosen and what to do about it (U54 / U68) stand in its
         tooltip, under what it does; U51: the answer shows its name, the tooltip says what is not on it. U93: an answer that shows
         its price as marks names them in its tooltip (the price line: each mark, then its name) */
      tip: stTip || why || price ? tipOf(null, why && unit && !isFree(x.cost) ? tipCost(t, x.cost, x.stress, why) : null, why, [stTip, costly && x.cost === "quick" && !x.disabled ? t("ITAC.ui.pv.losesFull") : null], tipPrice(t, x.cost, x.stress, why, { out: kind === "reaction" })) : null, pv: pb && !x.disabled ? pvCost(pb, x.cost, x.stress) : null,
      note: odds(x.id), disabled: why?.text ?? null, picked: picks.includes(x.id), pass: x.id === "pass", zones,
      req: x.disabled || p.multi ? null : value && x.req ? p.answerReq(value) : x.req,
      zoneReq: zones && !x.disabled ? (zone) => p.answerReq({ id: x.id, zone: String(zone) }) : null,      // an option that carries zones: the place picked on the map rides along [D]
      ...(places.length && kind === "dodgeMove" && x.id === "move" ? { label: t("ITAC.ui.move.byHand") } : {}) };
  })];
  /* ANSI-1 (FXT-10): a defender of the surprise card is one short tick row: the name, then its INTUITION roll as marks (the sixes, the
     dice); the roll (its tooltip's first line, so also its aria-label) and what being surprised does are said in words in its tooltip */
  /* FXU3 (U202): the row SAYS its state, so an unticked defender never reads as struck out of the fight: a state mark (an eye shut:
     surprised, an eye open: ready) and the state's word at the row's end; the tooltip is headed by the same state and says what that
     state does, then that a click turns it */
  if (kind === "surprise") for (const x of options) { const d = (p.options ?? []).find((q) => q.id === x.id)?.data; if (!d) continue;
    const roll = t("ITAC.ui.opt.surprised", { name: x.label, n: d.sixes ?? 0, dice: d.dice ?? "?" }), st = x.picked ? "surprised" : "ready";
    Object.assign(x, { marks: [{ mark: "six", n: d.sixes ?? 0 }, { mark: "dice", n: d.dice ?? "?" }], state: { id: st, label: t(`ITAC.ui.surprise.st.${st}`), icon: x.picked ? "fa-eye-slash" : "fa-eye" },
      tip: tipOf(t(`ITAC.ui.surprise.is.${st}`, { name: x.label }), null, null, [roll, t(x.picked ? "ITAC.ui.surprise.what" : "ITAC.ui.surprise.ready"), t("ITAC.ui.surprise.flip")]) }); }
  /* ANSI-2 (FXT-9) [B2168]: Tactical Support. The engine offers one option per six an ally could get ("support@<ally>|<k>"); the card
     shows ONE row per ally under its own caption: a click gives that ally one more six (+2 dice), the minus beside it takes one back, a
     click on a full row takes them all back. The picks sent stay the engine's ids (the k-th six of that ally). */
  const supOf = (x) => (x.icon === "stunt:support" ? /^support@([^|]+)\|(\d+)$/.exec(String(x.id)) : null);
  if (options.some(supOf)) {
    const by = new Map();
    for (const x of options) { const m = supOf(x); if (m) by.set(m[1], [...(by.get(m[1]) ?? []), x.id]); }
    const room = picks.length < (p.max ?? Infinity), stTip = has(t, "ITAC.ui.stunt.tip.support") ? t("ITAC.ui.stunt.tip.support") : null;
    const rows = [...by].map(([ally, ids]) => {
      const n = ids.filter((id) => picks.includes(id)).length, name = nameOf(facts, ally, t), add = n < ids.length && room ? `support@${ally}|${n + 1}` : null;
      const full = !add && !n ? t("ITAC.ui.support.none") : null;
      return { id: `support@${ally}`, label: name, cost: null, unit: null, out: false, stress: 0, icon: "stunt:support", group: { id: "support", label: t("ITAC.ui.stunt.g.support") },
        tip: tipOf(null, null, full, [n ? t("ITAC.ui.support.now", { n, dice: 2 * n, name }) : null, stTip, add ? t("ITAC.ui.support.add") : n ? t("ITAC.ui.support.clear") : null]),
        marks: n ? [{ mark: "dice", n: `+${2 * n}` }] : [],
        note: null, disabled: full, picked: n > 0, pass: false, zones: null, req: null, zoneReq: null,
        step: { add, sub: n ? `support@${ally}|${n}` : null, clear: ids.filter((id) => picks.includes(id)), less: t("ITAC.ui.support.less", { name }) } };
    });
    const at = options.findIndex(supOf);
    const rest = options.filter((x) => !supOf(x));
    options.length = 0; options.push(...rest.slice(0, at), ...rows, ...rest.slice(at));
  }
  const lines = linesOf(p, t, facts, { inst, desk });
  if (costly) lines.push(t("ITAC.ui.line.losesFull"));
  /* U153: a card of many stunts (three sixes) is a wall of equal buttons: the stunts on the target stand in small groups of what they do
     (damage, control, another opponent, the own idea), each under its caption, the ones that cannot be taken now last in their group.
     The keys follow the order shown. A card of a few stunts stays as it was. */
  const mainSt = options.filter((x) => x.icon?.startsWith("stunt:") && x.group?.id === "main");
  if (mainSt.length >= 5) {
    const theme = (x) => STUNT_THEME[String(x.icon).slice(6)] ?? "own";
    for (const x of mainSt) x.group = theme(x) === "reach" ? { id: "more", label: t("ITAC.ui.stunt.g.more") } : { id: `th:${theme(x)}`, label: t(`ITAC.ui.stunt.th.${theme(x)}`) };      // one caption for "another opponent"
    const rank = (x) => { const g = x.group?.id ?? ""; const i = g.startsWith("th:") ? STUNT_THEMES.indexOf(g.slice(3)) : g === "more" ? STUNT_THEMES.indexOf("reach") : g.startsWith("on:") ? STUNT_THEMES.length : g === "support" ? STUNT_THEMES.length + 1 : -1;      /* ANSI-2: the support of allies stands last */ return i * 2 + (x.disabled ? 1 : 0); };
    const moved = options.map((x, i) => ({ x, i, r: x.icon?.startsWith("stunt:") ? rank(x) : null }));
    const st = moved.filter((m) => m.r !== null).sort((a, b) => a.r - b.r || a.i - b.i).map((m) => m.x);
    let k = 0; for (let i = 0; i < options.length; i++) if (moved[i].r !== null) options[i] = st[k++];
  }
  /* U61: the one card of a quickly settled minion group: how many fall is a number on the card (it starts at what the damage says), and
     the two answers (knocked out, killed) send that number with them; at zero the one answer is "nobody falls" */
  /* U145: the number-only card of a group whose fate is a standing answer is the same counter with ONE answer ("3 fall"), not a row of
     equal buttons; the fate card after a single hit names the group's members in the plural with their number */
  if (kind === "minionsFate") for (const x of options) if (x.id === "ko" || x.id === "kill") x.label = t(`ITAC.opt.${x.id}.n`, { n: p.data?.removed ?? 0 });
  if (kind === "minionsQuick" || kind === "minionLoss") {
    const top = Math.max(0, ...(p.options ?? []).map((x) => Number(x.data?.n) || 0)), raw = own.vals?.[`mq:${p.id}`], v = Math.max(0, Math.min(top, Math.trunc(Number(raw ?? p.data?.suggested) || 0)));
    const pickOpt = (id) => options.find((x) => x.id === id) ?? null, mk = (x, label, icon) => (x ? { ...x, label, icon, group: null } : null);
    const shown = kind === "minionLoss" ? [v > 0 ? mk(pickOpt(`n:${v}`), t("ITAC.opt.minionsFall", { n: v }), "fate:ko") : mk(pickOpt("n:0"), t("ITAC.opt.minionsNone"), "react:pass")]
      : v > 0 ? [mk(pickOpt(`ko:${v}`), t("ITAC.opt.ko.n", { n: v }), "fate:ko"), mk(pickOpt(`kill:${v}`), t("ITAC.opt.kill.n", { n: v }), "fate:kill")] : [mk(pickOpt("none"), t("ITAC.opt.minionsNone"), "react:pass")];
    return { map: null, id: p.id, kind, proxy: false, pvFor: null, aboutId: p.about ?? null, aboutHead: true, check: false, title: titleOf({ ...p, to: "desk" }, t, facts, o.round), about: p.aboutName ?? nameOf(facts, p.about, t), lines, options: shown.filter(Boolean), multi: null, tokens: [], free: null, always: null, submit: null,
      count: { id: `mq:${p.id}`, value: v, min: 0, max: top, label: t("ITAC.ui.minions.fall"), of: t("ITAC.ui.minions.of", { n: p.data?.members ?? top }) } };
  }
  /* P6b-6: the two injury dice of Killer / Lucky Break: each answer is its die (the face as the picture) and the injury it gives */
  if (kind === "critPick" || kind === "critConfirm") for (const x of options) { const d = (p.options ?? []).find((o) => o.id === x.id)?.data; if (Number.isInteger(d?.d6)) x.icon = `die:${Math.max(1, Math.min(6, d.d6))}`; }
  if (oneTarget) lines.push(t("ITAC.ui.line.against", { name: nameOf(facts, stuntTargets[0], t) }));
  if (attPool != null) lines.push(t("ITAC.ui.line.attPool", { dice: attPool, attr: attrText(t, gmOdds.att.attr ?? inst?.attr) }));
  const max = p.max ?? options.length, min = p.min ?? 0;
  const multi = p.multi ? { min, max, n: picks.length } : null;
  const canSubmit = !multi || queue || (picks.length >= min && picks.length <= max);
  return {
    map: desk && kind === "direction" && Array.isArray(p.data?.zones) && p.data.zones.length > 1 ? { zones: p.data.zones.map((z, i) => ({ zone: bare(z), label: i ? String(i) : "" })), borders: (p.data.walls ?? []).map((w) => w.border).filter(Boolean) } : null,
    id: p.id, kind, proxy: p.kind === "proxy", pvFor: pb ? p.about : null, aboutId: p.about ?? null, aboutHead: true, check: queue || kind === "surprise", title: titleOf({ ...p, to: desk ? "desk" : "player" }, t, facts, o.round), about: p.aboutName ?? nameOf(facts, p.about, t), lines, options, multi, tokens,
    free: p.free ? { text: own.texts?.[p.id] ?? "", placeholder: t(desk ? "ITAC.ui.note.gm" : "ITAC.ui.note.player") } : null,
    gmExtra: gx?.ctl ?? null,
    always: desk && Array.isArray(p.always) && p.always.length ? { on: always, label: t("ITAC.ui.always", { name: p.aboutName ?? "" }), tip: t("ITAC.ui.always.tip", { name: p.aboutName ?? "" }) } : null,
    /* FXU3 (U202): the surprise card's button names what it confirms (nobody surprised is an answer, not "nothing chosen") */
    submit: multi ? { label: queue ? t("ITAC.Prompt.triggerQueue.Go") : kind === "surprise" ? t(!picks.length ? "ITAC.ui.surprise.confirm0" : picks.length >= allIds.length ? "ITAC.ui.surprise.confirmAll" : "ITAC.ui.surprise.confirm", { n: picks.length, max: allIds.length }) : t("ITAC.ui.confirm", { n: picks.length, max }), disabled: canSubmit ? null : t("ITAC.ui.pickMore"),
      req: canSubmit ? p.answerReq(queue || kind === "surprise" ? { order: [], skip: allIds.filter((id) => !picks.includes(id)) } : picks.slice()) : null } : null,      // ANSG (FXT-10): the surprise card answers as a round card does
  };
}
