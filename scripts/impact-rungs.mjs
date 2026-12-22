/* The callers' own cuts of the impact ladders (the roll splash and the token reactions). PURE, no imports.
   ANIME (engine 1.9.44, the owner 2026-12-21 on the comic frames: ugly, «chodziło mi takie jak z anime»; the whole family approved): every
   result of a roll and every blow is the ENGINE's drawn ladder of its kind, on the screen and on a map layer alike (a word in the scene is
   kept readable by the engine's `keep`): the callers pass kind and strength only. The cuts the callers used to keep for a result that is no
   blow and for the map layer (stars, rings, halftone, turned colours) are gone. What stays here is what the engine has no ladder for:
     - CHALLENGE: a challenge token's moments (never a blow);
     - beatFrames: one event's second beat (movement only).
   Tick = 1/24 s. */
export const TICK = 1000 / 24;
const F = (type, ticks = 1, fig = "r", o = {}) => Object.freeze({ type, ticks, fig, ...o });
/* the drawn full-view drawings; on a second beat they are the engine's `jolt` (the shove and the bent scene, no light) */
const DRAWN = new Set(["crack", "flare", "hold", "nega", "cut", "mind", "wave"]);
const FLASH = new Set(["ink", "slam", "shadow", "window", "glare", "swap", "tear", "shatter", ...DRAWN]);
export const isFlashType = (t) => FLASH.has(t);

/* ---- things that are not characters (IMPCALL2, item 4): a CHALLENGE token (the system's challenge actor: Health = its Challenge rating,
   Resolve = its Time limit [B2837-B2841]). A six on an objective takes one point of the rating: that is the heroes' PROGRESS, never a blow
   to the challenge; the rating at 0 = the challenge dealt with; the time limit running out first = the challenge FAILED. No punch, no
   streaks: the picture goes in waves round the token, which stands still in them; dealt with = the waves in ink on white, failed = in the
   negative, held, and the waves run inward (`inward`, pure IMPACT.lapse). ---- */
export const CHALLENGE = Object.freeze({
  /* progress (a point of the rating or more): 5 ticks (208 ms), no drawing, no flash: it comes often */
  gain: Object.freeze([F("ripple", 4, "o"), F("ripple", 1, "r")]),
  /* overcome (rating 0): 10 ticks (417 ms), one flash */
  won: Object.freeze([F("wind", 1, "r"), F("wave", 2, "o"), F("ripple", 4, "o"), F("ripple", 3, "r")]),
  /* failed (time ran out with rating left): 13 ticks (542 ms), one flash, held */
  lapse: Object.freeze([F("wind", 2, "r"), F("mind", 3, "o", { stop: true }), F("ripple", 4, "o"), F("ripple", 4, "r")])
});

/* a frames list ready for L.impact.play (fresh objects; `fig: null` dropped) */
export const framesOf = (list) => (list ?? []).map((f) => { const o = { ...f }; if (o.fig == null) delete o.fig; return o; });
export const ticksOf = (list) => (list ?? []).reduce((a, f) => a + (Number(f?.ticks) || 1), 0);
export const flashesOf = (list) => (list ?? []).filter((f) => isFlashType(typeof f === "string" ? f : f?.type)).length;

/* ---- one event, one impact (IMPCALL2, item 3: a critical that dealt damage played the roll's one-second cut and, ~80 ms after it, the
   damage reaction's own cut on the same token; the guard then thinned the second to an orange star over the token). The roll's moment and
   the damage it causes are ONE event: a reaction on a token that a roll's impact has just struck (shared data: the roll's targets and the
   table's strength of its impact, the same on every seat) gets no impact of its own when its rung is not above the roll's; when it is
   (an ordinary roll, then the knock-down) it plays as the event's SECOND BEAT: the reaction's own cut without the drawings that change the
   scene's brightness (the scene already flashed for this event; the guard would thin them into a star over the token anyway), each one
   turned into the figures' own drawing at the same ticks. Steps are the engine's (stepOf of the drawn strength). ---- */
export function foldWith(reactStep, rollStep) {
  if (!Number.isFinite(rollStep)) return "own";
  if (!Number.isFinite(reactStep) || reactStep <= rollStep) return "fold";
  return "beat";
}
/* the second beat: frames = the engine's plan of the reaction's own impact (I.plan(spec).frames) -> the same cut, flash drawings turned into
   the figures' drawing (held, the figure enlarged in its negative), every drawing with the figures */
export function beatFrames(frames) {
  return (frames ?? []).map((f) => {
    const o = { type: f.type, ticks: f.ticks, stop: !!f.stop, punch: Number(f.punch) || 0 };
    if (f.kick < 0) o.kick = -1;
    if (f.fig) o.fig = f.fig;
    if (Number(f.z) > 1) o.z = f.z;
    if (f.type === "mind" || f.type === "wave") o.type = "ripple";
    else if (DRAWN.has(f.type) || f.type === "recoil") o.type = "jolt";      // the recoil too: it would start from grey after a drawing that is not there
    else if (FLASH.has(f.type)) { o.type = "fig"; o.fig = f.fig && f.fig !== "o" ? f.fig : "i"; o.z = Math.max(o.z ?? 1, 1.25); }
    if (!o.fig) o.fig = "r";
    return o;
  });
}

/* ---- two tokens hurt unequally at once (IMPCALL2, item 10: the -1 got the same full colour treatment as the -8 beside it): the engine
   gives every `also` figure the drawing's treatment, so only the tokens whose own rung is within ALSO_GAP of the struck one join the cut;
   a lighter one keeps its own word, number and motion and, when it strikes alone after the cut, its own (lower) rung ---- */
export const ALSO_GAP = 1;
export const alsoFits = (ownRung, hostRung) => Number.isFinite(ownRung) && Number.isFinite(hostRung) && ownRung >= hostRung - ALSO_GAP;

/* The length of the TABLE's impact (ms), the same on every seat. CALLER6 (engine 1.9.24, the answer to REQUESTS CALLER5-E1): every plan
   carries `tableMs`, the full plan's length before this seat's safety, so a reduced-motion seat (whose own plan is one still of at most 4
   ticks) waits as long as the table whether the cut is the engine's ladder or a caller's `frames`. "off" is the table's setting (every seat
   0). The estimate below (CALLER5) stays only for an engine before 1.9.24: full and gentle seats read their plan's length, a still seat
   counts a caller's own cut from its frames as the engine counts them (each drawing at most maxFrameTicks, the whole at most maxTicks) and
   knows no better than its still for an engine ladder. */
export function tableImpactMs(plan, frames, I) {
  if (!plan || typeof plan !== "object") return null;
  if (plan.mode === "off") return 0;
  if (Number.isFinite(plan.tableMs)) return Math.max(0, plan.tableMs);
  if (plan.mode === "full" || plan.mode === "local") return Math.max(0, Number(plan.ms) || 0);
  if (Array.isArray(frames) && frames.length) {
    const fMax = Number(I?.limits?.maxFrameTicks) || 4, all = Number(I?.limits?.maxTicks) || 24;
    let t = 0;
    for (const f of frames) t += Math.max(1, Math.min(fMax, Math.round(Number(typeof f === "string" ? 1 : f?.ticks) || 1)));
    return Math.min(all, t) * TICK;
  }
  return Math.max(0, Number(plan.ms) || 0);
}
