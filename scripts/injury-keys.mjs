/* scripts/injury-keys.mjs -- INJKEYS (2026-12-21): the critical injuries' effect keys of the Invincible system 2.2.0, fixed in the world by itself.
   The system 2.2.0 renamed the keys of its critical injuries' Active Effect changes (the pack "invincible.critical-injuries", compared with
   2.1.8 document by document: this is the ONLY difference, 26 documents, every change of every injury effect):
       bonus.system.attributes.<attribute>.value   ->   bonus.<attribute>          (fighting, agility, strength, reason, intuition, presence)
   The system's code reads system.bonuses[<attribute>] (models/actors/base-actor.mjs strips "bonus."): the old shape never reached a roll.
   The system ships NO migration, and its injury table (rolltables) points at the WORLD's imported items ("Item.<id>"), so a world that
   imported the old pack keeps handing out injuries with the old keys, and injuries already on actors keep them too.
   What this does, on the active GM's acting page (sync-local role "activeGM": one page of one GM, never twice), at ready and each time a
   page becomes that writer, while the world option "injuryKeysFix" is on (default) and the system is invincible >= 2.2.0:
     - world Items (an injury effect on any item), every world Actor's embedded Items and own effects, the overridden Items and effects of
       unlinked tokens (their ActorDelta), and the Item / Actor documents of the WORLD's unlocked compendium packs (a locked pack is
       skipped and named in the console);
     - only an "injury effect": its item is a criticalInjury, or its origin is one, or it carries the system's injury icon; any other
       effect (another module's) is never touched, even with the old key shape;
     - only the old key shape is rewritten (the rest of each change and of the effect stays as it is), one batched update per parent
       document; a second run finds nothing (idempotent); nothing is ever rewritten back, and nothing runs under 2.2.0.
   Also on every page: a criticalInjury item or an injury effect CREATED with the old keys (an old pack, an import) gets the new keys before
   it is stored (preCreateItem / preCreateActiveEffect on the creating page, updateSource: no extra write).
   The GM who migrated is told once per run (a notification, his page only) and the console gets one line with the counts; nothing to do:
   silent. Pure part on top (node: sweep-checks/injury-keys.mjs), Foundry part below. No moinens-mcp, no local paths: the same on any server. */
import { setting, role, page, atPhase } from "./sync-local.mjs";
import { MOD } from "./util.mjs";

export const KEY = "injuryKeysFix";
export const SYSTEM_ID = "invincible";
export const FROM_VERSION = "2.2.0";
export const INJURY_TYPE = "criticalInjury";
export const INJURY_ICON = "systems/invincible/assets/icons/criticalInjury.svg";
export const OLD_KEY = /^bonus\.system\.attributes\.([A-Za-z0-9_]+)\.value$/;

const STR = {
  en: {
    name: "Critical injuries: keys of Invincible 2.2.0",
    hint: "Invincible 2.2.0 renamed the keys of the critical injuries' effects and does not update a world by itself. With this on, the GM's page rewrites the old keys of injury effects (world items, characters, unlinked tokens, unlocked world compendiums) to the new ones when the world loads, so an injury's penalty applies to rolls. Effects of other modules are never touched.",
    done: "Plus Ultra: critical injury effects updated to Invincible 2.2.0 (count: {n})."
  },
  pl: {
    name: "Rany krytyczne: klucze Invincible 2.2.0",
    hint: "Invincible 2.2.0 zmienił klucze efektów ran krytycznych i sam nie aktualizuje świata. Gdy to jest włączone, strona MG przy wczytaniu świata przepisuje stare klucze efektów ran (przedmioty świata, postacie, niepowiązane żetony, odblokowane kompendia świata) na nowe, więc kara rany działa w rzutach. Efektów innych modułów nigdy nie zmienia.",
    done: "Plus Ultra: zaktualizowano efekty ran krytycznych do Invincible 2.2.0 (liczba: {n})."
  }
};
const tr = (k) => STR[globalThis.game?.i18n?.lang === "pl" ? "pl" : "en"][k];

/* ---------------------------------------------------------------- pure (sweep-checks/injury-keys.mjs) */

/** the 2.2.0 key of an old-shape key ("bonus.system.attributes.fighting.value" -> "bonus.fighting"); null for any other key */
export function newKey(key) {
  const m = OLD_KEY.exec(String(key ?? ""));
  return m ? `bonus.${m[1]}` : null;
}

/** a >= b for dotted versions ("2.2.0", "2.10.1", "2.2"); a missing or non-numeric part counts as 0 */
export function versionAtLeast(a, b) {
  const p = (v) => String(v ?? "").split(".").map((x) => parseInt(x, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0; }
  return true;
}

/** does the system need the new keys? (invincible >= 2.2.0) */
export const systemWants = (system) => system?.id === SYSTEM_ID && versionAtLeast(system?.version, FROM_VERSION);

/** where an effect's SOURCE keeps its changes: "system.changes" (Foundry v14 base effects) or "changes" (v13); null when none */
export function changesPath(src) {
  if (Array.isArray(src?.system?.changes)) return "system.changes";
  if (Array.isArray(src?.changes)) return "changes";
  return null;
}

/** the changes array with every old-shape key rewritten (everything else of each change kept), and how many; null when none is old */
export function fixChanges(changes) {
  if (!Array.isArray(changes)) return null;
  let n = 0;
  const out = changes.map((c) => { const k = newKey(c?.key); if (!k) return c; n++; return { ...c, key: k }; });
  return n ? { changes: out, n } : null;
}

/** is this an injury effect? its item is a criticalInjury, its origin is one, or it carries the system's injury icon */
export const isInjuryEffect = (src, { parentType = null, originType = null } = {}) =>
  parentType === INJURY_TYPE || originType === INJURY_TYPE || src?.img === INJURY_ICON;

/**
 * The update of one effect SOURCE `src`: { update: { _id, [path]: changes }, n } or null (no old key, or not an injury effect: then
 * `foreign` tells an old key was left alone). ctx = { parentType, originType } (isInjuryEffect).
 */
export function planEffect(src, ctx = {}) {
  const path = changesPath(src);
  if (!path) return null;
  const fixed = fixChanges(path === "changes" ? src.changes : src.system.changes);
  if (!fixed) return null;
  if (!isInjuryEffect(src, ctx)) return { foreign: fixed.n };
  return { update: { _id: src._id, [path]: fixed.changes }, n: fixed.n };
}

/** an Item SOURCE created with old keys (preCreateItem): its effects array fixed, or null (not an injury, nothing old) */
export function fixItemSource(src) {
  if (src?.type !== INJURY_TYPE || !Array.isArray(src.effects)) return null;
  let n = 0;
  const effects = src.effects.map((e) => {
    const p = planEffect(e, { parentType: INJURY_TYPE });
    if (!p?.update) return e;
    n += p.n;
    const { _id, ...rest } = p.update, out = foundryClone(e);
    for (const [path, v] of Object.entries(rest)) { if (path === "changes") out.changes = v; else (out.system ??= {}).changes = v; }
    return out;
  });
  return n ? { effects, n } : null;
}
const foundryClone = (o) => (typeof structuredClone === "function" ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

/* ---------------------------------------------------------------- the world (Foundry documents; the node check passes a fake world) */

const list = (c) => { try { return !c ? [] : Array.isArray(c) ? c : c.contents ? [...c.contents] : [...c]; } catch { return []; } };
const srcOf = (d) => d?._source ?? d ?? {};
const originTypeOf = (effect, resolve) => {
  const o = srcOf(effect).origin;
  if (!o || typeof resolve !== "function") return null;
  try { return resolve(o)?.type ?? null; } catch { return null; }
};

/**
 * Plan the updates of every effect parent below `doc` (an Item, or an Actor with its items and own effects). `only`: for an actor, the
 * item / effect ids it owns itself (an unlinked token's delta: the rest comes from the base actor). Pushes { parent, updates, n } jobs.
 */
function planDoc(doc, kind, jobs, tally, resolve, only = null) {
  const add = (parent, effects, ctxOf) => {
    const updates = [];
    let n = 0;
    for (const e of list(effects)) {
      const s = srcOf(e);
      if (only?.effects && parent === doc && !only.effects.has(s._id)) continue;
      const p = planEffect(s, ctxOf(e));
      if (p?.foreign) tally.foreign += p.foreign;
      if (p?.update) { updates.push(p.update); n += p.n; }      // n: the changed keys; updates.length: the effects
    }
    if (updates.length) jobs.push({ parent, updates, n });
  };
  if (kind === "Item") { add(doc, doc.effects, () => ({ parentType: doc.type })); return; }
  add(doc, doc.effects, (e) => ({ originType: originTypeOf(e, resolve) }));
  for (const it of list(doc.items)) {
    if (only?.items && !only.items.has(srcOf(it)._id ?? it.id)) continue;
    add(it, it.effects, () => ({ parentType: it.type }));
  }
}

/**
 * Plan the migration of a world. w = { items, actors, scenes, packs, resolve(uuid) }. Returns { jobs, tally } with
 * tally = { effects, keys, docs, foreign, locked: [pack ids with old keys left alone] }. Packs: only the WORLD's Item / Actor packs.
 */
export async function planWorld(w) {
  const jobs = [], tally = { effects: 0, keys: 0, docs: 0, foreign: 0, locked: [] };
  for (const it of list(w.items)) planDoc(it, "Item", jobs, tally, w.resolve);
  for (const a of list(w.actors)) planDoc(a, "Actor", jobs, tally, w.resolve);
  for (const sc of list(w.scenes)) {
    for (const t of list(sc.tokens)) {
      if (t.actorLink || !t.actor) continue;
      const d = srcOf(t.delta);
      const items = new Set(list(d.items).map((i) => i?._id).filter(Boolean)), effects = new Set(list(d.effects).map((e) => e?._id).filter(Boolean));
      if (!items.size && !effects.size) continue;
      planDoc(t.actor, "Actor", jobs, tally, w.resolve, { items, effects });
    }
  }
  for (const p of list(w.packs)) {
    const meta = p.metadata ?? {};
    if (meta.packageType !== "world" || !["Item", "Actor"].includes(p.documentName)) continue;
    let docs = [];
    try { docs = await p.getDocuments(); } catch (err) { console.warn(`${MOD} | injury keys: pack ${p.collection} unreadable`, err); continue; }
    const mine = [];
    for (const d of docs) planDoc(d, p.documentName, mine, tally, w.resolve);
    if (!mine.length) continue;
    if (p.locked) { tally.locked.push(p.collection ?? meta.id ?? "?"); continue; }
    jobs.push(...mine);
  }
  for (const j of jobs) { tally.effects += j.updates.length; tally.keys += j.n; tally.docs++; }
  return { jobs, tally };
}

/** write the planned jobs (one updateEmbeddedDocuments per parent); returns how many effects were written */
export async function applyJobs(jobs) {
  let written = 0;
  for (const j of jobs) {
    try { await j.parent.updateEmbeddedDocuments("ActiveEffect", j.updates, { [MOD]: { injuryKeys: true } }); written += j.updates.length; }
    catch (err) { console.warn(`${MOD} | injury keys: ${j.parent?.uuid ?? j.parent?.name ?? "?"} not updated`, err); }
  }
  return written;
}

/**
 * One run on this page: the gates, then plan + write + tell. env = { game, ui, enabled(), isWriter(), confirm() } (Foundry's by default).
 * Returns { ran, written, tally } (ran false with `why` when a gate said no).
 */
export async function migrate(env = foundryEnv()) {
  const g = env.game;
  if (!systemWants(g?.system)) return { ran: false, why: "system" };
  if (!env.enabled()) return { ran: false, why: "off" };
  if (!env.isWriter()) return { ran: false, why: "writer" };
  const { jobs, tally } = await planWorld({ items: g.items, actors: g.actors, scenes: g.scenes, packs: g.packs, resolve: env.resolve });
  if (tally.locked.length) console.info(`${MOD} | injury keys: locked world compendiums with old critical injury keys left as they are: ${tally.locked.join(", ")}`);
  if (!jobs.length) return { ran: true, written: 0, tally };
  if (!(await env.confirm())) return { ran: false, why: "writer" };      // the fence: still the one acting page of the active GM
  const written = await applyJobs(jobs);
  console.info(`${MOD} | injury keys: ${written} critical injury effects (${tally.keys} keys) rewritten to the Invincible ${FROM_VERSION} keys in ${tally.docs} documents${tally.foreign ? ` (${tally.foreign} old-shape keys of other effects left alone)` : ""}`);
  if (written) { try { env.ui?.notifications?.info(tr("done").replace("{n}", String(written))); } catch { /* no surface */ } }
  return { ran: true, written, tally };
}

function foundryEnv() {
  return {
    game: globalThis.game, ui: globalThis.ui,
    enabled: () => setting(KEY, true) !== false,
    isWriter: () => role.isWriter(),
    confirm: async () => { try { return (await page.confirm()) && role.isWriter(); } catch { return false; } },
    resolve: (uuid) => globalThis.fromUuidSync?.(uuid, { strict: false }) ?? null
  };
}

/* ---------------------------------------------------------------- creation guard (every page: only the creating page sees pre* hooks) */

const live = () => systemWants(globalThis.game?.system) && setting(KEY, true) !== false;

function onPreCreateItem(item) {
  try {
    if (!live()) return;
    const fixed = fixItemSource(item._source);
    if (fixed) item.updateSource({ effects: fixed.effects });
  } catch (err) { console.warn(`${MOD} | injury keys: new item not checked`, err); }
}
function onPreCreateEffect(effect) {
  try {
    if (!live()) return;
    const parent = effect.parent;
    const ctx = parent?.documentName === "Item" ? { parentType: parent.type } : { originType: originTypeOf(effect, foundryEnv().resolve) };
    const p = planEffect(effect._source, ctx);
    if (!p?.update) return;
    const { _id, ...rest } = p.update;
    effect.updateSource(rest);
  } catch (err) { console.warn(`${MOD} | injury keys: new effect not checked`, err); }
}

/* ---------------------------------------------------------------- start (loader.mjs) */

let started = false, duty = null;
const runNow = () => duty?.trigger();
function registerSettings() {
  try {
    if (game.settings.settings.has(`${MOD}.${KEY}`)) return;
    game.settings.register(MOD, KEY, { name: tr("name"), hint: tr("hint"), scope: "world", config: false, type: Boolean, default: true, onChange: (v) => { if (v) runNow(); } });
  } catch (err) { console.warn(`${MOD} | injury keys setting`, err); }
}
function install() {
  Hooks.on("preCreateItem", onPreCreateItem);
  Hooks.on("preCreateActiveEffect", onPreCreateEffect);
  /* the active GM's acting page: catchUp at start-up and whenever a page becomes the writer (a GM joins, the active GM changes) */
  try { duty = role.duty("activeGM", { run: () => migrate(), catchUp: () => migrate() }); }
  catch (err) { console.warn(`${MOD} | injury keys not started`, err); }
}

export function start(phases = {}) {
  if (started) return;
  started = true;
  const run = atPhase(phases);
  run("init", registerSettings);
  run("ready", install);
}
