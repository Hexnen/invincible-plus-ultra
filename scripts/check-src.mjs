/* scripts/check-src.mjs -- test helper (not a suite, not loaded by Foundry): the source text of a code AREA, for the few checks that still
   have to pin the wording of code (DOM wiring, "never on a timer", "goes through X"), so that splitting a big file into several does not
   break them (cleanup IPU-0, before the splits IPU-25..28).

   A check asks for an area by the path of its original file, relative to scripts/:   source("module.js"), source("tactics/engine-pure.mjs").
   It gets the text of every file of that area, joined in the listed order. Today each area is its one file, so the text is exactly the
   file's text. WHEN A FILE IS SPLIT, add the new files to its entry below (the original first) and every check that reads the area keeps
   seeing all of its code. Checks that can call the code itself should import it instead; this helper is for what cannot be called.

   fnSource(area, name) is the text of one top-level function (or `const name = ...` arrow) of the area, found in whichever file holds it:
   from its declaration to the next top-level declaration, so a check that slices one function out does not depend on its neighbours. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = dirname(fileURLToPath(import.meta.url));

/** area (its original file, relative to scripts/) -> the files that hold its code now, original first. */
export const AREAS = {
  "module.js": ["module.js", "loader.mjs", "card-common.mjs", "damage-undo.mjs", "stunts-inline.mjs"],      // IPU-18 (C6): + loader.mjs; IPU-25 (C7): + card-common, damage-undo, stunts-inline
  "tactics/engine-pure.mjs": ["tactics/engine-pure.mjs", "tactics/engine-requests-pure.mjs", "tactics/engine-gm-pure.mjs", "tactics/engine-round-pure.mjs"],      // IPU-26 (C7)
  "splash/stage.mjs": ["splash/stage.mjs", "splash/stage-measure.mjs", "splash/stage-avoid.mjs", "splash/stage-place.mjs"],      // IPU-27 (C7)
  "tactics/ui/model-pure.mjs": ["tactics/ui/model-pure.mjs", "tactics/ui/model-ask-pure.mjs", "tactics/ui/model-dock-pure.mjs", "tactics/ui/model-desk-pure.mjs"],      // IPU-28 (C7)
  "tokenreact/main.mjs": ["tokenreact/main.mjs", "tokenreact/view.mjs"],      // IPU-28 (C7)
  "combat/bar.mjs": ["combat/bar.mjs", "combat/bar-read.mjs", "combat/bar-tile.mjs"],      // IPU-28 (C7)
};

const norm = (p) => String(p).replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^scripts\//, "");
const read = (f) => readFileSync(join(ROOT, f), "utf8");

/** The files of an area (an unknown path is an area of its own file). */
export const filesOf = (area) => AREAS[norm(area)] ?? [norm(area)];

/** The text of an area: all its files, in order, joined by a newline. */
export function source(area) {
  return filesOf(area).map(read).join("\n");
}

/** readFileSync(p, "utf8") for a check's own path or file: URL, except that the original file of an area gives the whole area's text.
    For checks that read one named file; a check that walks a folder file by file keeps reading each file itself. */
export function readSource(p) {
  const abs = (p instanceof URL || /^file:/.test(String(p)) ? fileURLToPath(p) : String(p)).replace(/\\/g, "/");
  const root = ROOT.replace(/\\/g, "/");
  const rel = abs.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? abs.slice(root.length + 1) : null;
  return rel && AREAS[rel] ? source(rel) : readFileSync(p, "utf8");
}

const DECL = /^(?:export\s+)?(?:async\s+)?function\*?\s+([\w$]+)\s*\(|^(?:export\s+)?(?:const|let|class)\s+([\w$]+)\b/gm;

/** The text of one top-level declaration `name` of an area, to the next top-level declaration (or the end of its file); "" when absent. */
export function fnSource(area, name) {
  for (const f of filesOf(area)) {
    const text = read(f);
    const decls = [...text.matchAll(DECL)].map((m) => ({ at: m.index, name: m[1] ?? m[2] }));
    const i = decls.findIndex((d) => d.name === name);
    if (i < 0) continue;
    return text.slice(decls[i].at, decls[i + 1]?.at ?? text.length);
  }
  return "";
}
