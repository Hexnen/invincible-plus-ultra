/* scripts/loader.mjs -- the areas module.js loads after its own code, as one table and one loop (cleanup C6, IPU-18; the loader part of the
   module.js split IPU-25). Pure data + one function: no Foundry globals, so the node checks read the table instead of module.js's wording.

   Every area is loaded with a dynamic import from the already registered module.js (a file added to module.json's esmodules would need a
   server restart), each on its own: if one fails to load or to start, the sheets, the chat cards and every other area are not affected (the
   failure is one console warning). The imports start in the order of the table, all at once, as the 22 separate blocks did.

   An entry: { path (relative to scripts/), call ("start" unless named), phases (true: call(...) gets a copy of the start-up phases Foundry
   already passed when the import finished, so start() runs a passed phase at once and waits for the others: sync-local.mjs atPhase),
   warn (the console's words after "<module id> | ") }. */
import { MOD } from "./util.mjs";

export const AREAS = Object.freeze([
  /* SYSTEM TEXTS (scripts/i18n/system-texts.mjs, lang/pl.json): Polish for the system's texts that have no language key. */
  { path: "./i18n/system-texts.mjs", call: "init", warn: "system texts not loaded (the system's keyless texts stay English)" },
  /* ITEM NAMES (scripts/i18n/item-names.mjs): a Polish client sees the Polish names of powers, talents, gear; the data stays English. */
  { path: "./i18n/item-names.mjs", call: "init", warn: "item names not loaded (items keep their stored names)" },
  /* SPLASH (self-contained feature, code in scripts/splash/, CSS in styles/splash.css, strings in scripts/splash/lang.mjs): the former
     standalone module "Invincible: Comic Splash": comic splash words, rarity ribbon, sixes / stress badges after every Year Zero roll, and
     the rarity badge on roll cards. start() does nothing when the standalone module is active. */
  { path: "./splash/main.mjs", phases: true, warn: "splash feature not loaded (sheets and chat cards are unaffected)" },
  /* CHALLENGES HUD (scripts/challenges/, styles/challenges.css). */
  { path: "./challenges/main.mjs", phases: true, warn: "challenges HUD not loaded (sheets, chat cards and the splash are unaffected)" },
  /* HOT PAN QUIET NOTICES (scripts/hotpan-quiet.mjs): hides Hot Pan & Zoom!'s "control taken / released" toasts. */
  { path: "./hotpan-quiet.mjs", phases: true, warn: "hot-pan quiet notices not loaded (everything else is unaffected)" },
  /* COMBAT BANNERS (scripts/combat/, styles/combat.css): banners that slide in from the top when a combat starts, a round begins and a
     combat ends. */
  { path: "./combat/main.mjs", phases: true, warn: "combat banners not loaded (everything else is unaffected)" },
  /* THE SHARED KIT (scripts/kit.mjs, styles/kit.css; ledger U65): the module's tooltip panel for every surface outside the fight. */
  { path: "./kit.mjs", warn: "shared kit not loaded (tooltips keep Foundry's default look, everything else is unaffected)" },
  /* THE SYSTEM'S ROLL DIALOG in the module's look (scripts/rolldialog.mjs, styles/rolldialog.css; ledger U69): the window keeps the system's
     template and buttons; this names the main way to roll and opens it at the width of a caption card. */
  { path: "./rolldialog.mjs", warn: "roll dialog look not loaded (the dialog keeps four worded buttons, everything else is unaffected)" },
  /* COMIC FONT OPTION (scripts/fontoption.mjs, fonts/user/): client setting "Font: comic lettering" (Komikah / ActionFigure BB from the
     user's own file / condensed sans); injects a <style id="isp-font-style"> redefining the family Comic. */
  { path: "./fontoption.mjs", phases: true, warn: "comic font option not loaded (everything else is unaffected)" },
  /* TOKEN HALO (scripts/tokenhalo/): an irregular ring of comic halftone dots under a token on hover, selection and the active combat turn
     (client settings "Token halo: ..."); it draws in canvas.primary, no stylesheet needed. */
  { path: "./tokenhalo/main.mjs", phases: true, warn: "token halo not loaded (everything else is unaffected)" },
  /* TOKEN REACTIONS (scripts/tokenreact/, LTOK): a token answers a change of its Health or Resolve with comic lettering on the map (the
     shared engine, scripts/letters/; client settings "Token reactions: ..."). */
  { path: "./tokenreact/main.mjs", phases: true, warn: "token reactions not loaded (everything else is unaffected)" },
  /* TOKEN ANIMATIONS (scripts/tokenanim/, TOKANIM): the token's own picture moves with its reaction (knocked back, toppling, getting up),
     on the word's blow, for one drawing at a time (never its document). Options in the map's Tokens dock and the Plus Ultra menu. */
  { path: "./tokenanim/main.mjs", phases: true, warn: "token animations not loaded (everything else is unaffected)" },
  /* GORE (scripts/gore/): pixel-art blood splashing onto the screen when a character loses Health; the table's options (tab "Blood"
     of the Comic effects window), api.gore. */
  { path: "./gore/main.mjs", phases: true, warn: "blood not loaded (everything else is unaffected)" },
  /* SPLATTER HEALTH (scripts/gore/splatter.mjs): theripper93's System Abstraction reads an Invincible actor's Health, so the Splatter
     module (blood on the ground and on the token) fires for this system; does nothing without that module. */
  { path: "./gore/splatter.mjs", phases: true, warn: "Splatter health not loaded (everything else is unaffected)" },
  /* SHEET BLOOD (scripts/sheet-splatter.mjs, styles/sheet-plus.css; the owner, 2026-12-06): with the Splatter module active, a character
     sheet bleeds as its Health drops, in Splatter's own splat art and blood colour, under the text (world option "sheetSplatter"). */
  { path: "./sheet-splatter.mjs", phases: true, warn: "sheet blood not loaded (everything else is unaffected)" },
  /* SHEET SOUNDS (scripts/sheet-sounds.mjs; the owner, 2026-12-07): the Invincible integration of SoundPads' interface sounds (api.ui): tabs,
     items dropped, items and effects deleted, buttons, on every sheet of the system (actors and items), for the user who acts only (world
     option "sheetSounds"); silent without SoundPads. */
  { path: "./sheet-sounds.mjs", phases: true, warn: "sheet sounds not loaded (everything else is unaffected)" },
  /* TABLE SETTINGS (scripts/table/, GMALL): the owner, 2026-11-15, «wszystko mg wybiera dla stołu»: one window for every option of the
     lettering, the roll splash, the token reactions and their animations, chosen by the GM for the table (players read-only), and the
     mirror of the table's lettering preferences into each seat's engine. */
  { path: "./table/main.mjs", phases: true, warn: "table settings not loaded (everything else is unaffected)" },
  /* PARTY CARDS (scripts/party/, styles/party.css): slide-out cards of the player characters on the viewed scene at the bottom left
     (client setting "Party: display" Hidden / Peek / Full). */
  { path: "./party/main.mjs", phases: true, warn: "party cards not loaded (everything else is unaffected)" },
  /* PLAYER TURN UX (scripts/turn/, styles/turn.css): a "your turn" message in the middle of the screen, an action tray above the macro
     bar (mark actions used, End turn) and the end-turn confirmation dialogs. */
  { path: "./turn/main.mjs", phases: true, warn: "player turn UX not loaded (everything else is unaffected)" },
  /* DICE EFFECTS (scripts/diceeffects/, styles/diceeffects.css): a golden halftone burst under a rolled 6 and a cracked scorch under a
     rolled 1 on the Dice So Nice dice, drawn on a layer just under the dice canvas; does nothing without Dice So Nice. */
  { path: "./diceeffects/main.mjs", phases: true, warn: "dice effects not loaded (everything else is unaffected)" },
  /* COMIC SLASH TRANSITION (scripts/slash/): registers "Comic slash" scene transitions (from the top / bottom / right / random) in
     CONFIG.Canvas.sceneTransitions, so they show up in Scene configuration > Transition. */
  { path: "./slash/main.mjs", phases: true, warn: "comic slash transition not loaded (everything else is unaffected)" },
  /* CHARACTER GENERATOR, TABLES BUILDER (scripts/chargen/tables.mjs): builds the book's creation lists (archetypes, occupations, ...) into
     the module compendium "chargen-tables" at runtime from the installed core book; exposed as api.chargen.tables. Does nothing until called. */
  { path: "./chargen/tables.mjs", warn: "chargen tables builder not loaded (everything else is unaffected)" },
  /* CHARACTER GENERATOR, DATA LAYER (scripts/chargen/catalog.mjs + apply.mjs): runtime catalogue of the core book content, the combined
     provider for the random generator and the plan / apply / undo functions that write a finished hero to a sheet; exposed as
     api.chargen.{catalog, provider, apply}. Does nothing until called. */
  { path: "./chargen/apply.mjs", warn: "chargen data layer not loaded (everything else is unaffected)" },
  /* CHARACTER GENERATOR, WIZARD (scripts/chargen/main.mjs + wizard.mjs, styles/chargen.css): the header button of superhero sheets (+ a
     3-dot menu entry), the settings, and api.chargen.open(actor). The wizard window itself is imported on the first click. */
  { path: "./chargen/main.mjs", phases: true, warn: "chargen wizard not loaded (everything else is unaffected)" },
  /* TEAM & BASE CARD, DATA LAYER (scripts/base/): world JournalEntry team cards (flags), runtime catalog of the book's base upgrades / Base
     Events / City Locations, hero text sync, GM relay and the API exposed as api.base. */
  { path: "./base/main.mjs", phases: true, warn: "team & base card not loaded (everything else is unaffected)" },
  /* ACTIVITY LOG (scripts/log/): capture (the active GM client = the scribe), storage in hidden world journals, relay for player notes,
     api.log. */
  { path: "./log/main.mjs", phases: true, warn: "activity log not loaded (everything else is unaffected)" },
  /* END-OF-SESSION PANEL, DATA LAYER (scripts/session/): shared session state in a world setting (GM client = sole writer), relay for the
     players' own checks, karma award / undo, api.session. */
  { path: "./session/main.mjs", phases: true, warn: "end-of-session panel not loaded (everything else is unaffected)" },
  /* TACTICAL COMBAT (scripts/tactics/): the module's own card initiative (replaces Year Zero Engine: Combat), the action ledger, the
     trigger scheduler with the end-of-scene procedure, the action engine (stack, prompts, reaction windows, GM overrides, journal with
     undo), the per-observer view, the executor + relay, the system and zones adapters, api.tactics. With the world setting tacticsEnabled
     (on by default) switched off only the settings and an idle api.tactics exist: no Combat class, no socket listener, no hook. With
     yze-combat still enabled the tracker is not touched. */
  { path: "./tactics/main.mjs", phases: true, warn: "tactical combat not loaded (everything else is unaffected)" },
  /* THE PLUS ULTRA MENU AND THE STATISTICS (scripts/menu.mjs, scripts/stats/, styles/stats.css): the module's own group in the scene
     controls (its tools: the statistics now, the players' and the GM's settings later) and the statistics of players and characters,
     counted from the tactical engine's events and the loose roll cards by the active GM's client into one hidden journal. */
  { path: "./stats/main.mjs", phases: true, warn: "statistics not loaded (everything else is unaffected)" },
  /* CRITICAL INJURY KEYS (scripts/injury-keys.mjs, INJKEYS): with the Invincible system 2.2.0, the active GM's page rewrites the old keys of the
     critical injuries' effects in the world (world option "injuryKeysFix"), and every page fixes an injury created with them. */
  { path: "./injury-keys.mjs", phases: true, warn: "critical injury keys not checked (everything else is unaffected)" },
  /* MCP BRIDGE ACTIONS (scripts/mcp.mjs): tactical combat as actions of the Moinens MCP bridge (hook "moinensMcp.register"); without that
     module nothing calls the hook. */
  { path: "./mcp.mjs", warn: "MCP bridge actions not loaded (everything else is unaffected)" },
].map((a) => Object.freeze({ call: "start", phases: false, ...a })));

/** loadAreas(phases): import every area of AREAS in order and call its start (with a copy of `phases`, taken when the import is done, for
    the areas that want them); a failure is one console warning. `load` is the importer (node checks pass a fake one). */
export function loadAreas(phases, { load = (path) => import(path) } = {}) {
  for (const a of AREAS) {
    load(a.path)
      .then((m) => (a.phases ? m[a.call]({ ...phases }) : m[a.call]()))
      .catch((err) => console.warn(`${MOD} | ${a.warn}`, err));
  }
}
