/* scripts/i18n/table.mjs -- the local resolver of an area's own EN / PL string tables (cleanup IPU-15: one copy instead of eight).
   makeLang(EN, PL) -> { t }. t(key, data): language = game.i18n.lang, PL on top of EN; a missing key shows the key (never throws);
   {name} placeholders are filled from data (an absent one stays as written). The merged table is cached per language and rebuilt when the
   language changes. The areas never depend on game.i18n having their keys (a missing merge once showed raw keys; a key that is both a leaf
   and a parent, like INCH.CR and INCH.CR.Hint, also breaks expandObject). Pure: safe in node checks. */
export function makeLang(EN, PL) {
  let cacheLang = null, cache = EN;
  function t(key, data) {
    const lang = globalThis.game?.i18n?.lang ?? "en";
    if (lang !== cacheLang) { cacheLang = lang; cache = lang === "pl" ? { ...EN, ...PL } : EN; }
    const s = cache[key] ?? key;
    return data ? s.replace(/\{(\w+)\}/g, (m, k) => (data[k] === undefined ? m : String(data[k]))) : s;
  }
  return { t };
}
