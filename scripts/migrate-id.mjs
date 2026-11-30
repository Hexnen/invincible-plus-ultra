/* One-time copy of this module's settings from its OLD id ("invincible-sheet-plus", the module was called Invincible - Sheet Plus) to the
   current id. Old values are only READ (never deleted or changed). Storage formats are the same as in splash/migrate.mjs:
   - client scope: window.localStorage "<namespace>.<key>", value = JSON.stringify(value)
   - world scope : Setting documents in game.settings.storage.get('world'), key "<namespace>.<key>", value already parsed
   A value is copied only when the new key still holds its default and the old value differs from it. Hidden flags make it run once per client
   (migratedFromSheetPlus) and once per world (migratedFromSheetPlusWorld, GM only); a flag stays unset while some key is not registered yet.
   Message flags are NOT migrated here: module.js reads flags['invincible-plus-ultra'] first and falls back to the old namespace.
   Order: this runs BEFORE the splash's copy of the standalone "invincible-splash" values (splash/main.mjs awaits it), whose copy skips
   every key that already holds a non-default value; so the (newer) Sheet Plus values win over the standalone ones. */
import { settings } from "./sync-local.mjs";
import { coerce } from './splash/migrate.mjs';
import { MOD } from "./util.mjs";

const OLD = 'invincible-sheet-plus';
const LOG = `${MOD} |`;
export const CLIENT_KEYS = ['experimental', 'inlineStunts',
  'splashEnabled', 'splashOthers', 'splashPlacement', 'splashScale', 'splashHold', 'splashEffects', 'splashMotion', 'splashFullscreen', 'splashFullFrom', 'splashDebug', 'splashChat',
  'challengesEnabled', 'challengesScale', 'challengesCamera', 'challengesCollapsed'];   // GMALL: 'splashMigrated' is a raw browser marker now, not a setting
export const WORLD_KEYS = ['splashDry', 'splashK0', 'splashState', 'splashMigratedWorld'];

const readClient = (key) => {
  const raw = window.localStorage?.getItem(`${OLD}.${key}`);
  if (raw === null || raw === undefined) return undefined;
  try { return JSON.parse(raw); } catch (e) { return raw; }
};
const readWorld = (key) => game.settings.storage?.get('world')?.getSetting?.(`${OLD}.${key}`, null)?.value;

let running = null;
/* Idempotent and shared: module.js (ready) and splash/main.mjs (before its own migration) both call it. Never throws. */
export function migrateFromSheetPlus() {
  return running ??= run().catch((e) => console.warn(`${LOG} settings migration from "${OLD}" failed`, e));
}

async function run() {
  const copied = [];
  const pending = [];
  let complete = true;
  /* hunt-r5: the splash keys are never registered while the standalone "invincible-splash" module is active (splash/main.mjs start): they are
     skipped then, not "not yet", so the browser's flag is still written and the copy does not run again on every reload */
  const standalone = (() => { try { return !!game.modules?.get('invincible-splash')?.active; } catch (e) { return false; } })();
  /* hunt-r5: browser values of keys that are the TABLE's (world scope) now are copied only by the GM who migrates the world (the first one, while
     migratedFromSheetPlusWorld is unset), as in splash/migrate.mjs: a later co-GM's (or another browser's) stale personal values must not
     overwrite the table's options (a value reset to default looks "never set") */
  let worldOpen = false;
  try { worldOpen = !!game.user?.isGM && game.settings.settings.has(`${MOD}.migratedFromSheetPlusWorld`) && !game.settings.get(MOD, 'migratedFromSheetPlusWorld'); } catch (e) { worldOpen = false; }
  const copy = (key, read, client = false) => {
    try {
      const cfg = game.settings.settings.get(`${MOD}.${key}`);
      if (!cfg) { if (!(standalone && key.startsWith('splash'))) complete = false; return; }
      if (cfg.scope === 'world' && !game.user?.isGM) return;   // GMALL: the splash's options are the table's now; a player's old value is not copied
      if (client && cfg.scope === 'world' && !worldOpen) return;
      const old = coerce(cfg, read(key));
      if (old === undefined || old === cfg.default) return;
      if (game.settings.get(MOD, key) !== cfg.default) return;
      pending.push(game.settings.set(MOD, key, old).then(() => copied.push(key)).catch((e) => console.warn(`${LOG} migrate ${key} failed`, e)));
    } catch (e) { console.warn(`${LOG} migrate ${key} failed`, e); }
  };
  const done = (flag) => settings.get(`${MOD}.${flag}`, true);      // cleanup C6 (IPU-10): the module's one settings read (sync-local.mjs)

  try {
    if (game.settings.settings.has(`${MOD}.migratedFromSheetPlus`) && !done('migratedFromSheetPlus')) {
      complete = true;
      for (const k of CLIENT_KEYS) copy(k, readClient, true);
      await Promise.all(pending.splice(0));
      if (complete) await game.settings.set(MOD, 'migratedFromSheetPlus', true);
    }
  } catch (e) { console.warn(`${LOG} client settings migration failed`, e); }

  try {
    if (game.user?.isGM && game.settings.settings.has(`${MOD}.migratedFromSheetPlusWorld`) && !done('migratedFromSheetPlusWorld')) {
      complete = true;
      for (const k of WORLD_KEYS) copy(k, readWorld);
      await Promise.all(pending.splice(0));
      if (complete) await game.settings.set(MOD, 'migratedFromSheetPlusWorld', true);
    }
  } catch (e) { console.warn(`${LOG} world settings migration failed`, e); }

  if (copied.length) console.info(`${LOG} migrated settings from "${OLD}": ${copied.join(', ')}`);
}
