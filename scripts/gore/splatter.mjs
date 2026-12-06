/* SPLATTER x INVINCIBLE: Health for theripper93's System Abstraction (module "ripper-system-abstraction", RSA), so theripper93's
   "Splatter" (ground blood and blood on the token, required: RSA) fires for this system. Started from scripts/loader.mjs like the other
   areas; nothing here runs without RSA, and nothing of either module's files is changed.

   Why: Splatter reads health only through RSA (splatter 7.1.2 SystemAdapter.js: rsa.health.getPercent(actor, { temporary: false })),
   and RSA 1.1.1 has no adapter for "invincible": with no GM mapping in its "System configuration" every percent is null, so Splatter
   never bleeds. This gives RSA's health reads the system's own Health (system code, models/actors/base-actor.mjs and actor-vehicle /
   actor-challenge: system.derived.health {value, max}; max is derived (F + A + S) / 2 rounded up plus bonuses, minions 10 = how many
   are left; rolls.mjs lowers value by the damage, never below 0; 0 = broken).

   Which actors bleed: superhero, npc, minions (people). A VEHICLE leaks OIL (owner decision 2026-12-06): its hull Health is answered
   too, and Splatter paints it in OIL through its own creature-type colour sheet (below). NOT a challenge (its "health" is the challenge
   rating CR counting down, its "resolve" the time limit TL: a fire or a collapsing bridge does not bleed). Resolve (stress) never
   bleeds: it is the mind's track (Moinen's Screen Effects darkens the screen for it).

   OIL: Splatter colours a token by (1) the token's flag splatter.bloodColor, else (2) its "Blood sheet" (world setting BloodSheetData,
   creature type -> colour, used while its "useBloodsheet" is on, the default), else (3) its blood colour. With no RSA type mapping the
   creature type is the actor's type, so the active GM adds the row "vehicle" = OIL to that sheet when it has none: it shows in
   Splatter's own Blood sheet window, where the GM may change it (a row already there, any colour, is never touched). With the sheet
   switched off in Splatter's settings vehicles bleed Splatter's plain colour.

   Precedence: RSA's own adapter for the system (a future RSA) or the GM's mapping of health.current in RSA's System configuration
   wins; this only answers when neither exists. The reads are wrapped on RSA's public API object (game.modules.get(RSA).API.health),
   so every module asking RSA for an Invincible actor's health gets the same answer; the writes (damage / heal / set) are left alone.

   splatterActive(): whether Splatter is on in the world (the oil row of its Blood sheet is added only then). Our screen blood
   (gore/main.mjs) is NOT switched off by it (owner's correction, 2026-12-06: Splatter draws on the map, that blood on the screen). */
import { atPhase } from "../sync-local.mjs";
import { MOD } from "../util.mjs";

export const RSA_ID = "ripper-system-abstraction";
export const SPLATTER_ID = "splatter";
const WRAPPED = Symbol.for(`${MOD}.rsaHealth`);
/** Actor types whose Health is not a body's (challenge: CR; vehicle: hull). */
export const NO_BLOOD = Object.freeze(["challenge", "vehicle"]);
/** Actor types that leak oil on the map instead of blood. */
export const OIL_TYPES = Object.freeze(["vehicle"]);
/** Splatter colour string (#rrggbbaa): near-black motor oil with a faint cold blue-violet sheen. */
export const OIL = "#1c1b26e6";

/** Is a module (by id) on in this world? Never throws (no game: false) */
export function moduleOn(id) {
  try { return !!globalThis.game?.modules?.get(id)?.active; } catch { return false; }
}
/** Is theripper93's Splatter on in this world? (then it owns the blood) */
export const splatterActive = () => moduleOn(SPLATTER_ID);

function track(actor) {
  const h = actor?.system?.derived?.health, max = Number(h?.max), value = Number(h?.value);
  if (!(max > 0) || !Number.isFinite(value)) return null;
  return { current: value, maximum: max };
}
const share = (h) => (h ? Math.min(1, Math.max(0, h.current / h.maximum)) : null);

/** The Health of an Invincible actor ({current, maximum}), or null when it has none that bleeds (pure: node checks). */
export function bodyHealth(actor) {
  if (!actor || NO_BLOOD.includes(actor.type)) return null;
  return track(actor);
}

/** Health as a share of its maximum, 0..1, or null (RSA health.getPercent's contract). Bodies only (the sheet's blood). */
export function healthShare(actor) { return share(bodyHealth(actor)); }

/** What Splatter reads: a body's Health, or a vehicle's hull (it leaks oil); null for a challenge. */
export function splatHealth(actor) {
  return actor && OIL_TYPES.includes(actor.type) ? track(actor) : bodyHealth(actor);
}

/** splatHealth as a share of its maximum, 0..1, or null: what Splatter bleeds by (a body's blood or a vehicle's oil; the sheet's stains). */
export function splatShare(actor) { return share(splatHealth(actor)); }

/** Splatter's Blood sheet with the oil rows it lacks, or null when nothing is missing (pure: node checks). */
export function withOil(sheet) {
  const s = sheet && typeof sheet === "object" ? sheet : {};
  const missing = OIL_TYPES.filter((t) => !s[t]);
  return missing.length ? { ...s, ...Object.fromEntries(missing.map((t) => [t, OIL])) } : null;
}

/** Does RSA already know this system's health (its adapter, or the GM's mapping)? Then it answers itself. */
function rsaKnows(api) {
  try {
    if (api.config?.describeField?.("health.current")?.kind && api.config.describeField("health.current").kind !== "none") return true;
    return !!api.config?.get?.()?.paths?.health?.current;
  } catch { return false; }
}

/** Wrap RSA's health reads (once per page). `api` = RSA's API object; returns true when installed. Exported for the node checks. */
export function install(api, systemId = globalThis.game?.system?.id) {
  const H = api?.health;
  if (systemId !== "invincible" || !H || H[WRAPPED]) return false;
  const answers = {
    getPercent: (a) => splatShare(a),
    getCurrent: (a) => splatHealth(a)?.current ?? null,
    getTotal: (a) => splatHealth(a)?.current ?? null,
    getMaximum: (a) => splatHealth(a)?.maximum ?? null
  };
  for (const [name, fn] of Object.entries(answers)) {
    const orig = H[name];
    if (typeof orig !== "function") continue;
    H[name] = function (actor, ...rest) {
      if (actor?.documentName === "Actor" && !rsaKnows(api)) {
        try { return fn(actor); } catch (err) { console.warn(`${MOD} | splatter health`, err); }
      }
      return orig.call(this, actor, ...rest);
    };
  }
  H[WRAPPED] = true;
  return true;
}

/** The active GM adds the oil rows to Splatter's Blood sheet (world setting) when they are missing. */
async function seedOil() {
  if (!splatterActive() || game.system?.id !== "invincible" || !game.users?.activeGM?.isSelf) return;
  if (!game.settings.settings.has(`${SPLATTER_ID}.BloodSheetData`)) return;
  const next = withOil(game.settings.get(SPLATTER_ID, "BloodSheetData"));
  if (next) await game.settings.set(SPLATTER_ID, "BloodSheetData", next);
}

let started = false;
export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);
  // (RSA puts its API on its module at its "init"; Splatter first reads health at "ready")
  run("setup", () => {
    try {
      const m = game.modules.get(RSA_ID);
      if (m?.active) install(m.API);
    } catch (err) { console.warn(`${MOD} | splatter health not installed`, err); }
  });
  run("ready", () => { seedOil().catch((err) => console.warn(`${MOD} | splatter oil not set`, err)); });
}
