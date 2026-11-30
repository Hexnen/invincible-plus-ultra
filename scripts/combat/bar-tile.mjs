/* scripts/combat/bar-tile.mjs -- one tile: its rows, its build, the action and GM marks, a row's paint and the tile's shake.
   Moved unchanged out of bar.mjs by cleanup C7 (IPU-28); bar.mjs imports it and re-exports every name it exported before, so
   every import path stays as it was. Only declarations that hold none of the bar's state (its many `let`s stay in bar.mjs, which alone assigns them). */
import { costClasses } from "../kit.mjs";
import { t } from "./lang.mjs";
import { PIP_MARK, pipName, reduced, mk, anim, num, setText } from "./bar.mjs";

/* ---------- one tile ---------- */
function makeRow(kind) {
  const el = mk("div", `icbar-row icbar-${kind}`);
  const ico = mk("i", "icbar-ico");
  ico.setAttribute("aria-hidden", "true");
  const bar = mk("div", "icbar-bar");
  const fill = mk("i", "icbar-fill");
  const glint = mk("i", "icbar-glint");
  bar.append(fill, glint);
  const val = mk("span", "icbar-val");
  val.setAttribute("aria-hidden", "true");
  const n = mk("b", "icbar-num");
  const max = mk("i", "icbar-max");
  const unit = mk("small", "icbar-unit");
  val.append(n, max, unit);
  el.append(ico, bar, val);
  el.hidden = true;
  return { el, bar, fill, glint, n, max, unit, shown: false };
}
export function makeTile(it) {
  const li = mk("li", "icbar-item");
  li.dataset.id = it.id;
  const tile = mk("div", "icbar-tile");
  tile.setAttribute("role", "button");
  tile.tabIndex = 0;
  const art = mk("div", "icbar-art");
  const ph = mk("i", "icbar-ph");
  ph.setAttribute("aria-hidden", "true");
  const img = mk("img", "icbar-img");
  img.alt = "";
  img.decoding = "async";
  img.draggable = false;
  img.addEventListener("error", () => { img.dataset.bad = img.getAttribute("src") ?? ""; img.remove(); });   // a broken picture falls back to the glyph behind it
  const stateI = mk("i", "icbar-state");
  stateI.setAttribute("aria-hidden", "true");
  art.append(ph, img, stateI);
  const init = mk("b", "icbar-init");
  init.setAttribute("aria-hidden", "true");
  const disp = mk("i", "icbar-disp");
  disp.setAttribute("aria-hidden", "true");
  const hid = mk("i", "icbar-hid");
  hid.setAttribute("aria-hidden", "true");
  const name = mk("div", "icbar-name");
  name.setAttribute("aria-hidden", "true");
  const nameT = mk("span");
  name.append(nameT);
  const bars = mk("div", "icbar-bars");
  bars.setAttribute("aria-hidden", "true");
  const hp = makeRow("hp"), rs = makeRow("rs");
  bars.append(hp.el, rs.el);
  const acts = mk("div", "icbar-acts");   // action pips (YZE); empty and hidden when there is nothing to say
  acts.setAttribute("aria-hidden", "true");
  acts.hidden = true;
  const dup = mk("b", "icbar-dup");   // "2/3": this tile is one of several entries of the same token (Year Zero speed); hidden when there is one
  dup.setAttribute("aria-hidden", "true");
  dup.hidden = true;
  tile.append(art, init, dup, disp, hid, name, bars, acts);
  li.append(tile);
  /* GM only: the buttons that mark / unmark this tile's actions, hanging under the tile (a SIBLING of it, so the tile's name tooltip, its click and its
     clip-path animation do not reach them). Shown by CSS for the active tile only. */
  let gm = null;
  if (game.user.isGM) {
    gm = mk("div", "icbar-gma");
    gm.setAttribute("role", "group");
    gm.setAttribute("aria-label", t("ICB.Bar.Gm.Group"));
    gm.hidden = true;
    li.append(gm);
  }
  return { li, tile, refs: { art, ph, img, init, dup, name, nameT, bars, hp, rs, acts, gm }, prev: null, item: null, leaving: false, shake: 0, actsKey: "", gmKey: "", openedAt: 0 };
}

/* the pips are rebuilt only when their kinds change; a status change flips data-st in place (CSS morphs it, nothing is re-created) */
export function paintActs(card, it) {
  const box = card.refs.acts, a = it.acts;
  if (!a) {
    if (!box.hidden || card.actsKey) { box.hidden = true; box.replaceChildren(); card.actsKey = ""; }
    return;
  }
  const key = a.map((p) => p.lk).join("|");
  if (key !== card.actsKey) {
    box.replaceChildren(...a.map((p) => {
      const el = mk("span", "icbar-act");
      el.dataset.k = p.k;
      el.append(mk("i", `icbar-pip ${costClasses(PIP_MARK[p.lk] ?? "full")[0]}`));      // U93: the mark alone; its name and state are the tooltip (the tile's label reads them out)
      return el;
    }));
    card.actsKey = key;
  }
  box.hidden = false;
  a.forEach((p, i) => {
    const el = box.children[i];
    if (!el) return;
    el.dataset.st = p.used ? "used" : "open";
    el.firstElementChild.classList.toggle("ipu-off", !!p.used);      // a spent action: the same shape, hollow
    el.dataset.tooltip = pipName(p);
  });
}

/* GM buttons: rebuilt only when the kinds / ids change, otherwise patched in place (hover and focus survive a status change) */
export function paintGm(card, it) {
  const box = card.refs.gm;
  if (!box) return;
  const a = game.user.isGM ? it.acts : null;
  if (!a) {
    if (!box.hidden || card.gmKey) { box.hidden = true; box.replaceChildren(); card.gmKey = ""; }
    return;
  }
  const key = a.map((p) => p.id).join("|");
  if (key !== card.gmKey) {
    box.replaceChildren(...a.map((p) => {
      const b = mk("button", "icbar-gb");
      b.type = "button";
      b.dataset.id = p.id;
      b.dataset.k = p.k;
      const ico = mk("i", `icbar-gb-i ${costClasses(PIP_MARK[p.lk] ?? "full")[0]}`);      // U93: the button is the action's mark; its name and state are the tooltip and the label
      ico.setAttribute("aria-hidden", "true");
      b.append(ico);
      return b;
    }));
    card.gmKey = key;
  }
  box.hidden = false;
  a.forEach((p, i) => {
    const b = box.children[i];
    if (!b) return;
    b.dataset.st = p.used ? "used" : "open";
    b.setAttribute("aria-pressed", p.used ? "true" : "false");
    b.firstElementChild.classList.toggle("ipu-off", !!p.used);
    b.setAttribute("aria-label", pipName(p));
    b.dataset.tooltip = pipName(p);
  });
}

export function paintRow(card, key, spec, first) {
  const row = card.refs[key], prev = card.prev?.rows?.[key] ?? null;
  row.el.hidden = !spec.show;
  if (!spec.show) {   // nothing of a row that may not be shown stays in the DOM (not even a stale count)
    if (row.shown || first) {
      row.fill.style.removeProperty("--v");
      row.n.style.removeProperty("--icbar-n");
      row.bar.style.removeProperty("--tick");
      setText(row.max, "");
      setText(row.unit, "");
    }
    row.shown = false;
    return null;
  }
  const fresh = first || !row.shown;
  row.shown = true;
  const segs = (m) => (m > 0 && m <= 12 ? Math.round(m) : 10);
  /* a viewer without numbers gets ten plain segments: the count of segments would give the maximum away */
  const max = !card.item.nums || (key === "hp" && card.item.kind === "challenge") ? 10 : key === "hp" && card.item.group ? Math.max(1, spec.top ?? spec.count) : card.item[key].max;      // U99: a group's bar has one segment a member (A8C-2: a member at the start)
  row.bar.style.setProperty("--tick", `${(100 / segs(max)).toFixed(3)}%`);
  row.bar.dataset.dense = segs(max) > 8 ? "1" : "";
  row.el.classList.toggle("icbar-low", !!spec.low);
  row.n.classList.toggle("icbar-pct", !!spec.pct);
  setText(row.max, card.item.nums ? spec.max : "");
  setText(row.unit, card.item.nums ? spec.unit : "");
  const shownCount = card.item.nums ? spec.count : 0;
  const apply = () => { row.fill.style.setProperty("--v", spec.frac.toFixed(4)); row.n.style.setProperty("--icbar-n", String(shownCount)); };
  if (fresh) {
    /* FXS2 (U232): the bar fills in from empty, but the NUMBER is the fact and stands at once: after a reload mid-fight (the page drawing
       at a few frames a second) a count-up from 0 read as Health climbing (2/9 ... 6/9) */
    row.fill.style.setProperty("--v", "0");
    row.n.classList.add("icbar-now");
    row.n.style.setProperty("--icbar-n", String(shownCount));
    requestAnimationFrame(() => requestAnimationFrame(() => { apply(); row.n.classList.remove("icbar-now"); }));
  } else apply();
  const now = { frac: spec.frac, count: spec.count };
  if (!fresh && prev && (prev.frac !== now.frac || prev.count !== now.count)) {
    const good = now.frac !== prev.frac ? now.frac > prev.frac : now.count > prev.count;   // more Health / Resolve / progress / time = good
    row.glint.classList.remove("icbar-good", "icbar-bad");
    void row.glint.offsetWidth;   // restart the one-shot (colour only, so it also plays under reduced motion)
    row.glint.classList.add(good ? "icbar-good" : "icbar-bad");
  }
  return now;
}

export function shakeTile(card) {
  if (reduced()) return;
  anim(card.tile, [
    { translate: "0 0" }, { translate: "-5px 0" }, { translate: "4px 0" }, { translate: "-3px 0" }, { translate: "2px 0" }, { translate: "0 0" }
  ], { duration: 420, easing: "ease-out" });
}
