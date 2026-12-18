// node scripts/sweep-checks/bh10-log-annot-form.mjs  (bughunt 10: a redraw of the activity log keeps a half-typed GM annotation)
// Every new entry (each roll at the table) redraws the list while the view is at the top; the open "Annotate" form went with the old rows.
let n = 0, f = 0;
const ck = (name, c) => { n++; if (!c) { f++; console.log("FAIL", name); } };

/* a DOM just large enough for the log view */
class Node {
  childNodes = []; parentElement = null;
  get children() { return this.childNodes.filter((c) => c instanceof El); }
  get childElementCount() { return this.children.length; }
  append(...list) { for (const c of list) { if (c instanceof Frag) { this.append(...c.childNodes.slice()); continue; } const x = typeof c === "string" ? new Text(c) : c; x.remove(); x.parentElement = this; this.childNodes.push(x); } }
  replaceChildren(...list) { if (globalThis.document?.activeElement && this.contains(document.activeElement) && document.activeElement !== this) document.activeElement = null; for (const c of this.childNodes) c.parentElement = null; this.childNodes = []; this.append(...list); }
  remove() { const p = this.parentElement; if (!p) return; p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentElement = null; }
  after(x) { x.remove(); const p = this.parentElement; x.parentElement = p; p.childNodes.splice(p.childNodes.indexOf(this) + 1, 0, x); }
  contains(x) { for (; x; x = x.parentElement) if (x === this) return true; return false; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v) { this.replaceChildren(String(v)); }
}
class Text extends Node { constructor(s) { super(); this.s = s; } get textContent() { return this.s; } set textContent(v) { this.s = String(v); } }
class Frag extends Node {}
const camel = (k) => k.replace(/-(\w)/g, (_, c) => c.toUpperCase());
function matches(el, sel) {
  const parts = sel.match(/^[a-z][a-z0-9]*|\.[\w-]+|\[[^\]]+\]/g) ?? [];
  return parts.every((p) => {
    if (p[0] === ".") return el.classes.has(p.slice(1));
    if (p[0] !== "[") return el.tag === p;
    const [, k, v] = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(p);
    const have = el.getAttribute(k);
    return v === undefined ? have !== null : have === v;
  });
}
class El extends Node {
  constructor(tag) { super(); this.tag = tag; this.attrs = {}; this.classes = new Set(); this.dataset = {}; this.on = {}; this.value = ""; this.style = { setProperty: () => {} }; }
  get classList() { const s = this.classes; return { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)) }; }
  set id(v) { this.attrs.id = v; } get id() { return this.attrs.id ?? ""; }
  set className(v) { this.classes = new Set(v.split(" ")); }
  set hidden(v) { this._hidden = !!v; } get hidden() { return this._hidden ?? "hidden" in this.attrs; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k.startsWith("data-")) this.dataset[camel(k.slice(5))] = String(v); }
  getAttribute(k) { if (k.startsWith("data-")) return this.dataset[camel(k.slice(5))] ?? null; return this.attrs[k] ?? null; }
  addEventListener(t, fn) { (this.on[t] ??= []).push(fn); }
  removeEventListener() {}
  fire(t, ev = {}) { for (const fn of this.on[t] ?? []) fn({ preventDefault() {}, stopPropagation() {}, target: this, ...ev }); }
  focus() { document.activeElement = this; }
  get isConnected() { return true; }
  get offsetParent() { return this; }
  querySelectorAll(sel) {
    const [head, ...rest] = sel.trim().split(/\s+/);
    if (rest.length) return this.querySelectorAll(head).flatMap((e) => e.querySelectorAll(rest.join(" ")));
    const out = [];
    const walk = (e) => { for (const c of e.children) { if (matches(c, head)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) { for (let e = this; e; e = e.parentElement) if (e instanceof El && matches(e, sel)) return e; return null; }
}
globalThis.Node = Node;
globalThis.document = { activeElement: null, createElement: (t) => new El(t), createTextNode: (s) => new Text(s), createDocumentFragment: () => new Frag() };
globalThis.CSS = { escape: (s) => s };
globalThis.Hooks = { on: () => 0, once: () => 0, off: () => {} };
const users = [{ id: "GM1", name: "GM" }, { id: "P1", name: "Ann" }];
users.get = (id) => users.find((u) => u.id === id);
globalThis.game = { user: { id: "GM1", isGM: true, name: "GM" }, users, actors: new Map(), messages: new Map(), modules: new Map(),
  settings: { get: () => undefined, set: () => {} }, i18n: { lang: "en", localize: (k) => k, format: (k) => k, has: () => false, translations: {}, _fallback: {} } };

const { LogView, stateFor } = await import("../log/ui/view.mjs");
const T = Date.now() - 60000;
const entry = (id, i) => ({ id, t: T + i * 1000, k: "note.gm", u: "P1", d: { text: `text ${id}` } });
const entries = [entry("e1", 1)];
let changed = null;
const src = { key: "test", scope: "hero", actor: null, name: "Hero", read: () => ({ entries: entries.slice(), canSee: true, access: "gm" }),
  enabled: () => true, canNote: () => true, canGm: () => true, hasScribe: () => true, annotate: async () => ({ ok: true }),
  subscribe: (fn) => { changed = fn; return () => {}; } };
const state = stateFor("test");
state.density = "detailed";
const view = new LogView(src, state);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(80);                                        // the first load

const click = (btn) => view.root.fire("click", { target: btn });
const rowOf = (id) => view.root.querySelectorAll("li.ipl-row").find((li) => li.dataset.id === id);
const annot = () => rowOf("e1").querySelector('[data-ipl-act="annotate"]');
click(annot());
const ta = view.root.querySelector(".ipl-annot-form textarea");
ck("the annotate button opens the form", !!ta);
ta.value = "half a sentence"; ta.focus();

entries.push(entry("e2", 2)); changed({});              // somebody rolls
await sleep(400);
ck("the new entry is listed", !!rowOf("e2"));
const forms = view.root.querySelectorAll(".ipl-annot-form");
ck("the form is still open", forms.length === 1);
ck("under the same row, with the typed text", rowOf("e1").querySelector(".ipl-annot-form textarea")?.value === "half a sentence");
ck("the field keeps the focus", document.activeElement === ta);
ck("the row's button says the form is open", annot().getAttribute("aria-expanded") === "true");

const cancel = forms[0]?.querySelectorAll("button").find((b) => b.attrs.type === "button");
cancel?.fire("click");
ck("Cancel closes it", view.root.querySelectorAll(".ipl-annot-form").length === 0);
ck("and resets the button now on screen", annot().getAttribute("aria-expanded") === "false" && document.activeElement === annot());

view.destroy();
console.log(`bh10 log annot form: ${n} checks, ${f} failed`);
process.exit(f ? 1 : 0);
