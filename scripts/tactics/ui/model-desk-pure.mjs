/* scripts/tactics/ui/model-desk-pure.mjs -- the GM desk: step texts, overrides, instance and manual data, units, fight commands and deskData.
   Moved unchanged out of model-pure.mjs by cleanup C7 (IPU-28); model-pure.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Pure like model-pure.mjs (no Foundry or browser globals, node-tested in check-ui.mjs). */
import { dice } from "../../rules/index.mjs";
import { sceneData } from "./scene-pure.mjs";
import { allRows, CAT_OF } from "../kit-pure.mjs";
import { outOf } from "../desk-pure.mjs";
import { has, cap, marks, labelOf, costText, nameOf, pct, zoneText, rosterOf, waitingData, usersText, rollMine, rollButtons } from "./model-pure.mjs";
import { rollLabel, instText, askData } from "./model-ask-pure.mjs";
import { instTitle, CAT_ORDER, slotsOf, vitalsOf, membersOf } from "./model-dock-pure.mjs";

/* ------------------------------------------------------------------ the GM desk */
const stepText = (t, s) => t(`ITAC.ui.step.${s}`, {}, cap(s));
/** D99 (spec 15): what an answer says beyond yes or no: carried out only in part, which kind of change stayed as it was (an undo
    whose inverse the map or a sheet refused), an action that went to the GM's hand (D90). The GM reads what to do about it; a player
    is only told to turn to the GM (U67: nothing about how the fight is run). -> [text] for a warning each */
/** D94 (U33: every number about one roll has one source): what an answer of the executor about a declaration is remembered under, the
    pool and the reach alike: the fight's revision AND the revision of the map and the sheets (ui/main.mjs `factsRev`). */
export const previewKey = (combatId, rev, facts, cid, decl, ids = null) => `${combatId}|${rev}|${facts}|${cid}|${JSON.stringify(decl)}${ids ? `|${ids.join(",")}` : ""}`;
const FAILED_KIND = (k) => (k === "actor" ? "actor" : k.startsWith("item") ? "item" : k.startsWith("effect") || k === "fx" ? "effect" : k.startsWith("token") ? "token" : k === "zones" ? "zones" : k === "message" ? "message" : k.startsWith("summon") ? "summon" : k === "sys" ? "sys" : "other");
export function envNotes(env, t, staff = false) {
  if (!env || typeof env !== "object") return [];
  const failed = Array.isArray(env.failed) ? env.failed : [];
  if (!staff) return env.partial || failed.length ? [t("ITAC.warn.partialPlayer")] : [];
  const out = [];
  if (failed.length) out.push(t("ITAC.warn.failed", { list: [...new Set(failed.map((f) => t(`ITAC.failed.${FAILED_KIND(String(f?.t ?? ""))}`)))].join(", ") }));
  else if (env.partial) out.push(t("ITAC.warn.partial"));
  if (env.parked) out.push(t("ITAC.warn.parked"));
  return out;
}
/** The override controls of one instance in progress (spec 14.1): each control carries the request it sends.
    -> [{ id, type: "number" | "choice" | "button" | "select", group, label, value?, min?, max?, choices?, req }] */
export function overrideControls(i, facts, t) {
  const ovr = i.commands?.find((c) => c.id === "override");
  if (!ovr) return [];
  const out = [], R = (op, payload = {}) => ovr.req(op, payload);
  const keys = new Map((i.rolls ?? []).map((r) => [r.key, r]));
  const main = i.flow === "attack" ? "attack" : i.steps?.includes("roll") ? "roll" : null;
  if (main && !keys.has(main)) keys.set(main, { key: main, dice: null, sixes: null, waiting: true });
  for (const r of keys.values()) {
    const label = rollLabel(t, r.key, facts);
    if (r.sixes == null) out.push({ id: `pool:${r.key}`, type: "number", group: "dice", label: t("ITAC.ui.ovr.pool", { roll: label }), value: r.dice ?? 1, min: 1, max: 40, req: (v) => R("setPool", { roll: r.key, total: v }) });
    out.push({ id: `sixes:${r.key}`, type: "number", group: "dice", label: t("ITAC.ui.ovr.sixes", { roll: label }), value: r.sixes ?? 0, min: 0, max: 40, req: (v) => R("setSixes", { roll: r.key, sixes: v }) });
  }
  for (const x of i.targets ?? []) {
    const o = (i.outcomes ?? []).find((q) => q.target === x.id);
    if (i.steps?.includes("outcome")) out.push({ id: `hit:${x.id}`, type: "choice", group: "result", label: t("ITAC.ui.ovr.outcome", { name: x.name }), value: o ? (o.hit ? "hit" : "miss") : null,
      choices: [{ id: "hit", label: t("ITAC.ui.ovr.hit"), req: R("setOutcome", { target: x.id, hit: true }) }, { id: "miss", label: t("ITAC.ui.ovr.miss"), req: R("setOutcome", { target: x.id, hit: false }) }] });
    if (i.steps?.includes("damage")) out.push({ id: `dmg:${x.id}`, type: "number", group: "result", label: t("ITAC.ui.ovr.damage", { name: x.name }), value: 0, min: 0, max: 99, req: (v) => R("setDamage", { target: x.id, amount: v }) });
  }
  const at = (i.steps ?? []).indexOf(i.step);
  if (at >= 0 && at < i.steps.length - 1) out.push({ id: "skip", type: "button", group: "step", icon: "skip", label: t("ITAC.ui.ovr.skip"), req: R("skipStep") });
  if (at > 0) out.push({ id: "goto", type: "select", group: "step", label: t("ITAC.ui.ovr.goto"), choices: i.steps.slice(0, at).map((s) => ({ id: s, label: stepText(t, s), req: R("goToStep", { step: s }) })) });
  out.push({ id: "abortRefund", type: "button", group: "end", icon: "refund", label: t("ITAC.ui.ovr.abortRefund"), req: R("abort", { refund: true }) },
    { id: "abortSpent", type: "button", group: "end", icon: "spent", danger: true, label: t("ITAC.ui.ovr.abortSpent"), req: R("abort", { refund: false }) },
    { id: "manual", type: "button", group: "end", icon: "hand", label: t("ITAC.cmd.resolve"), req: R("manual", { result: {} }) });
  return out;
}
/* the chance that the attack about to be rolled lands: against the defence its target has declared (the pool the engine noted with the
   answer), else against nobody. Several targets with a defence among them have no one number: none is shown (D28: the line showed the
   undefended chance after a block or a dodge had been chosen on a card that named a lower one). */
function attChance(i, pool) {
  const defs = (i.defs ?? []).filter((x) => (i.targets ?? []).some((q) => q.id === x.target));
  if (!defs.length) return pct(dice.pSuccess(Math.max(1, pool)));
  if ((i.targets ?? []).length !== 1 || !Number.isFinite(defs[0].dice)) return null;
  return pct(dice.pHit(Math.max(1, pool), Math.max(1, defs[0].dice)));
}
function instData(i, model, own, facts, t) {
  const open = own.override === i.inst;
  const amend = i.commands?.find((c) => c.id === "amend"), veto = i.commands?.find((c) => c.id === "veto"), ovr = i.commands?.find((c) => c.id === "override");
  const att = (i.rolls ?? []).find((r) => r.key === "attack" || r.key === "roll");
  const rolls = (i.rolls ?? []).map((r) => ({ key: r.key, label: rollLabel(t, r.key, facts), dice: r.dice ?? null, sixes: r.sixes, waiting: !!r.waiting,
    text: r.waiting ? t("ITAC.ui.roll.waiting", { dice: r.dice ?? "?", users: usersText(r, facts, t) }) : t(r.state === "push" && !rollMine(r, facts) ? "ITAC.ui.roll.pushable" : "ITAC.ui.roll.done", { dice: r.dice ?? "?", sixes: r.sixes ?? 0, users: usersText(r, facts, t) }),
    state: r.state ?? (r.waiting ? "owed" : "done"), buttons: r.state ? rollButtons(r, facts, t) : [],
    chance: r.waiting && Number.isFinite(r.dice) && r === att ? attChance(i, r.dice) : null }));
  const others = rosterOf({ ...facts, view: facts.view }, i.actor).filter((r) => !(i.targets ?? []).some((x) => x.id === r.id));
  const from = i.targets?.[0]?.id;
  return {
    id: i.inst, actor: i.actorName ?? t("ITAC.ui.who.gm"), action: instTitle(t, i), targets: (i.targets ?? []).map((x) => x.name), text: instText(t, facts, i),
    step: stepText(t, i.step), cause: i.cause && i.cause !== "turn" ? t(`ITAC.ui.cause.${i.cause}`, {}, String(i.cause)) : null, causeMark: i.cause === "interrupt" ? "out" : null,      /* U93: taken out of turn: the desk draws the hook, the word is its name */ locked: !!i.locked, child: !!i.parent,
    rolls, outcomes: (i.outcomes ?? []).map((o) => ({ name: o.name, text: o.hit ? t("ITAC.ui.ovr.hit") : t("ITAC.ui.ovr.miss"), hit: o.hit })),
    commands: [veto ? { id: "veto", label: own.sure === `${i.inst}:veto` ? t("ITAC.ui.sure.veto") : labelOf(t, veto.label), req: veto.req, danger: true, confirm: true, armed: own.sure === `${i.inst}:veto` } : null, ovr ? { id: "override", label: labelOf(t, ovr.label), toggle: true, on: open } : null].filter(Boolean),
    /* U4: the three ways to end the action by hand are small buttons that ask a second click (the first one spells the button out) */
    override: open ? overrideControls(i, facts, t).map((c) => (c.type === "button" ? { ...c, confirm: true, armed: own.sure === `${i.inst}:${c.id}` } : c)) : null,
    retarget: open && from && others.length ? { label: t("ITAC.ui.ovr.retarget"), choices: others.map((r) => ({ id: r.id, label: r.name, req: amend ? amend.req({ action: i.action, targets: [r.id] }) : ovr.req("retarget", { from, to: r.id }) })) } : null,
  };
}
export function manualData(m, own, facts, t) {
  const f = own.manual?.[m.inst] ?? {}, resolve = m.commands.find((c) => c.id === "resolve"), abort = m.commands.find((c) => c.id === "abort");
  const cost = m.actor && ["none", "quick", "full"].includes(f.cost) ? f.cost : "none";      // D111: nobody's action (a hazard, a challenge's consequence) has no price to pick
  /* D111 (spec 12: a parked step says what is left to do): what a failed challenge does, that the engine has no rule for */
  const fxWhy = m.fx ? t(m.fx.kind === "blast" ? "ITAC.ui.manual.challengeFx.blast" : m.fx.round ? "ITAC.ui.manual.challengeFx.round" : "ITAC.ui.manual.challengeFx", { name: m.fx.name ?? t("ITAC.Someone"), effect: t(`ITAC.ui.effect.${m.fx.kind}`, {}, String(m.fx.kind)) }) : null;
  const damage = (m.targets ?? []).map((x) => ({ target: x.id, name: x.name, amount: Math.max(0, Math.trunc(Number(f.damage?.[x.id]) || 0)) }));
  const result = { cost, note: String(f.note ?? "").slice(0, 300), damage: damage.filter((d) => d.amount > 0).map((d) => ({ target: d.target, amount: d.amount })) };
  return { id: m.inst, actor: m.actorName ?? t("ITAC.ui.who.gm"), title: instTitle(t, m), text: instText(t, facts, m), why: m.failed ? t("ITAC.ui.manual.failed", { step: stepText(t, m.failed.step) }) : m.byHand === "seat" ? t("ITAC.ui.manual.seat") : fxWhy, cause: m.cause && m.cause !== "turn" ? t(`ITAC.ui.cause.${m.cause}`, {}, String(m.cause)) : null, causeMark: m.cause === "interrupt" ? "out" : null,
    costs: m.actor ? ["none", "quick", "full"].map((id) => ({ id, unit: id, label: costText(t, id), on: id === cost })) : null, note: { value: f.note ?? "", placeholder: t("ITAC.ui.manual.note") }, damage,
    resolve: { label: t("ITAC.ui.manual.resolve"), req: resolve.req(result) }, abort: { label: labelOf(t, abort.label), req: abort.req } };
}
/* U60: ONE COMBATANT AT A GLANCE, for the GM (the head of the desk's character tab; the token clicked on the map is the one shown):
   where it stands, Health and Resolve, the slots of its turn, its states, and the last things done by it or to it (the journal's own
   lines). Staff only: the desk is never built for a player. Nothing here is new knowledge: the sheet, the map and the journal hold it.
   -> { id, name, img, zone, group, hidden, vitals, slots, states: [{ id, icon, label, tip }], last: [{ id, round, text, undone }], lastLabel, lastNone } */
export const STATE_ICON = { broken: "fa-heart-crack", unconscious: "fa-bed", dying: "fa-skull-crossbones", dead: "fa-skull", stressedOut: "fa-battery-empty", grappled: "fa-hands-holding", grappling: "fa-hand-back-fist", snared: "fa-link", immobilised: "fa-lock", trapped: "fa-dungeon",
  unaware: "fa-eye-slash", stunned: "fa-face-dizzy", burning: "fa-fire", airborne: "fa-dove", carrying: "fa-people-carry-box", carried: "fa-people-carry-box", invisible: "fa-ghost", huge: "fa-up-right-and-down-left-from-center", suffocating: "fa-lungs", inVehicle: "fa-car-side", intangible: "fa-ghost", conductive: "fa-magnet" };
export const UNIT_LAST = 3;
export function unitData(cid, model, facts, t) {
  const c = facts.c?.(cid);
  if (!c) return null;
  const st = facts.view?.statuses?.[cid] ?? [], other = (id) => (id && facts.c?.(id) ? facts.c(id).name : t("ITAC.Someone")), spot = facts.where?.(cid) ?? null, v = facts.vitals?.(cid) ?? null, group = c.kind === "minions";
  const states = st.map((s) => ({ id: s.id, icon: STATE_ICON[s.id] ?? "fa-circle-dot", label: t(`ITAC.status.${s.id}`, {}, cap(s.id)),
    tip: s.id === "grappled" && s.data?.by ? t("ITAC.ui.status.heldBy", { name: other(s.data.by) }) : s.id === "grappling" && s.data?.held ? t("ITAC.ui.status.holds", { name: other(s.data.held) }) : s.id === "carried" && s.data?.by ? t("ITAC.ui.status.carriedBy", { name: other(s.data.by) }) : null }));
  const out = outOf(facts.view, cid, facts.sheet?.(cid) ?? null);
  if (out && !states.some((s) => s.id === out.reason)) states.unshift({ id: out.reason, icon: STATE_ICON[out.reason], label: t(`ITAC.status.${out.reason}`, {}, cap(out.reason)), tip: null });      // Health 0 with no mark yet (U45)
  const budget = facts.budget?.(cid) ?? null;
  const last = (model?.journal ?? []).filter((j) => (j.who ?? []).includes(cid) && j.state !== "open").slice(0, UNIT_LAST).map((j) => ({ id: j.id, round: j.round ?? null, roundTip: j.round != null ? t("ITAC.ui.round", { n: j.round }) : null, text: marks(t, j.text || j.pub, facts) || t("ITAC.ui.journal.noText"), undone: j.state === "undone" }));
  return { id: cid, name: c.name ?? "", img: c.img ?? null, zone: spot ? zoneText(facts, t, spot) : null, hidden: facts.hidden?.(cid) ? t("ITAC.map.mark.hidden") : null,
    /* a minion group: its Health is how many stand [B2827] (the system keeps a fixed top of ten for it, which is no fact of the group) */
    group: group ? membersOf(facts, cid, t) : null,
    vitals: vitalsOf(facts, cid, t), slots: budget ? slotsOf({ budget }, t).map(({ req, ...s }) => s) : [], states,
    last, lastLabel: t("ITAC.ui.unit.last"), lastNone: t("ITAC.ui.unit.last.none"), statesNone: t("ITAC.ui.unit.fine") };
}
/** Everything the desk draws. -> { show, count, tab, waiting, turn, stack, manual, cards, journal, npcs, mode } */
const kitNames = (type) => allRows().filter((r) => r.cat === (CAT_OF[type] ?? type)).map((r) => ({ id: r.name, label: r.of ? `${r.name} (${r.of})` : r.name })).sort((x, y) => x.label.localeCompare(y.label));
/* FXP (U180): the GM stops the fight or starts it again (round 1, new cards; the crew stays seated: state-pure.crewOf) from the desk's
   Table tab; each asks "Sure?" first (the desk's `sure`, as a step's commands do). A stopped fight starts again with the tracker's begin. */
function fightCmds(own, t) {
  const cmd = (id, req) => ({ id, label: t(own.sure === `fight:${id}` ? "ITAC.ui.end.sure" : `ITAC.ui.fight.${id}`), confirm: true, danger: true, armed: own.sure === `fight:${id}`, req });
  return { title: t("ITAC.ui.fight.title"), hint: t("ITAC.ui.fight.hint"), cmds: [cmd("restart", { op: "start", restart: true }), cmd("stop", { op: "stop" })] };
}
/** FXR (U190): who a hazard on a zone can still matter to. The dead are out; an NPC out of action too (its fate is the GM's word [B2771]);
    a broken or unconscious hero stays: damage while broken is another critical injury [B2708]. */
export function hazardFit(view, id, c = null, npc = false) {
  const o = outOf(view, id, c);
  return !o || (o.reason !== "dead" && !npc);
}
export function deskData(model, own, facts, t) {
  if (!model) return { show: false };
  const cards = model.cards.map((c) => askData(c, { t, facts, own, desk: true, info: [...model.info, ...model.manual], round: model.turn?.round }));
  const rounds = [];
  for (const j of model.journal) {
    let r = rounds[rounds.length - 1];
    if (!r || r.round !== j.round) rounds.push((r = { round: j.round, label: t("ITAC.ui.round", { n: j.round ?? "?" }), rows: [] }));
    r.rows.push({ id: j.id, text: marks(t, j.text || j.pub, facts) || t("ITAC.ui.journal.noText"), state: j.state,
      /* FXV (P8b-7, R14): what this undo could not take back stays under its line until the fight ends, for the GM to put right by hand */
      failed: j.failed?.length ? t("ITAC.ui.journal.undoFailed", { list: [...new Set(j.failed.map((f) => t(`ITAC.failed.${FAILED_KIND(String(f?.t ?? ""))}`)))].join(", ") }) : null,
      undo: j.undo ? { label: t("ITAC.ui.undo"), also: j.undo.alsoUndoes ? t("ITAC.ui.undo.also", { n: j.undo.alsoUndoes }) : null, req: j.undo.req, armed: own.undo === j.id,
        force: j.undo.alsoUndoes ? { label: t("ITAC.ui.undo.only"), req: j.undo.force.req() } : null,
        drift: own.drift === j.id ? j.undo.force.modes.map((m) => ({ id: m, label: t(`ITAC.ui.drift.${m}`), req: j.undo.force.req(m) })) : null } : null });
  }
  const POL = { block: ["ask", "always", "never"], dodge: ["ask", "always", "never"], onBroken: ["ask", "ko", "kill", "crit"], push: ["rules", "ask", "never"], major: ["no", "yes"] };      // push "rules": major NPCs and minion groups push, others do not; major: injuries rolled like a hero's
  /* an NPC out of Resolve often gives up or runs: a hint for the GM, nothing happens by itself */
  const spent = (id) => (facts.staff && facts.resolve?.(id) === 0 ? t("ITAC.ui.npc.spent") : null);
  const npcs = (model.npcs ?? []).map((n) => ({ id: n.id, name: n.name, note: spent(n.id),
    policy: [...Object.entries(POL).map(([k, vals]) => ({ id: k, label: t(`ITAC.ui.policy.${k}`), choices: vals.map((v) => ({ id: v, label: t(`ITAC.ui.policy.${v}`), on: n.policy[k] === v, req: n.policyReq({ [k]: v }) })) })),
      /* U61: a minion group can be settled quickly: one card per hit (how many fall, knocked out or killed), no defence, no pushed roll */
      ...(n.group ? [{ id: "quick", label: t("ITAC.ui.policy.quick"), tip: t("ITAC.ui.policy.quick.tip"), choices: [false, true].map((v) => ({ id: v ? "yes" : "no", label: t(`ITAC.ui.policy.${v ? "yes" : "no"}`), on: (n.policy.quick === true) === v, req: n.policyReq({ quick: v }) })) }] : [])],
    reveal: ["stats", "powers", "health"].map((k) => ({ id: k, label: t(`ITAC.ui.reveal.${k}`), on: !!n.revealed[k], req: n.revealReq({ [k]: !n.revealed[k] }) })) }));
  const na = model.npcAll, npcAll = na ? { id: "all", name: t("ITAC.ui.table.allNpcs"), tip: t("ITAC.ui.table.allNpcs.tip"),      // TEMPO-2
    policy: ["block", "dodge", "onBroken"].map((k) => ({ id: k, label: t(`ITAC.ui.policy.${k}`), choices: POL[k].map((v) => ({ id: v, label: t(`ITAC.ui.policy.${v}`), on: na.policy[k] === v, req: na.policyReq({ [k]: v }) })) })) } : null;
  const waiting = waitingData(model.waiting, facts, t);
  const count = cards.length + model.manual.length;
  /* the GM's own forced move (who, away from whom or straight up or down, how far, how hard) and fall, for what no action of the engine
     throws: a Slam along a charge's path is the engine's own ([A36], P4-1, P4-2) */
  const everyone = Object.keys(facts.view?.ledger ?? {}).filter((id) => facts.c?.(id)).map((id) => ({ id, label: facts.c(id).name }));
  const fo = own.force ?? {}, fWho = everyone.some((x) => x.id === fo.who) ? fo.who : null, ways = [{ id: "@up", label: t("ITAC.ui.force.up"), dir: "up" }, { id: "@down", label: t("ITAC.ui.force.down"), dir: "down" }], fWay = ways.find((x) => x.id === fo.from) ?? null, fFrom = fWay ? fWay.id : fo.from !== fWho && everyone.some((x) => x.id === fo.from) ? fo.from : null;
  const fDist = Math.max(1, Math.min(12, Math.trunc(Number(fo.distance) || 1))), fDmg = Math.max(0, Math.min(99, Math.trunc(Number(fo.damage) || 0)));
  const force = { title: t("ITAC.ui.force"), who: { label: t("ITAC.ui.force.who"), value: fWho, choices: everyone }, from: { label: t("ITAC.ui.force.from"), value: fFrom, choices: [...everyone.filter((x) => x.id !== fWho), ...ways.map(({ id, label }) => ({ id, label }))] },
    distance: { label: t("ITAC.ui.force.distance"), value: fDist, min: 1, max: 12 }, damage: { label: t("ITAC.ui.force.damage"), value: fDmg, min: 0, max: 99 },
    push: { label: t("ITAC.ui.force.push"), disabled: !fWho ? t("ITAC.ui.force.needWho") : !fFrom ? t("ITAC.ui.force.needFrom") : null, req: fWho && fFrom ? (fWay ? { op: "forcedMove", combatant: fWho, direction: fWay.dir, distance: fDist, damage: fDmg, kind: "knockback" } : { op: "forcedMove", combatant: fWho, awayFrom: fFrom, by: fFrom, distance: fDist, damage: fDmg, kind: "knockback" }) : null },
    fall: { label: t("ITAC.ui.force.fall"), disabled: fWho ? null : t("ITAC.ui.force.needWho"), req: fWho ? { op: "fall", combatant: fWho } : null } };
  /* P5: a hazard the GM lets loose by hand (an explosion, an area attack, fire, vacuum, a disease), on a zone with people in it or on one character */
  const HZ = { blast: [["rating", 1, 20, 4]], area: [["pool", 1, 40, 8], ["damage", 0, 40, 5]], fire: [["intensity", 1, 12, 6]], vacuum: [], disease: [["virulence", 0, 12, 0]] };
  const ho = own.hazard ?? {}, hKind = HZ[ho.kind] ? ho.kind : "blast", zonal = ["blast", "area", "fire"].includes(hKind);
  const spots = zonal ? (facts.places?.() ?? []).map((p) => ({ ...p, ids: (p.ids ?? []).filter((id) => hazardFit(facts.view, id, facts.sheet?.(id) ?? null, !!(facts.sheet?.(id)?.npc ?? facts.c?.(id)?.npc))) })).filter((p) => p.ids.length) : [];      // FXR (U190)
  const hWhere = [...spots.map((p) => ({ id: `z:${p.zone}`, label: t("ITAC.ui.hz.zoneOf", { zone: zoneText(facts, t, p.zone), names: p.ids.map((id) => nameOf(facts, id, t)).join(", ") }) })), ...everyone.map((x) => ({ id: `c:${x.id}`, label: x.label }))];
  const hAt = hWhere.some((x) => x.id === ho.where) ? ho.where : null, hNums = HZ[hKind].map(([id, min, max, dflt]) => ({ id, label: t(`ITAC.ui.hz.${id}`), min, max, value: Math.max(min, Math.min(max, Math.trunc(Number(ho[id] ?? dflt)) || 0)) }));
  const hN = Object.fromEntries(hNums.map((x) => [x.id, x.value])), hZone = hAt?.startsWith("z:") ? hAt.slice(2) : null, hWho = hAt?.startsWith("c:") ? hAt.slice(2) : null;
  const hTargets = hZone ? spots.find((p) => p.zone === hZone)?.ids ?? [] : hWho ? [hWho] : [], hSub = hZone ? { zone: hZone } : { combatant: hWho };
  const hReq = !hAt ? null : hKind === "fire" ? model.fireReq(hN.intensity, hTargets, !!hZone) : model.hazardReq({ type: hKind, ...hN, ...(hZone ? { zone: hZone } : {}), targets: hTargets }, hSub);
  const hazard = { title: t("ITAC.ui.hz"), kind: { label: t("ITAC.ui.hz.kind"), value: hKind, choices: Object.keys(HZ).map((id) => ({ id, label: t(`ITAC.ui.hz.kind.${id}`) })) }, hint: t(`ITAC.ui.hz.hint.${hKind}`),
    where: { label: t(zonal ? "ITAC.ui.hz.where" : "ITAC.ui.force.who"), value: hAt, choices: hWhere }, nums: hNums, run: { label: t("ITAC.ui.hz.run"), disabled: hAt ? null : t(zonal ? "ITAC.ui.hz.needWhere" : "ITAC.ui.force.needWho"), req: hReq } };
  /* P5: the karma notes of the fight (spec 9.11): what the engine wrote down by itself and what the GM adds */
  const KK = ["wreckedZone", "savedBystanders", "failedBystanders", "killed"], ko = own.karma ?? {}, kKind = KK.includes(ko.kind) ? ko.kind : "savedBystanders", kWho = everyone.some((x) => x.id === ko.who) ? ko.who : null, kNote = String(ko.note ?? "").slice(0, 200);
  const karma = { title: t("ITAC.ui.karma"), empty: t("ITAC.ui.karma.empty"), rows: (model.karma ?? []).map((k) => ({ id: k.id, kind: t(`ITAC.ui.karma.${k.kind}`, {}, String(k.kind)), who: k.whoName ?? "", round: k.round != null ? t("ITAC.ui.round", { n: k.round }) : "", note: k.note ?? "" })),
    kind: { label: t("ITAC.ui.karma.kind"), value: kKind, choices: KK.map((id) => ({ id, label: t(`ITAC.ui.karma.${id}`) })) }, who: { label: t("ITAC.ui.force.who"), value: kWho, choices: everyone },
    note: { value: ko.note ?? "", placeholder: t("ITAC.ui.karma.note") }, add: { label: t("ITAC.ui.karma.add"), disabled: kWho ? null : t("ITAC.ui.force.needWho"), req: kWho ? model.karmaReq({ who: kWho, kind: kKind, ...(kNote.trim() ? { note: kNote.trim() } : {}) }) : null } };
  /* P6: every item of a sheet with its state, and the GM's settings for it (out of the fight, which book entry, what it is about, who summoned whom) */
  const kq = own.kit ?? {}, kitWho = everyone.some((x) => x.id === kq.who) ? kq.who : model.turn?.combatant && everyone.some((x) => x.id === model.turn.combatant) ? model.turn.combatant : everyone[0]?.id ?? null;
  const kk = own.tab === "kit" && kitWho ? facts.kit?.(kitWho) ?? null : null, kRows = kk?.rows ?? [], cnt = (s) => kRows.filter((r) => r.state === s).length;
  const kit = own.tab !== "kit" ? null : { unit: kitWho ? unitData(kitWho, model, facts, t) : null, who: { label: t("ITAC.ui.kit.who"), value: kitWho, choices: everyone }, empty: kRows.length ? null : t("ITAC.ui.kit.empty"),
    counts: kRows.length ? t("ITAC.ui.kit.counts", { auto: cnt("auto"), assist: cnt("assist"), hand: cnt("hand") }) : null,
    summon: kitWho ? { label: t("ITAC.ui.kit.summonOf"), value: facts.c?.(kitWho)?.summonOf ?? null, none: t("ITAC.ui.kit.nobody"), choices: everyone.filter((x) => x.id !== kitWho), req: (owner) => model.summonReq(kitWho, owner) } : null,
    groups: CAT_ORDER.filter((c) => c !== "boost" && c !== "limit").map((c) => ({ id: c, label: t(`ITAC.kit.cat.${c}`), rows: kRows.filter((r) => (["boost", "limit"].includes(r.cat) ? "power" : r.cat) === c)
      .sort((x, y) => String(x.of ?? x.name).localeCompare(String(y.of ?? y.name)) || Number(!!x.of) - Number(!!y.of)).map((r) => ({ id: r.item, name: r.name, sub: r.of ? t("ITAC.ui.kit.of", { name: r.of }) : r.unknown ? t("ITAC.ui.kit.unknown") : null, cat: ["boost", "limit"].includes(r.cat) ? t(`ITAC.kit.cat.${r.cat}`) : null,
        state: r.state, stateText: t(`ITAC.kit.state.${r.state}`), note: r.state === "hand" && r.why ? t(`ITAC.kit.why.${r.why}`, {}, "") : r.barred ? t("ITAC.kit.note.barred") : t(`ITAC.kit.note.${r.note}`, {}, ""), open: kq.open === r.item || (kq.open === undefined && !!r.needs),
        off: { label: t("ITAC.ui.kit.off"), choices: [{ id: "has", label: t("ITAC.ui.kit.has"), on: r.state !== "off", req: model.kitReq(kitWho, r.item, "off", false) }, { id: "lost", label: t("ITAC.ui.kit.lost"), on: r.state === "off", req: model.kitReq(kitWho, r.item, "off", true) }] },
        map: r.unknown ? { label: t("ITAC.ui.kit.map"), choices: kitNames(r.type), req: (name) => model.kitReq(kitWho, r.item, "kit", name || null) } : null,
        alt: r.alt ? { label: t(`ITAC.kit.alt.${r.alt}`), choices: [{ id: "no", label: t("ITAC.ui.no"), on: !r.altOn, req: model.kitReq(kitWho, r.item, "alt", false) }, { id: "yes", label: t("ITAC.ui.yes"), on: !!r.altOn, req: model.kitReq(kitWho, r.item, "alt", true) }] } : null,
        types: r.note === "flag" ? { label: t("ITAC.ui.kit.types"), value: (kk.pass?.[r.key === "vulnerable" ? "vulnerable" : "immune"] ?? []).join(", "), req: (text) => model.kitReq(kitWho, r.item, "types", String(text ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)) } : null })) })).filter((g) => g.rows.length) };
  return {
    show: true, count, tab: ["now", "journal", "scene", "table", "kit"].includes(own.tab) ? own.tab : "now", collapsed: !!own.collapsed, kit,
    tabs: [{ id: "now", label: t("ITAC.ui.tab.now"), n: count }, { id: "journal", label: t("ITAC.ui.tab.journal"), n: 0 }, { id: "scene", label: t("ITAC.ui.tab.scene"), n: 0 }, { id: "table", label: t("ITAC.ui.tab.table"), n: 0 }, { id: "kit", label: t("ITAC.ui.tab.kit"), n: 0 }],
    scene: own.tab === "scene" ? sceneData(facts.view, own.scene ?? {}, facts, t) : null,      // P7: the chase, the vehicles, the challenges (scene-pure.mjs)
    /* FXA2 (U197): on the Now tab the strip "waiting for: you (...)" only repeats the cards under it when the table waits for the GM
       alone: it is left out there (one home per fact, U51), so the cards keep its room; another tab, or anybody else waited for, keeps it */
    waitHide: (["now", "journal", "scene", "table", "kit"].includes(own.tab) ? own.tab : "now") === "now" && waiting.length > 0 && waiting.every((w) => w.mine) && (cards.length + model.info.length + model.manual.length) > 0,
    title: t("ITAC.ui.desk"), waiting, waitingLabel: t("ITAC.ui.waitingFor"), nobody: model.turn?.combatant ? t("ITAC.ui.wait.nobody", { name: model.turn.name ?? "" }) : t("ITAC.ui.wait.idle"),
    turn: "",      // U52: the round and whose turn it is stand on the initiative bar (and the name, numbered, on the bar of the dock)
    turnNote: model.turn?.combatant && facts.c?.(model.turn.combatant)?.npc ? spent(model.turn.combatant) : null,
    stack: model.info.map((i) => instData(i, model, own, facts, t)).reverse(), manual: model.manual.map((m) => manualData(m, own, facts, t)),
    cards, force, hazard, karma, empty: t("ITAC.ui.desk.empty"), journal: rounds, journalEmpty: t("ITAC.ui.journal.empty"), npcs, npcAll, npcsEmpty: t("ITAC.ui.table.empty"), npcsTitle: t("ITAC.ui.table.npcs"),
    mode: { label: t("ITAC.ui.mode"), choices: ["tactical", "free"].map((m) => ({ id: m, label: t(`ITAC.ui.mode.${m}`), on: model.mode === m, req: model.modeReq(m) })) },
    fight: fightCmds(own, t),
    labels: { override: t("ITAC.cmd.override"), set: t("ITAC.ui.set"), step: t("ITAC.ui.stepLabel"), queue: t("ITAC.ui.queue"), action: t("ITAC.ui.inProgress"), manual: t("ITAC.ui.manual"), collapse: t("ITAC.ui.desk.collapse"), expand: t("ITAC.ui.desk.expand", { n: count }),
      reveal: t("ITAC.ui.reveal"), since: t("ITAC.ui.wait.since"), groups: { dice: t("ITAC.ui.ovr.g.dice"), result: t("ITAC.ui.ovr.g.result"), step: t("ITAC.ui.ovr.g.step"), end: t("ITAC.ui.ovr.g.end") }, cost: t("ITAC.ui.manual.cost"), damage: t("ITAC.ui.manual.damage"), below: t("ITAC.ui.below", { n: "{n}" }) },      // FXU3 (U203): the chip of rows under a held button ({n} filled by the desk)
  };
}
