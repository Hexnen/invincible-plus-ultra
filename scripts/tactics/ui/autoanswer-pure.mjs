/* Tactical combat: THE QUESTIONS A USER LETS THE GAME ANSWER (TEMPO-3, TEMPO-5; the user, 2026-12-21: «Wdróż wszystko»).
     autoAccept  a roll of this user's that hits every target as the dice lie is accepted by itself; a miss still asks (push or accept)
     autoDraw    a Combat Veteran of this user's never keeps the card of the round before [B2100]: a new one is drawn without the question
   Both are the user's own, off until switched on in the dock, kept in the user's layout (layout-pure). What is due is worked out here;
   ui/main.mjs does it, by the same way a click would go, on the user's acting page only. Pure: no Foundry here. */
import { rollMine } from "./model-pure.mjs";
/** the roll rows (desk-pure rollRow) this client accepts by itself; `done` = the message ids already sent */
export const acceptDue = (rolls, facts, on, done = new Set()) => (on ? (rolls ?? []).filter((r) => r.state === "push" && r.hit && r.messageId && !done.has(r.messageId) && rollMine(r, facts)) : []);
/** the open questions of a Combat Veteran put to this user: at the GM's desk only those of the GM's own characters, never an absent player's */
export const drawDue = (view, facts, on) => (on ? Object.values(view?.prompts ?? {}).filter((p) => p.kind === "veteran" && !p.answered && (p.to === "gm" ? !!facts.staff : !!p.to?.users?.includes(facts.me))).map((p) => p.id) : []);
