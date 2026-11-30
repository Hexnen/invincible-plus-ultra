/* scripts/combat/bar-read.mjs -- disposition and reading a combatant (the privacy rules live here).
   Moved unchanged out of bar.mjs by cleanup C7 (IPU-28); bar.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Only declarations that hold none of the bar's state (its many `let`s stay in bar.mjs, which alone assigns them). */
import { unitOf } from "../challenges/lang.mjs";
import { groupsFor } from "../party/actions.mjs";
import * as Tac from "../tactics/source.mjs";
import { MOD } from "../util.mjs";
import { VIDEO, num } from "./bar.mjs";

/* ---------- disposition ---------- */
const D = () => CONST.TOKEN_DISPOSITIONS ?? { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };
function dispOf(raw) {
  const d = D(), n = Number(raw);
  return n === d.FRIENDLY || n === d.NEUTRAL || n === d.HOSTILE || n === d.SECRET ? n : d.NEUTRAL;
}
export function dispKey(n) {
  const d = D();
  return n === d.FRIENDLY ? "friendly" : n === d.HOSTILE ? "hostile" : n === d.SECRET ? "secret" : "neutral";
}

/* ---------- reading a combatant (the privacy rules live here) ---------- */
const normName = (s) => String(s ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
function nameOf(c, actor) {
  const n = normName(c.name);
  const generic = ["", "challenge", "wyzwanie"];
  if (actor?.type === "challenge" && generic.includes(n.toLocaleLowerCase())) return normName(actor.name) || n || "?";
  return n || normName(actor?.name) || "?";
}
function pictureOf(c, td, actor) {
  for (const src of [td?.texture?.src, c.img, actor?.img]) {
    if (src && !String(src).includes("*") && !VIDEO.test(src)) return src;   // wildcards and videos cannot sit in an <img>
  }
  return "";
}
export function controlledIds() {
  try { return new Set((canvas?.tokens?.controlled ?? []).map((o) => o.document?.id).filter(Boolean)); } catch { return new Set(); }
}
const fmtInit = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** May this client see the combatant at all (a GM sees all; a player not a hidden combatant, a hidden token it does not own, a secret token)?
    One rule for the bar's tiles and the start banner's count (sweep S034). */
export function seen(c) {
  if (game.user.isGM) return true;
  const td = c?.token ?? null;
  const actor = c?.actor ?? td?.actor ?? null;
  const owner = !!(actor?.isOwner || c?.isOwner);
  return !!c?.visible && !(td?.hidden && !owner) && !td?.isSecret;
}
export function read(c, isActive, ctx) {
  const gm = !!game.user.isGM;
  const td = c.token ?? null;
  const actor = c.actor ?? td?.actor ?? null;
  const owner = gm || !!(actor?.isOwner || c.isOwner);
  if (!seen(c)) return null;
  /* U118: a vehicle shows the side of who sits in it (tactics/source.mjs vehicleDisp), never the token's own default; of those aboard
     only whom this user may know of (source.aboardSeen: a concealed driver gives nothing away) */
  const disp = actor?.type === "vehicle" ? dispOf(Tac.vehicleDisp(Tac.aboardSeen(c.parent, c.id, gm).map((id) => c.parent?.combatants?.get(id)?.token?.disposition), !!actor.hasPlayerOwner, D()))
    : dispOf(td ? td.disposition : actor?.prototypeToken?.disposition);
  let observer = owner;
  if (!observer) { try { observer = !!actor?.testUserPermission?.(game.user, "OBSERVER"); } catch { observer = false; } }
  const challenge = actor?.type === "challenge";
  let bars = false, nums = false;
  if (gm) { bars = true; nums = true; }
  else {
    if (ctx.mode === "all") bars = true;
    else if (ctx.mode === "friendly") bars = observer || disp === D().FRIENDLY;
    nums = observer;
    if (challenge && !td?.hidden && ctx.mode !== "none") { bars = true; nums = true; }   // the Challenges HUD shows these to every player
    if (!bars) nums = false;
  }
  const d = actor?.system?.derived ?? {};
  const hp = { v: num(d.health?.value), max: num(d.health?.max) };
  if (actor?.type === "minions") hp.start = num(c.flags?.[MOD]?.groupStart);      // ANSH (A8C-2): how many stood when the group entered the fight (main.mjs groupStarts)
  const rs = { v: num(d.resolve?.value), max: num(d.resolve?.max) };
  const known = (r) => r.v !== null && r.max !== null && r.max > 0;
  const showHp = bars && ctx.res !== "none" && known(hp);
  const showRs = bars && ctx.res === "both" && known(rs);
  const init = num(c.initiative);
  const kind = challenge ? "challenge" : actor?.type === "vehicle" ? "vehicle" : "std";
  const onScene = !!td && td.parent === canvas?.scene;
  let sheet = false;
  if (actor) { sheet = gm || owner || observer; }
  /* ACTION PIPS (YZE only): [{ k: "fast"|"slow"|"one", used }] for the entry that owns the actor's action statuses; null = draw nothing (no YZE,
     no actions mode, defeated, an earlier duplicate of the token whose marks were already cleared). Same visibility as the tile itself. */
  let acts = null;
  try {
    const g = td?.id && !c.isDefeated && !challenge ? groupsFor([td.id], td.actor ?? actor, ctx.combat)?.find((x) => x.id === c.id) : null;
    if (g?.pips?.length && g.pips.every((p) => p.state !== "past")) acts = g.pips.map((p) => ({ k: p.k, lk: p.lk ?? p.k, used: p.state !== "open", unit: p.unit ?? null, id: g.tactics ? p.id : p.k === "fast" ? "fastAction" : p.k === "slow" ? "slowAction" : `action${g.slot}` }));   /* tactical combat (scripts/tactics/): the two slots of a turn (full, quick) with ids "tac:*"; "lost" shows as used */   // id = the status the GM buttons toggle (same ids as turn/main.mjs)
  } catch { acts = null; }
  return {
    acts,
    id: c.id, tokenId: td?.id ?? "", actorId: actor?.id ?? "",
    name: nameOf(c, actor), img: pictureOf(c, td, actor),
    init, initText: init === null ? "–" : fmtInit(init),
    disp, own: !gm && owner, hidden: !!(c.hidden || td?.hidden), defeated: !!c.isDefeated, active: isActive,
    kind, group: actor?.type === "minions", unit: challenge ? unitOf(actor) : "", nums, hp, rs, showHp, showRs,
    canSelect: onScene && (gm || !!td?.isOwner), canPan: onScene && (gm || !td?.hidden || owner), canSheet: sheet,
    selected: onScene && ctx.sel.has(td.id)
  };
}
