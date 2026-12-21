/* Tactical combat, the surfaces: THE GM DESK. DOM + placement only: main.mjs hands over the render data of model-pure.deskData and
   receives clicks through configure({ ... }). No Foundry documents here. Staff clients only (main.mjs never builds it for a player).
   WHERE (U132, U134: ui/slots-pure.mjs, the frame the dock works out): a column at the right edge of the map, ending at the sidebar's
   left edge, UNDER the challenges' band (whose height does not depend on how many challenges there are) and over the chat toasts'
   strip, or over the dock's bar where the bar takes the bottom edge under it; open or folded to its tab, its top stays the same. Its
   handle folds it to a yellow tab that carries the number of things waiting. Nothing in it is measured from what comes and goes (a
   toast, a card): the dock treats the open desk as an obstacle, so the two never overlap; in a narrow window the desk starts folded.
   STRUCTURE: head (title, round and whose turn, three tabs) / "waiting for" strip (always visible) / body:
     Now      what is being settled by hand, then the queue of cards that wait for the GM (reactions of NPCs, exception requests,
              confirmations, round-point triggers, absent players): what needs an answer stands first (U12); then the action(s) in
              progress with the step controls (Override opens them; Veto asks a second click, U20)
     Journal  closed actions by round, newest first, each with Undo (last-in-first-out; "only this one" asks how to treat drift)
     Scene    (P7) what stands in the fight without a card: the chase (who flees, who follows, the distance, the chase roll, its end),
              the vehicles (who sits where, the state of the machine) and the challenges (a book preset, what the GM runs by hand)
     Table    rules enforced / free, a forced move or a fall ordered by hand (who, away from whom, how far, how hard), a hazard let loose by hand, the karma notes, and per NPC: the standing answers (block, dodge, at 0 Health) and what the players are shown */
import { h, icon, swap, askCard, legendCard, rollButtons, face } from "./dom.mjs";
import { rightWall } from "../../combat/chat-park.mjs";
import { costMark, symMark, hasMarks, markName } from "../../kit.mjs";      // U93: the marks of cost and of things, one kit for every surface
import * as Slots from "./slots.mjs";      // U132: the fixed places; the desk's part of the frame (slots-pure.mjs)

const ID = "invincible-tactics-desk";
let root = null, handleBtn = null, box = null, handlers = {}, last = null, tick = 0;
/* U59: SINCE WHEN THE TABLE WAITS. Each row of the "waiting for" strip carries the moment the oldest thing asked of that addressee was
   asked (the executor's clock); the strip counts up from it once a second by rewriting the text of its own <time> elements (no redraw
   of the desk, nothing of the fight read). It is a clock, not a limit: nothing happens at any value [U]. */
export const elapsed = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), two = (n) => String(n).padStart(2, "0"); return hh ? `${hh}:${two(mm)}:${two(s % 60)}` : `${mm}:${two(s % 60)}`; };
function count() { try { const now = Date.now(); for (const el of root?.querySelectorAll("time[data-at]") ?? []) { const x = elapsed(now - Number(el.dataset.at)); if (el.textContent !== x) el.textContent = x; } } catch { /* not drawn */ } }
const clock = (at) => { try { return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };
/* one addressee the table waits for: who, what for, since when, and (for somebody else who is at the table) the nudge */
const waitRow = (w, L) => h(`span.ita-wait${w.mine ? ".ita-wait-me" : ""}`, {}, h("b", { text: w.who }), h("span", { text: w.what.join(", ") }),
  Number.isFinite(w.since) ? h("time.igd-since", { text: elapsed(Date.now() - w.since), tip: `${L.since} ${clock(w.since)}`, data: { at: w.since }, attrs: { datetime: new Date(w.since).toISOString(), "aria-label": `${L.since} ${clock(w.since)}` } }) : null,
  w.nudge ? h("button.ipu-ic.igd-nudge", { fk: `nudge:${w.who}`, tip: { title: w.nudge.label, lines: [w.nudge.tip] }, on: { click: () => send(w.nudge.req) } }, icon("fa-bell")) : null);

export function configure(x) { handlers = x ?? {}; }
const set = (patch) => handlers.set?.(patch);
const send = (req, after) => handlers.send?.(req, after);

function ensure(label) {
  if (root?.isConnected) return;
  root = h("div", { attrs: { id: ID, role: "region", "aria-label": label }, data: { tooltipClass: "ita-tip" } });
  root.addEventListener("focusin", (e) => { try { const el = e.target.closest?.("[data-tooltip], [data-tooltip-html]"); if (el?.matches(":focus-visible")) handlers.tipShow?.(el); } catch { /* a courtesy */ } });
  root.addEventListener("focusout", () => { try { handlers.tipHide?.(); } catch { /* a courtesy */ } });
  /* Tab walks the buttons of the surface: Foundry's own key handler (on the window) would take it for "next token" */
  root.addEventListener("keydown", (e) => { if (e.key === "Tab") e.stopPropagation(); });
  handleBtn = h("button.igd-handle", { fk: "handle", on: { click: () => set({ collapsed: !last?.d?.collapsed, touched: true }) } });
  box = h("section.igd");
  root.append(handleBtn, box);
  document.body.appendChild(root);
}

/* ---------- placement ---------- */
export function place() {
  if (!root) return;
  const W = window.innerWidth;
  /* FXX (U185): the right column is the sidebar, or the popped-out chat parked left of it in a fight (combat/chat-park.mjs) */
  root.style.setProperty("--igd-right", `${Math.max(0, Math.round(W - rightWall()))}px`);
  /* U132 / U134: under the challenges' band, over the toasts' strip (and over the bar where the bar takes the edge under it). Until the
     dock has worked the frame out the desk keeps its stylesheet's place; the dock places it again once it has (handlers.deskRelayout). */
  const fr = Slots.frameNow();
  if (!fr?.desk) { handlers.needFrame?.(); return; }
  root.style.setProperty("--igd-top", `${fr.desk.top}px`);
  root.style.setProperty("--igd-maxh", `${Math.round(Math.max(160, fr.desk.floor - fr.desk.top))}px`);
  /* U155 (UX review 1): a short desk (1366x768 at 140 %: its waiting strip took a third of it and pushed a card's answers under the
     fold) lays the waiting strip on one line that scrolls sideways */
  const k = Number(document.body.style.getPropertyValue("--ita-scale")) || 1, short = (fr.desk.floor - fr.desk.top) / k < SHORT ? "1" : "";
  if ((root.dataset.short ?? "") !== short) { if (short) root.dataset.short = short; else delete root.dataset.short; }
}
const SHORT = 300;   // css px of desk (before the interface size) under which it counts as short

/* ---------- pieces ---------- */
const val = (id, fallback) => { const v = last?.ui?.vals?.[id]; return v === undefined ? fallback : v; };
const setVal = (id, v) => handlers.val?.(id, v);
const num = (c) => {
  const cur = Number(val(c.id, c.value));
  const clamp = (n) => Math.max(c.min ?? 0, Math.min(c.max ?? 99, Math.trunc(Number(n) || 0)));
  return h("div.igd-ctl", { data: { type: "number" } }, h("span.igd-cl", { text: c.label }),
    h("span.igd-step", {}, h("button", { fk: `m:${c.id}`, tip: "-1", on: { click: () => setVal(c.id, clamp(cur - 1)) } }, icon("fa-minus")),
      h("input", { fk: `n:${c.id}`, attrs: { type: "number", min: c.min, max: c.max, value: cur, "aria-label": c.label }, on: { change: (e, el) => setVal(c.id, clamp(el.value)) } }),
      h("button", { fk: `p:${c.id}`, tip: "+1", on: { click: () => setVal(c.id, clamp(cur + 1)) } }, icon("fa-plus"))),
    h("button.igd-set", { fk: `s:${c.id}`, tip: `${last.d.labels.set}: ${c.label}`, on: { click: () => send(c.req(clamp(cur))) } }, icon("fa-check")));
};
const choice = (c) => h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: c.label }), h("span.igd-seg", {}, c.choices.map((x) => h("button", { fk: `c:${c.id}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(c.value === x.id) }, on: { click: () => send(x.req) } }))));
const select = (c, key) => h("div.igd-ctl", { data: { type: "select" } }, h("span.igd-cl", { text: c.label }),
  h("select", { fk: `sel:${key}`, attrs: { "aria-label": c.label }, on: { change: (e, el) => { const x = c.choices.find((q) => q.id === el.value); el.value = ""; if (x) send(x.req); } } }, h("option", { text: c.id === "goto" ? `${c.label}…` : "…", attrs: { value: "" } }), c.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id } }))));
/* U4: a button of the override panel: Skip and the three ways to end the action are pictures that ARM on the first click (the button
   then spells itself out) and act on the second, so a slip of the pointer skips or ends nothing and a finger reads what it is about to do */
const OVR_ICON = { skip: "fa-forward-step", refund: "fa-rotate-left", spent: "fa-ban", hand: "fa-hand" };
const button = (c, inst) => (c.confirm
  ? h(`button.igd-btn.igd-ovb${c.danger ? ".igd-danger" : ""}${c.armed ? ".igd-sure" : ""}`, { fk: `b:${inst}:${c.id}`, tip: c.armed ? null : c.label, attrs: { "aria-label": c.label, "aria-pressed": String(!!c.armed) },
    on: { click: () => (c.armed ? send(c.req, c.group === "end" ? { override: null, sure: null } : { sure: null }) : set({ sure: `${inst}:${c.id}` })) } }, icon(OVR_ICON[c.icon] ?? "fa-circle"), c.armed ? h("span", { text: c.label }) : null)
  : h("button.igd-btn", { fk: `b:${inst}:${c.id}`, on: { click: () => send(c.req) } }, c.icon ? icon(OVR_ICON[c.icon] ?? "fa-circle") : null, h("span", { text: c.label })));

function override(i, L) {
  const by = (g) => i.override.filter((c) => c.group === g);
  const draw = (c) => (c.type === "number" ? num({ ...c, id: `${i.id}:${c.id}` }) : c.type === "choice" ? choice(c) : c.type === "select" ? select(c, `${i.id}:${c.id}`) : button(c, i.id));
  return h("div.igd-ovr", {}, ["dice", "result", "step", "end"].map((g) => {
    const list = by(g), extra = g === "result" && i.retarget ? [select(i.retarget, `${i.id}:retarget`)] : [];
    return list.length || extra.length ? h("div.igd-og", { data: { g }, attrs: { role: "group", "aria-label": L.groups[g] } }, list.map(draw), extra) : null;
  }));
}
/* U93: why an action in progress is where it is. Taken out of turn (the model's `mark`): the hook of the kit, the word is its name
   (tooltip, screen reader); any other cause keeps its word (it is no price and no timing of the language). */
const causeTag = (cause, mark = null) => (!cause ? null : mark ? h("span.igd-tag.igd-tag-mark", { tip: cause, attrs: { role: "img", "aria-label": cause, tabindex: "0" } }, costMark(mark)) : h("span.igd-tag", { text: cause }));
function inst(i, L) {
  return h(`article.igd-inst${i.child ? ".igd-child" : ""}`, { data: { locked: i.locked ? "1" : null } },
    h("header.igd-ihead", {}, h("b.igd-actor", { text: i.actor }), icon("fa-caret-right"), h("span.igd-action", { text: i.action }), i.targets.length ? [icon("fa-caret-right"), h("b.igd-target", { text: i.targets.join(", ") })] : null),
    h("div.igd-meta", {}, h("span.igd-stepchip", {}, h("span", { text: `${L.step}: ` }), h("b", { text: i.step })), causeTag(i.cause, i.causeMark),
      i.outcomes.map((o) => h(`span.igd-tag${o.hit ? ".igd-hit" : ".igd-miss"}`, { text: `${o.name}: ${o.text}` }))),
    i.text ? h("blockquote.ita-quote", {}, h("span", { text: i.text })) : null,
    i.rolls.length ? h("ul.igd-rolls", {}, i.rolls.map((r) => h(`li${r.waiting ? ".igd-waiting" : ""}`, {}, r.waiting || !hasMarks(r.text) ? icon(r.waiting ? "fa-hourglass-half" : "fa-dice") : null, h("b", { text: r.label }),
      rollButtons(`${i.id}:${r.key}`, r.buttons, { roll: handlers.roll, send: (req) => send(req) }), h("span.igd-rollmarks", { text: r.text }), r.chance ? h("span.igd-pct", { text: r.chance }) : null))) : null,      // U1 / U4: roll, accept, push, ask again: on the row of the roll
    h("div.igd-cmds", {}, i.commands.map((c) => (c.toggle
      ? h("button.igd-btn.igd-toggle", { fk: `ovr:${i.id}`, attrs: { "aria-expanded": String(c.on) }, on: { click: () => set({ override: c.on ? null : i.id }) } }, icon("fa-sliders"), h("span", { text: c.label }))
      : h(`button.igd-btn${c.danger ? ".igd-danger" : ""}${c.armed ? ".igd-sure" : ""}`, { fk: `cmd:${i.id}:${c.id}`, text: c.label, on: { click: () => (c.confirm && !c.armed ? set({ sure: `${i.id}:${c.id}` }) : send(c.req, { sure: null })) } })))),
    i.override ? override(i, L) : null);
}
function manual(m, L) {
  const put = (patch) => handlers.manual?.(m.id, patch);
  return h("article.igd-inst.igd-manual", {},
    h("header.igd-ihead", {}, h("b.igd-actor", { text: m.actor }), icon("fa-caret-right"), h("span.igd-action", { text: m.title }), causeTag(m.cause, m.causeMark)),
    m.text ? h("blockquote.ita-quote", {}, h("span", { text: m.text })) : null,
    m.why ? h("p.igd-note", {}, icon("fa-triangle-exclamation"), h("span", { text: ` ${m.why}` })) : null,      // D90: why the action lies here
    !m.costs ? null : h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: L.cost }), h("span.igd-seg", {}, m.costs.map((c) => h("button", { fk: `mc:${m.id}:${c.id}`, tip: c.label, attrs: { "aria-pressed": String(c.on), "aria-label": c.label }, on: { click: () => put({ cost: c.id }) } }, costMark(c.unit)))      /* U93: the three prices as their marks, named in the tooltip */)),
    m.damage.map((d) => h("div.igd-ctl", { data: { type: "number" } }, h("span.igd-cl", { text: `${L.damage}: ${d.name}` }), h("span.igd-step", {}, h("input", { fk: `md:${m.id}:${d.target}`, attrs: { type: "number", min: 0, max: 99, value: d.amount, "aria-label": `${L.damage}: ${d.name}` }, on: { change: (e, el) => put({ damage: { [d.target]: el.value } }) } })))),
    h("input.ita-text", { fk: `mn:${m.id}`, attrs: { type: "text", maxlength: 300, value: m.note.value, placeholder: m.note.placeholder, "aria-label": m.note.placeholder }, on: { input: (e, el) => put({ note: el.value }) } }),
    h("div.igd-cmds", {}, h("button.igd-btn.igd-primary", { fk: `mr:${m.id}`, text: m.resolve.label, on: { click: () => send(m.resolve.req) } }), h("button.igd-btn.igd-danger", { fk: `ma:${m.id}`, text: m.abort.label, on: { click: () => send(m.abort.req) } })));
}
const section = (title, n, kids) => h("section.igd-sec", {}, h("h4.igd-h", {}, h("span", { text: title }), n ? h("b.igd-n", { text: String(n) }) : null), kids);
/* U64 / U80: a part of the Table tab that FOLDS: its heading is the switch (a chevron that points right when folded, down when open, the
   title, the count), its content is drawn only while open. Which parts are folded is the user's layout (main.mjs `fold`). */
const foldSec = (id, title, n, kids) => { const shut = !!last?.ui?.folds?.[id];
  return h("section.igd-sec", { data: { fold: shut ? "shut" : "open", fid: id } }, h("h4.igd-h", {}, h("button.igd-foldb", { fk: `fold:${id}`, attrs: { "aria-expanded": String(!shut) }, on: { click: () => { handlers.fold?.(id); if (shut) reveal(id); } } },
    icon(shut ? "fa-chevron-right" : "fa-chevron-down"), h("span", { text: title }), n ? h("b.igd-n", { text: String(n) }) : null)), shut ? null : kids); };

/* FXL2 (U214): a part opened at the foot of a short desk (1600x900: the body some 210 px) opened under the fold: its pickers ("Kto") stood
   where the map is, a click there went to the map. Once drawn open, the body scrolls by the least that shows the opened part, its heading
   kept in view when the part is taller than the body. */
export const revealBy = (sec, body) => (sec.bottom <= body.bottom ? 0 : Math.max(0, Math.min(sec.bottom - body.bottom, sec.top - body.top)));
function reveal(id) {
  setTimeout(() => requestAnimationFrame(() => {
    try {
      const body = root?.querySelector(".igd-body"), sec = root?.querySelector(`.igd-sec[data-fid="${id}"]`);
      if (!body || !sec || sec.dataset.fold !== "open") return;
      const dy = revealBy(sec.getBoundingClientRect(), body.getBoundingClientRect());
      if (dy > 0) body.scrollBy({ top: dy, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    } catch { /* a courtesy */ }
  }), 90);
}
function now(d) {
  const askH = { send: (req) => send(req), count: (id, v) => setVal(id, v), pick: handlers.pick,
    gmExtra: (pid, id, max) => { const list = val(`gx:${pid}`, []); setVal(`gx:${pid}`, [...(Array.isArray(list) ? list : []), id].slice(-12)); handlers.pick?.(pid, id, max); },      /* U17-2 */ text: handlers.text, always: handlers.always, zone: handlers.zone, again: handlers.again, locate: handlers.locate };
  if (!d.cards.length && !d.stack.length && !d.manual.length) return h("p.igd-empty", {}, icon("fa-mug-hot"), h("span", { text: d.empty }));
  return [
    d.manual.length ? section(d.labels.manual, d.manual.length, d.manual.map((m) => manual(m, d.labels))) : null,
    d.cards.length ? section(d.labels.queue, d.cards.length, d.cards.map((c) => askCard(c, askH))) : null,
    d.stack.length ? section(d.labels.action, 0, d.stack.map((i) => inst(i, d.labels))) : null,
  ];
}
function journal(d) {
  if (!d.journal.length) return h("p.igd-empty", {}, icon("fa-book-open"), h("span", { text: d.journalEmpty }));
  return d.journal.map((r) => h("section.igd-sec", {}, h("h4.igd-h", {}, h("span", { text: r.label })),
    h("ol.igd-log", {}, r.rows.map((j) => h("li", { data: { state: j.state } }, h("span.igd-jt", { text: j.text }),
      j.undo ? h("span.igd-jc", {},
        j.undo.drift ? j.undo.drift.map((m) => h("button.igd-btn", { fk: `dr:${j.id}:${m.id}`, text: m.label, on: { click: () => send(m.req, { drift: null, undo: null }) } }))
          : [h(`button.igd-btn${j.undo.armed ? ".igd-danger" : ""}`, { fk: `un:${j.id}`, tip: j.undo.also, on: { click: () => (j.undo.armed ? send(j.undo.req, { undo: null }) : set({ undo: j.id })) } }, icon("fa-rotate-left"), h("span", { text: j.undo.armed ? handlers.label?.("undo.sure") : j.undo.label })),
            j.undo.armed && j.undo.also ? h("span.igd-also", { text: j.undo.also }) : null,
            j.undo.armed && j.undo.force ? h("button.igd-link", { fk: `uo:${j.id}`, text: j.undo.force.label, on: { click: () => handlers.forceUndo?.(j) } }) : null]) : null,
      j.failed ? h("span.igd-jf", { attrs: { role: "note" } }, icon("fa-triangle-exclamation"), h("span", { text: j.failed })) : null)))));      // FXV (P8b-7): what the undo could not take back
}
function table(d) {
  const seg = (c, key) => h("span.igd-seg", {}, c.choices.map((x) => h("button", { fk: `${key}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => !x.on && send(x.req) } })));
  const f = d.force, put = (patch) => handlers.force?.(patch);
  const pickOf = (c, key) => h("div.igd-ctl", { data: { type: "select" } }, h("span.igd-cl", { text: c.label }),
    h("select", { fk: `force:${key}`, attrs: { "aria-label": c.label }, on: { change: (e, el) => put({ [key]: el.value || null }) } }, h("option", { text: "…", attrs: { value: "", selected: !c.value } }), c.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id, selected: x.id === c.value } }))));
  const numOf = (c, key) => h("div.igd-ctl", { data: { type: "number" } }, h("span.igd-cl", { text: c.label }),
    h("span.igd-step", {}, h("input", { fk: `force:${key}`, attrs: { type: "number", min: c.min, max: c.max, value: c.value, "aria-label": c.label }, on: { change: (e, el) => put({ [key]: el.value }) } })));
  /* P5: the hazard tool and the karma notes keep their drafts the same way (main.mjs) */
  const z = d.hazard, k = d.karma, hput = (patch) => handlers.hazard?.(patch), kput = (patch) => handlers.karma?.(patch);
  const sel = (c, key, to, ns, blank = true) => h("div.igd-ctl", { data: { type: "select" } }, h("span.igd-cl", { text: c.label }),
    h("select", { fk: `${ns}:${key}`, attrs: { "aria-label": c.label }, on: { change: (e, el) => to({ [key]: el.value || null }) } }, blank ? h("option", { text: "…", attrs: { value: "", selected: !c.value } }) : null, c.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id, selected: x.id === c.value } }))));
  const numIn = (c, key, to, ns) => h("div.igd-ctl", { data: { type: "number" } }, h("span.igd-cl", { text: c.label }),
    h("span.igd-step", {}, h("input", { fk: `${ns}:${key}`, attrs: { type: "number", min: c.min, max: c.max, value: c.value, "aria-label": c.label }, on: { change: (e, el) => to({ [key]: el.value }) } })));
  const go = (b, key) => h("button.igd-btn", { fk: `force:${key}`, text: b.label, disabled: !!b.disabled, tip: b.disabled, on: { click: () => b.req && send(b.req, { tab: "now" }) } });
  return [
    h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: d.mode.label }), seg(d.mode, "mode")),
    d.fight ? foldSec("fight", d.fight.title, 0, h("article.igd-npc", {}, h("p.igd-hint", { text: d.fight.hint }), h("div.igd-cmds", {}, d.fight.cmds.map((c) =>      // FXP (U180): stop / start again
      h(`button.igd-btn.igd-danger${c.armed ? ".igd-sure" : ""}`, { fk: `fight:${c.id}`, text: c.label, on: { click: () => (c.confirm && !c.armed ? set({ sure: `fight:${c.id}` }) : send(c.req, { sure: null, tab: "now" })) } }))))) : null,
    foldSec("force", f.title, 0, h("article.igd-npc", {}, pickOf(f.who, "who"), pickOf(f.from, "from"), numOf(f.distance, "distance"), numOf(f.damage, "damage"), h("div.igd-cmds", {}, go(f.push, "push"), go(f.fall, "fall")))),
    foldSec("hazard", z.title, 0, h("article.igd-npc", {}, sel(z.kind, "kind", hput, "hz", false), h("p.igd-hint", { text: z.hint }), sel(z.where, "where", hput, "hz"), z.nums.map((n) => numIn(n, n.id, hput, "hz")), h("div.igd-cmds", {}, go(z.run, "hzrun")))),
    foldSec("karma", k.title, k.rows.length, h("article.igd-npc", {}, k.rows.length ? h("ul.igd-karma", {}, k.rows.map((r) => h("li", {}, h("b", { text: r.kind }), h("span", { text: [r.who, r.round].filter(Boolean).join(", ") }), r.note ? h("q", { text: r.note }) : null))) : h("p.igd-hint", { text: k.empty }),
      sel(k.kind, "kind", kput, "karma", false), sel(k.who, "who", kput, "karma"), h("input.ita-text", { fk: "karma:note", attrs: { type: "text", maxlength: 200, value: k.note.value, placeholder: k.note.placeholder, "aria-label": k.note.placeholder }, on: { input: (e, el) => kput({ note: el.value }) } }),
      h("div.igd-cmds", {}, h("button.igd-btn", { fk: "karma:add", text: k.add.label, disabled: !!k.add.disabled, tip: k.add.disabled, on: { click: () => { if (k.add.req) { send(k.add.req); kput({ note: "" }); } } } })))),
    foldSec("npcs", d.npcsTitle, d.npcs.length, [d.npcAll ? h("article.igd-npc", {}, h("b.igd-actor", { text: d.npcAll.name, tip: d.npcAll.tip }),      // TEMPO-2: one answer for the whole fight
      d.npcAll.policy.map((p) => h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: p.label }), seg(p, `pol:all:${p.id}`)))) : null, d.npcs.length ? d.npcs.map((n) => h("article.igd-npc", {}, h("b.igd-actor", { text: n.name }), n.note ? h("p.igd-tip", {}, icon("fa-person-running"), h("span", { text: n.note })) : null,
      n.policy.map((p) => h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: p.label, tip: p.tip ?? null }), seg(p, `pol:${n.id}:${p.id}`))),
      h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: d.labels.reveal }), h("span.igd-seg.igd-multi", {}, n.reveal.map((r) => h("button", { fk: `rv:${n.id}:${r.id}`, attrs: { "aria-pressed": String(r.on) }, on: { click: () => send(r.req) } }, icon(r.on ? "fa-eye" : "fa-eye-slash"), h("span", { text: r.label }))))))) : h("p.igd-empty", {}, h("span", { text: d.npcsEmpty }))]),
  ];
}

/* ---------- the Abilities tab (P6): every item of one sheet with its state (automated, confirmed by the GM, by hand); a row opens to the GM's
   settings for it: out of this fight, which book entry it is, what it is about; and who summoned the chosen character ---------- */
function kitTab(k) {
  const put = (patch) => handlers.kit?.(patch);
  const seg = (c, key) => h("span.igd-seg", {}, c.choices.map((x) => h("button", { fk: `${key}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => !x.on && send(x.req) } })));
  const pick = (c, key, onChange, blank = "…") => h("div.igd-ctl", { data: { type: "select" } }, h("span.igd-cl", { text: c.label }),
    h("select", { fk: key, attrs: { "aria-label": c.label }, on: { change: (e, el) => onChange(el.value || null) } }, h("option", { text: blank, attrs: { value: "", selected: !c.value } }), c.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id, selected: x.id === c.value } }))));
  /* U60: the one combatant at a glance: face, where it stands, Health and Resolve, the slots of its turn, its states, the last things
     done by it or to it. The name is the picker beside the face (said once); a click on a token of the map chooses it too. */
  const u = k.unit, bar = (v) => h("div.igd-uv", { data: { id: v.id }, tip: v.say, attrs: { role: "img", "aria-label": v.say, style: `--v:${v.v};--max:${v.max}` } }, v.id === "health" ? symMark("health") : costMark("stress"), h("span.igd-uv-bar", {}, h("i")), h("b", { text: `${v.v}/${v.max}` }));
  const unit = u ? h("article.igd-unit.ipu-on-ink", { attrs: { "aria-label": u.name } },
    h("div.igd-uhead", {}, face(u.img, u.name, "ita-face.igd-uface"),
      h("div.igd-umain", {}, h("select.igd-uwho", { fk: "kit:who", attrs: { "aria-label": k.who.label }, on: { change: (e, el) => put({ who: el.value || null, open: null }) } }, k.who.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id, selected: x.id === k.who.value } }))),
        h("div.igd-ufacts", {}, u.zone ? h("span.ipu-chip", {}, icon("fa-location-dot"), h("span", { text: u.zone })) : null, u.group ? h("span.ipu-chip", {}, icon("fa-people-group"), h("span", { text: u.group.label })) : null,
          u.hidden ? h("span.ipu-chip.igd-uhid", { tip: u.hidden, attrs: { "aria-label": u.hidden } }, icon("fa-eye-slash")) : null,
          u.slots.length ? h("span.igd-uslots", { attrs: { role: "img", "aria-label": u.slots.map((s) => s.tip).join(". ") } }, u.slots.map((s) => h("i.igd-uslot", { tip: s.tip, data: { kind: s.kind, state: s.state, extra: s.extra ? "1" : null } }))) : null))),
    u.vitals.length ? h("div.igd-uvs", {}, u.vitals.map(bar)) : null,
    h("div.igd-ustates", {}, u.states.length ? u.states.map((s) => h("span.igd-ustate.igd-ustate-mark", { tip: [s.label, s.tip].filter(Boolean).join(". "), data: { id: s.id }, attrs: { role: "img", "aria-label": [s.label, s.tip].filter(Boolean).join(". "), tabindex: "0" } }, symMark("cond", { glyph: s.icon }))) :      /* U93: a condition is its picture in the kit's frame; its name (and who keeps it up) is the tooltip */ h("span.igd-unone", {}, icon("fa-circle-check"), h("span", { text: u.statesNone }))),
    h("h4.igd-h", {}, h("span", { text: u.lastLabel })),
    u.last.length ? h("ol.igd-ulast", {}, u.last.map((j) => h("li", { data: { undone: j.undone ? "1" : null } }, j.round != null ? h("b", { text: String(j.round), tip: j.roundTip }) : null, h("span", { text: j.text })))) : h("p.igd-hint", { text: u.lastNone })) : null;
  return [
    unit,
    h("article.igd-npc", {}, u ? null : pick(k.who, "kit:who", (v) => put({ who: v, open: null })), k.summon ? pick(k.summon, "kit:summon", (v) => send(k.summon.req(v)), k.summon.none) : null, k.counts ? h("p.igd-hint.igd-kit-sum", { text: k.counts }) : null),
    k.empty ? h("p.igd-hint", { text: k.empty }) : null,
    k.groups.map((g) => section(g.label, g.rows.length, h("div.igd-kitlist", {}, g.rows.map((r) => h("article.igd-kit", { data: { state: r.state, open: r.open ? "1" : null } },
      h("button.igd-kit-head", { fk: `kit:row:${r.id}`, attrs: { "aria-expanded": String(!!r.open), "aria-label": [r.name, r.stateText].join(", ") }, on: { click: () => put({ open: r.open ? null : r.id }) } },
        h("span.igd-kit-name", {}, h("b", { text: r.name }), r.sub || r.cat ? h("small", { text: [r.cat, r.sub].filter(Boolean).join(", ") }) : null), h("span.igd-kit-state", { text: r.stateText, data: { state: r.state } })),
      r.open ? [r.note ? h("p.igd-hint", { text: r.note }) : null,
        r.map ? pick(r.map, `kit:map:${r.id}`, (v) => send(r.map.req(v))) : null,
        r.types ? h("div.igd-ctl", { data: { type: "text" } }, h("span.igd-cl", { text: r.types.label }), h("input.ita-text", { fk: `kit:ty:${r.id}`, attrs: { type: "text", maxlength: 120, value: r.types.value, "aria-label": r.types.label }, on: { change: (e, el) => send(r.types.req(el.value)) } })) : null,
        r.alt ? h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: r.alt.label }), seg(r.alt, `kit:alt:${r.id}`)) : null,
        h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: r.off.label }), seg(r.off, `kit:off:${r.id}`))] : null))))),
  ];
}
/* ---------- the Scene tab (P7): the chase, the vehicles, the challenges (ui/scene-pure.mjs) ---------- */
function scene(s) {
  const put = (patch) => handlers.scene?.(patch);
  const tags = (list) => (list.length ? h("div.igd-meta", {}, list.map((x) => h(`span.igd-tag${x.tone === "hit" ? ".igd-hit" : x.tone === "miss" ? ".igd-miss" : ""}`, { text: x.text }))) : null);
  const note = (text) => (text ? h("p.igd-note", { text }) : null);
  const go = (b, key, cls = "") => h(`button.igd-btn${cls}`, { fk: key, text: b.label, disabled: !!b.disabled, tip: b.disabled, on: { click: () => b.req && send(b.req) } });
  const segSend = (c, key) => h("span.igd-seg", {}, c.choices.map((x) => h("button", { fk: `${key}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => !x.on && send(x.req) } })));
  const c = s.chase;
  const chase = c.on ? h("article.igd-npc", {},
    h("div.igd-chase", {}, h("b.igd-big", { text: c.headline }), h("span.igd-note", { text: `${c.round} \u00b7 ${c.lost}` })),
    c.state ? tags([c.state]) : null,
    c.sides.map((x) => h("div.igd-ctl", {}, h("span.igd-cl", { text: x.label }), h("b.igd-names", { text: x.units.map((u) => u.name).join(", ") }))),
    c.last ? note(c.last.join(" \u00b7 ")) : null,
    c.crew.length ? h("div.igd-ctl", {}, h("span.igd-cl", { text: c.crewLabel }), h("span.igd-cmds", {}, c.crew.map((x) => h("button.igd-btn", { fk: `crew:${x.id}`, text: x.name, tip: x.tip, on: { click: () => handlers.act?.(x.id) } })))) : null,
    num(c.distance),
    h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: c.obstacles.label }), segSend(c.obstacles, "chase:obs")),
    h("div.igd-cmds", {}, go(c.roll, "chase:roll", ".igd-primary"), c.end.map((b) => go(b, `chase:end:${b.id}`))))
    : h("article.igd-npc", {}, note(c.hint),
      /* U158: one click sets both sides; the rows (three buttons each) are folded under a toggle for the exceptions */
      c.presets?.length ? h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: c.who }), h("span.igd-seg", {}, c.presets.map((x) => h("button", { fk: `chase:all:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => put({ side: x.side }) } })))) : null,
      c.presets?.length ? c.picked.map((x) => h("div.igd-ctl", {}, h("span.igd-cl", { text: x.label }), h("b.igd-names", { text: x.names }))) : null,
      c.none ? note(c.none) : c.presets?.length ? h("button.igd-btn.igd-chase-rows", { fk: "chase:rows", text: c.rows.label, attrs: { "aria-expanded": String(c.rows.open) }, on: { click: () => put({ rows: !c.rows.open }) } }) : null,
      c.none || !c.rows.open ? null : c.units.map((u) => h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: u.name }),
        h("span.igd-seg", {}, u.choices.map((x) => h("button", { fk: `side:${u.id}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => put({ side: { [u.id]: x.side } }) } }))))),
      h("div.igd-ctl", { data: { type: "number" } }, h("span.igd-cl", { text: c.distance.label }), h("span.igd-step", {}, h("input", { fk: "chase:d0", attrs: { type: "number", min: c.distance.min, max: c.distance.max, value: c.distance.value, "aria-label": c.distance.label }, on: { change: (e, el) => put({ distance: el.value }) } }))),
      h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: c.obstacles.label }), h("span.igd-seg", {}, c.obstacles.choices.map((x) => h("button", { fk: `obs0:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => put({ obstacles: x.value }) } })))),
      h("div.igd-cmds", {}, go(c.start, "chase:start", ".igd-primary"), c.start.disabled ? h("span.igd-note", { text: c.start.disabled }) : null));
  const pickOf = (p, selected) => h("div.igd-ctl", { data: { type: "select" } }, h("span.igd-cl", { text: p.label }),
    h("select", { fk: `sel:${p.id}`, attrs: { "aria-label": p.label }, on: { change: (e, el) => { const x = p.choices.find((q) => q.id === el.value); if (!selected) el.value = ""; if (x) send(x.req); } } },
      selected ? null : h("option", { text: "\u2026", attrs: { value: "" } }), p.choices.map((x) => h("option", { text: x.label, attrs: { value: x.id, selected: selected && x.id === p.value } }))));
  const vehicle = (v) => h("article.igd-npc", {}, h("b.igd-actor", { text: v.name }), tags(v.tags), note(v.stats.join(" \u00b7 ")),
    v.seats.map((x) => h("div.igd-ctl", {}, h("span.igd-cl", {}, h("b.igd-names", { text: x.name }), h("span.igd-note", { text: ` ${x.role}` })),
      h("span.igd-cmds", {}, x.swap ? go(x.swap, `wheel:${v.id}:${x.id}`) : null, go(x.out, `out:${v.id}:${x.id}`)))),
    note(v.empty), v.board ? pickOf(v.board, false) : null,
    h("div.igd-ctl", { data: { type: "choice" } }, h("span.igd-cl", { text: v.flags.label }), h("span.igd-seg.igd-multi", {}, v.flags.items.map((x) => h("button", { fk: `vf:${v.id}:${x.id}`, text: x.label, attrs: { "aria-pressed": String(x.on) }, on: { click: () => send(x.req) } })))));
  const task = (x) => h("article.igd-npc", {}, h("b.igd-actor", { text: x.name }), x.tag ? tags([x.tag]) : null, note(x.stats.join(" \u00b7 ")), pickOf(x.preset, true),
    x.objectives.length ? note(x.objectives.join(" \u00b7 ")) : null, x.manual ? h("p.igd-note", {}, h("span", { text: `${x.manual.label}: ` }), h("b", { text: x.manual.items.join(", ") })) : null, note(x.hint));
  /* FXL2 (U215): the chase's setup (its hint, presets, distance, obstacles: some 280 px) stood first, so a vehicle's seats and "Posadź"
     lay under the fold of a short desk (1366x768: at 817 px in a body ending at 542). A chase not running goes after the vehicles and the
     challenges; a running one stays first. */
  const parts = [section(s.vehicles.title, s.vehicles.items.length, s.vehicles.items.length ? s.vehicles.items.map(vehicle) : h("p.igd-empty", {}, h("span", { text: s.vehicles.empty }))),
    section(s.challenges.title, s.challenges.items.length, s.challenges.items.length ? s.challenges.items.map(task) : h("p.igd-empty", {}, h("span", { text: s.challenges.empty })))];
  return c.on ? [section(c.title, 0, chase), ...parts] : [...parts, section(c.title, 0, chase)];
}

/* ---------- render ---------- */
export function render(d, ui = {}) {
  try { draw(d, ui); } catch (e) { console.warn("invincible-plus-ultra | tactics desk", e); }
}
function draw(d, ui) {
  last = { d, ui };
  if (!d?.show) return destroy();
  ensure(d.title);
  root.classList.toggle("igd-collapsed", !!d.collapsed);
  root.classList.toggle("igd-busy", d.count > 0);
  swap(handleBtn, [icon(d.collapsed ? "fa-inbox" : "fa-chevron-right"), d.collapsed ? h("span.igd-hl", { text: d.title }) : null, d.count ? h("b.igd-badge", { text: String(d.count) }) : null]);
  handleBtn.dataset.tooltip = d.collapsed ? d.labels.expand : d.labels.collapse;
  handleBtn.setAttribute("aria-label", d.collapsed ? d.labels.expand : d.labels.collapse);
  handleBtn.setAttribute("aria-expanded", String(!d.collapsed));
  swap(box, d.collapsed ? [] : [
    h("header.igd-head", {}, h("h2.ita-plate.igd-title", { text: d.title }), h("span.igd-turn", { text: d.turn }),
      h("button.ipu-ic.igd-legend-b", { fk: "legend", tip: markName("legend"), attrs: { "aria-pressed": String(!!ui?.legend), "aria-label": markName("legend") }, on: { click: () => set({ legend: !ui?.legend }) } }, icon("fa-shapes"))),      /* U93: where the GM looks a mark up */
    ui?.legend ? legendCard({ legendClose: () => set({ legend: false }) }) : null,
    d.turnNote ? h("p.igd-tip", { attrs: { role: "note" } }, icon("fa-person-running"), h("span", { text: d.turnNote })) : null,
    h("nav.igd-tabs", { attrs: { role: "tablist" } }, d.tabs.map((t) => h("button", { fk: `tab:${t.id}`, attrs: { role: "tab", "aria-selected": String(d.tab === t.id) }, on: { click: () => set({ tab: t.id }) } }, h("span", { text: t.label }), t.n ? h("b.igd-badge", { text: String(t.n) }) : null))),
    d.waitHide ? null : h("div.igd-wait", { attrs: { role: "status" } }, h("span.igd-k", { text: d.waitingLabel }), d.waiting.length ? d.waiting.map((w) => waitRow(w, d.labels)) : h("span.igd-nobody", { text: d.nobody })),
    h("div.igd-body", { data: { keepScroll: d.tab }, attrs: { role: "tabpanel" } }, d.tab === "journal" ? journal(d) : d.tab === "table" ? table(d) : d.tab === "scene" && d.scene ? scene(d.scene) : d.tab === "kit" && d.kit ? kitTab(d.kit) : now(d)),
  ]);
  if (!tick) tick = setInterval(count, 1000);
  place();
  const body = box.querySelector(":scope > .igd-body");
  if (body) { body.addEventListener("scroll", () => below(body), { passive: true }); below(body); }
}
/* FXU3 (U203): a card whose button holds to the desk's bottom edge (Next of the round's queue, Confirm of the surprise card) lays that
   button over the rows that do not fit; the GM could press Next past a row never seen. The rows under the button's band are counted
   on a chip beside the button (the card's data-below draws the band's cyan edge, U12's sign of more); a click scrolls them into view.
   Measured from the boxes the desk already drew, on every draw, scroll and resize; nothing of the fight is read. */
function below(body) {
  try {
    for (const card of body.querySelectorAll(":scope .ita-ask")) {
      const sub = card.querySelector(":scope > .ita-submit"), had = card.querySelector(":scope > .ita-below");
      const edge = sub ? sub.getBoundingClientRect().top - 4 : Infinity;
      const hid = sub ? [...card.querySelectorAll(".ita-opt")].filter((o) => o.getBoundingClientRect().bottom > edge + 1) : [];
      if (!hid.length) { had?.remove(); delete card.dataset.below; continue; }
      const say = String(last?.d?.labels?.below ?? "+{n}").replace("{n}", String(hid.length));
      const chip = had ?? h("button.ita-below", { fk: `below:${card.dataset.kind ?? ""}` }, icon("fa-angles-down"), h("b"));
      chip.querySelector("b").textContent = String(hid.length);
      chip.dataset.tooltip = say; chip.setAttribute("aria-label", say);
      chip.onclick = () => { const last = hid[hid.length - 1].getBoundingClientRect().bottom; body.scrollBy({ top: Math.ceil(last - edge + 6), behavior: "smooth" }); };
      if (!had) { chip.style.height = `${sub.offsetHeight}px`; chip.style.marginTop = `${-(sub.offsetHeight + 6)}px`; sub.after(chip); }
      card.dataset.below = String(hid.length);
    }
  } catch (e) { console.warn("invincible-plus-ultra | tactics desk below", e); }
}
export const relayout = () => { if (root) { place(); const body = box?.querySelector(":scope > .igd-body"); if (body) below(body); } };
export const el = () => root;
export function destroy() { if (tick) { clearInterval(tick); tick = 0; } root?.remove(); root = handleBtn = box = null; }
