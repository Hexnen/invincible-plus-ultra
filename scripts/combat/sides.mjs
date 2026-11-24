/* Which side a combatant stands on, for other modules: game.modules.get("invincible-plus-ultra").api.sides (VERSION 1).
   Moinen's Talking Heads reads it for its VS screen (its plan dev/vs-screen-plan.md §3.4) and checks `version >= 1`; without this module
   (or with an older one) it uses its own fallback ("a player's character or a FRIENDLY token = heroes").
     sides.sideOf(combatant) -> "heroes" | "gm" | null      null = a thing without a side of its own (a challenge, an empty vehicle)
   ONE rule, the engine's `team` (tactics/engine.mjs): a character fights with the heroes when it, or the combatant that summoned it while
   that one is in the same combat (flags.<MOD>.tactics.summonOf), is on the heroes' side by state-pure.allySide (D114 heroSide, plus an
   ordinary NPC or minion group the GM made FRIENDLY, ANSE U17-1). A vehicle takes the side of the first one aboard who has one
   (source.mjs vehicleDisp, U118), else friendly when a player owns it; empty and nobody's = null. A challenge = null.
   Read-only, plain properties; the pure core (sideRule) runs in node (check-sides.mjs). Not a privacy filter: the caller decides who may
   see the combatant (a hidden one still has a side). */
import * as S from "../tactics/state-pure.mjs";
import * as O from "../tactics/ops-pure.mjs";
import { aboard, vehicleDisp } from "../tactics/source.mjs";

const MOD = "invincible-plus-ultra";
export const VERSION = 1;
const DISP = { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 };

/** Pure. self / summoner = { type, owned (a player owns the actor), disposition } (summoner null when none in the combat); crew = the
    dispositions of those aboard a vehicle, driver first; D = CONST.TOKEN_DISPOSITIONS. */
export function sideRule(self, { summoner = null, crew = [], D = DISP } = {}) {
  if (!self || typeof self !== "object") return null;
  if (self.type === "challenge") return null;
  if (self.type === "vehicle") {
    const list = Array.isArray(crew) ? crew.filter((d) => d !== undefined && d !== null) : [];
    if (!list.length && self.owned !== true) return null;
    return vehicleDisp(list, self.owned === true, D) === D.FRIENDLY ? "heroes" : "gm";
  }
  return [self, summoner].some((a) => !!a && S.allySide(a)) ? "heroes" : "gm";
}

const actorOf = (c) => c?.token?.actor ?? c?.actor ?? null;
function factsOf(c) {
  const a = actorOf(c);
  if (!a) return null;
  let owned = false;
  try { owned = game.users.some((u) => !u.isGM && O.ownsFrom(a.ownership, u.id, CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3)); } catch { owned = false; }
  return { type: a.type, owned, disposition: c.token?.disposition ?? a.prototypeToken?.disposition };
}

/** The side of a Combatant document (see the header). Never throws: null when it cannot tell. */
export function sideOf(combatant) {
  try {
    const self = factsOf(combatant);
    if (!self) return null;
    const combat = combatant.parent;
    const sid = combatant.flags?.[MOD]?.tactics?.summonOf;
    const owner = S.isId(sid) ? combat?.combatants?.get?.(sid) ?? null : null;
    const crew = self.type === "vehicle" ? aboard(combat, combatant.id).map((id) => combat?.combatants?.get?.(id)?.token?.disposition) : [];
    return sideRule(self, { summoner: owner ? factsOf(owner) : null, crew, D: globalThis.CONST?.TOKEN_DISPOSITIONS ?? DISP });
  } catch { return null; }
}

export const api = Object.freeze({ version: VERSION, sideOf });
