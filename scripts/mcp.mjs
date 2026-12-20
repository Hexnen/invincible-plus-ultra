/* scripts/mcp.mjs -- the actions of tactical combat for the Moinens MCP bridge ("actions v1", hook "moinensMcp.register"). Without the
   bridge module nothing calls the hook and this file does nothing. It only wraps game.modules.get(MOD).api.tactics: no rule lives here,
   the engine decides what is legal. Runs on the Gamemaster's client (the bridge's tab): reads are the GM's view.
   A write answers as soon as the engine does (or after WAIT ms with `pending`); what follows (dice, reaction cards) is read with
   tactics.state. */
import { MOD } from "./util.mjs";
import { t, errText } from "./tactics/lang.mjs";
import { marks } from "./tactics/ui/model-pure.mjs";
import { P1_PROMPTS } from "./tactics/ops-pure.mjs";

export const WAIT = 7000;
const say = (pl, en) => (String(game.i18n?.lang ?? "").startsWith("pl") ? pl : en);
const api = () => game.modules.get(MOD)?.api?.tactics ?? null;
const word = (key, fallback = key) => (key ? t(key, {}, fallback) : fallback);
const reasonText = (r) => (r ? word(`ITAC.reason.${r}`, r) : "");
const cut = (s, n = 160) => { const x = String(s ?? ""); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false && v !== "" && !(Array.isArray(v) && !v.length)));
class Refusal extends Error {}
const no = (pl, en) => { throw new Refusal(say(pl, en)); };

/* ------------------------------------------------------------------ the fight */
function fight() {
  const T = api();
  if (!game.user?.isGM) no("Tylko MG.", "Gamemaster only.");
  if (!T?.active?.()) no("Żadna walka taktyczna nie trwa.", "No tactical fight is running.");
  return { T, state: T.state(), combat: T.combat() };
}
const combatants = (F) => [...(F.combat.combatants?.contents ?? F.combat.combatants)];
const nameOf = (F, id) => (id ? F.combat.combatants.get(id)?.name ?? id : undefined);
/** a combatant by id, token id, actor id or name */
function who(F, ref) {
  const all = combatants(F), key = String(ref ?? "").trim(), low = key.toLowerCase();
  for (const test of [(c) => c.id === key, (c) => c.tokenId === key || c.actorId === key, (c) => String(c.name ?? "").toLowerCase() === low]) {
    const hits = all.filter(test);
    if (hits.length === 1) return hits[0];
    if (hits.length) break;
  }
  return no(`Nie ma jednego uczestnika „${cut(key, 60)}”. Uczestnicy: ${all.map((c) => `${c.name} [${c.id}]`).join("; ")}`,
    `No single combatant "${cut(key, 60)}". Combatants: ${all.map((c) => `${c.name} [${c.id}]`).join("; ")}`);
}
const factsOf = (F, c) => { try { return F.T.adapter.actorFacts(c.token?.actor ?? c.actor) ?? null; } catch { return null; } };
const actorOf = (c) => c?.token?.actor ?? c?.actor;
/** what the dock offers: the kit's profiles, the plain gear weapons and, aboard, the vehicle's */
const weaponsOf = (F, c) => {
  try {
    const A = F.T.adapter, own = A.weaponList?.(actorOf(c)) ?? A.kitOf(actorOf(c))?.weapons ?? [];
    const vid = (F.state.statuses?.[c.id] ?? []).find((s) => s.id === "inVehicle")?.data?.vehicle;
    const aboard = vid ? A.vehicleWeapons?.(actorOf(F.combat.combatants.get(vid)), vid) ?? [] : [];
    return [...own, ...aboard].filter((w) => w.state !== "off" && !w.reactOnly).map((w) => clean({ id: w.id, name: w.name, variant: w.tag ?? w.opt, damage: w.damage, range: w.range?.join?.("-"), stress: w.stress || undefined }));
  } catch { return []; }
};

/* ------------------------------------------------------------------ reads */
function stateData({ journal = 6 } = {}) {
  const T = api();
  if (!game.user?.isGM) no("Tylko MG.", "Gamemaster only.");
  if (!T?.active?.()) return { running: false, enabled: !!T?.running?.() };
  const F = fight(), s = F.state, desk = T.desk() ?? {};
  const list = combatants(F).map((c) => {
    const f = factsOf(F, c), b = T.budget(c.id);
    return clean({ id: c.id, name: c.name, npc: f?.npc, onTurn: b?.onTurn, defeated: c.isDefeated ?? c.defeated, hidden: c.hidden,
      health: f ? `${f.health}/${f.maxHealth}` : undefined, resolve: f && f.maxResolve ? `${f.resolve}/${f.maxResolve}` : undefined,
      full: b?.full, quick: b?.quick?.join(","), statuses: (s.statuses?.[c.id] ?? []).map((x) => x.id) });
  });
  const prompts = Object.values(s.prompts ?? {}).filter((p) => !p.answered).map((p) => clean({
    prompt: p.id, kind: p.kind, title: word(`ITAC.${p.to === "gm" ? "card" : "prompt"}.${p.kind}`, p.kind),
    to: p.to === "gm" ? "gm" : (p.to?.users ?? []).map((u) => game.users.get(u)?.name ?? u).join(", "), about: nameOf(F, p.about), inst: p.inst,
    multi: p.multi ? `${p.min ?? 0}-${p.max ?? "?"}` : undefined, freeText: !!p.free,
    options: (p.options ?? []).slice(0, 24).map((o) => clean({ id: o.id, name: p.kind === "surprise" ? nameOf(F, o.id) : undefined, label: word(o.label ?? `ITAC.opt.${o.id}`, o.label ?? o.id), disabled: o.disabled ? reasonText(o.disabled) || true : undefined, stress: o.stress })),
    data: p.data && Object.keys(p.data).length ? cut(JSON.stringify(p.data), 300) : undefined,
  }));
  const actions = [...(desk.info ?? []), ...(desk.manual ?? []).map((m) => ({ ...m, status: "manual" }))].map((i) => clean({
    inst: i.inst, action: i.action, label: word(i.label ?? `ITAC.action.${i.action}`, i.action), actor: i.actorName, targets: i.targets?.map((x) => `${x.name} [${x.id}]`), step: i.step, status: i.status, text: i.text,
    outcomes: i.outcomes?.map((o) => clean({ target: o.name, result: o.hit ? "hit" : "miss", net: o.net })),
    rolls: (i.rolls ?? []).map((r) => clean({ roll: r.key, who: r.whoName, state: r.state, dice: r.dice, sixes: r.sixes, pushed: r.pushed || undefined, messageId: r.messageId })),
  }));
  const orderList = T.order().map((o) => clean({ slot: o.slot, card: o.card, members: o.members.map((m) => nameOf(F, m)), state: o.state, current: o.current }));
  return clean({
    running: true, combat: F.combat.id, round: s.round, phase: s.phase, mode: s.mode,
    turn: s.init?.curMember ? { combatant: s.init.curMember, name: nameOf(F, s.init.curMember) } : null,
    order: orderList, combatants: list, openPrompts: prompts, actions,
    waiting: (desk.waiting ?? []).map((w) => clean({ what: w.what, kind: w.kind, about: w.aboutName, prompt: w.prompt, inst: w.inst, roll: w.key })),
    journal: (desk.journal ?? []).slice(0, journal).map((j) => clean({ tx: j.id, round: j.round, state: j.state, text: cut(marks(t, j.text), 200), undoable: !!j.undo, alsoUndoes: j.undo?.alsoUndoes || undefined })),
  });
}

function barOf(F, c) {
  const bar = F.T.bar(c.id);
  if (!bar) no("Brak paska akcji dla tego uczestnika.", "No action bar for this combatant.");
  return bar;
}
const labelOfRow = (a) => a.name || word(a.label, a.id);
const preview = async (F, actor, decl, extra) => (await F.T.request({ op: "preview", actor, decl, ...extra }))?.preview ?? null;
const perTarget = (F, row) => Object.fromEntries(Object.entries(row ?? {}).map(([id, r]) => [nameOf(F, id), { legal: r.ok === true, ...clean({ id, reason: reasonText(r.reason), dice: r.dice, hit: r.hit }) }]));

async function optionsData({ combatant, action, targets, weapon } = {}) {
  const F = fight(), c = who(F, combatant), bar = barOf(F, c);
  const rows = bar.actions.filter((a) => !action || a.id === action);
  if (action && !rows.length) no(`Ten uczestnik nie ma akcji „${cut(action, 40)}”.`, `This combatant has no action "${cut(action, 40)}".`);
  const out = {
    combatant: c.id, name: c.name, onTurn: bar.onTurn, budget: bar.budget,
    actions: rows.map((a) => clean({ action: a.id, label: labelOfRow(a), cost: a.cost, unavailable: a.disabled ? reasonText(a.disabled) || a.disabled : undefined,
      needsTarget: a.needsTarget, maxTargets: a.targetMax > 1 ? a.targetMax : undefined, attr: a.attr, attrChoices: a.attrs, choices: a.pick, needsText: a.needsText || a.wantsText, stress: a.stress || undefined })),
    weapons: weaponsOf(F, c),
    holdOff: bar.holdOff?.targets?.map((x) => clean({ slot: x.slot, card: x.card, members: x.names })),
  };
  if (action === "move") out.moves = (F.T.movement.options(c.id) ?? []).filter((m) => !m.disabled).slice(0, 40).map((m) => clean({ to: m.to, mode: m.mode, cost: m.cost, stress: m.stress || undefined, distance: m.d, force: !!m.force, wreck: !!m.wreck, barriers: m.barriers?.length || undefined, needsGm: !!m.gm }));
  if (action && action !== "move") {
    const of = (targets?.length ? targets.map((x) => who(F, x)) : combatants(F).filter((x) => x.id !== c.id)).map((x) => x.id);
    const p = await preview(F, c.id, clean({ action, weapon }), { of });
    if (p?.per) out.targets = perTarget(F, p.per);
  }
  return clean(out);
}

/* ------------------------------------------------------------------ writes */
/** run a request; answers {pending} when the engine takes longer than WAIT */
async function send(job) {
  let timer;
  const env = await Promise.race([job(), new Promise((r) => { timer = setTimeout(r, WAIT, { pending: true }); })]);
  clearTimeout(timer);
  if (env?.pending) return { data: { pending: true, next: "tactics.state" } };
  if (!env?.ok) return { ok: false, message: errText(env?.error) || say("Silnik odmówił.", "The engine refused.") };
  return { data: clean({ inst: env.inst, prompt: env.prompt, changed: env.changed, partial: env.partial, failed: env.failed, next: "tactics.state" }) };
}
const guard = (fn) => async (args, ctx) => {
  try { return await fn(args ?? {}, ctx); } catch (e) { if (e instanceof Refusal) return { ok: false, message: e.message }; throw e; }
};

/** the declaration of tactics.declare, checked against what the bar offers now */
async function declaration(args) {
  const F = fight(), c = who(F, args.combatant), bar = barOf(F, c);
  const row = bar.actions.find((a) => a.id === args.action);
  if (!row) no(`${c.name} nie ma akcji „${cut(args.action, 40)}” (tactics.options).`, `${c.name} has no action "${cut(args.action, 40)}" (tactics.options).`);
  if (row.disabled) no(`${c.name}: „${labelOfRow(row)}” niedostępne: ${reasonText(row.disabled) || row.disabled}`, `${c.name}: "${labelOfRow(row)}" is unavailable: ${reasonText(row.disabled) || row.disabled}`);
  const { combatant: _c, targets: refs, ...rest } = args;
  const targets = (refs ?? []).map((x) => who(F, x));
  if (row.needsTarget && !targets.length && !args.zone && !args.area && !args.wreck) no(`„${labelOfRow(row)}” wymaga celu.`, `"${labelOfRow(row)}" needs a target.`);
  if (args.action === "move" && !args.to) no("Ruch wymaga „to” (tactics.options z action=move).", "A move needs \"to\" (tactics.options with action=move).");
  if (args.weapon && args.weapon !== "unarmed" && !weaponsOf(F, c).some((w) => w.id === args.weapon)) no(`Nie ma broni „${cut(args.weapon, 60)}”.`, `No weapon "${cut(args.weapon, 60)}".`);
  const decl = clean({ ...rest, targets: targets.map((x) => x.id) });
  let dice;
  if (targets.length) {
    const p = await preview(F, c.id, decl, { of: targets.map((x) => x.id) });
    for (const x of targets) {
      const r = p?.per?.[x.id];
      if (r && !r.ok) no(`${c.name} → ${x.name}: ${reasonText(r.reason)}`, `${c.name} → ${x.name}: ${reasonText(r.reason)}`);
      dice ??= r?.dice;
    }
  }
  const weaponName = args.weapon ? weaponsOf(F, c).find((w) => w.id === args.weapon)?.name ?? args.weapon : null;
  const summary = [`${c.name}: ${labelOfRow(row)}`, targets.length ? `→ ${targets.map((x) => x.name).join(", ")}` : "", weaponName ? `(${weaponName})` : "", args.to ? `→ ${args.to}` : "",
    dice ? say(`, kości: ${dice}`, `, dice: ${dice}`) : "", args.text ? `: „${cut(args.text, 120)}”` : ""].filter(Boolean).join(" ");
  return { F, c, decl, summary };
}

/** push / accept of a roll that waits for the roller's word */
function rollOf(F, { inst, roll }) {
  const rec = F.state.stack?.find((i) => i.id === inst)?.rolls?.[roll];
  if (!rec) no("Nie ma takiego rzutu (tactics.state).", "No such roll (tactics.state).");
  if (!rec.messageId || !rec.pushable || rec.forced != null) no("Ten rzut nie czeka na decyzję.", "This roll is not waiting for a decision.");
  return rec;
}
function answerOf(args) {
  const F = fight();
  if (args.roll_choice) {
    const rec = rollOf(F, args);
    return { F, rec, summary: `${nameOf(F, rec.who) ?? args.roll}: ${args.roll_choice === "push" ? say("forsuje rzut", "pushes the roll") : say("akceptuje rzut", "accepts the roll")} (${say("sukcesy", "successes")}: ${rec.sixes})` };
  }
  const p = F.state.prompts?.[args.prompt];
  if (!p || p.answered) no("Nie ma takiego otwartego pytania (tactics.state).", "No such open prompt (tactics.state).");
  const known = (id) => (p.options ?? []).some((o) => o.id === id);
  const label = (id) => { if (p.kind === "surprise") return nameOf(F, id); const o = p.options?.find((x) => x.id === id); return o ? word(o.label ?? `ITAC.opt.${o.id}`, o.label ?? o.id) : id; };
  /* the round driver's own prompts (triggers, surprise, cards) take other shapes than the action engine's */
  const round = P1_PROMPTS.has(p.kind);
  let value;
  if (p.multi) {
    if (!args.choices) no("To pytanie przyjmuje listę „choices”.", "This prompt takes a list of \"choices\".");
    value = args.choices;
    if (round) {
      if (!value.every(known)) no(`Opcje: ${(p.options ?? []).map((o) => o.id).join(", ")}`, `Options: ${(p.options ?? []).map((o) => o.id).join(", ")}`);
      value = { order: args.choices, skip: (p.options ?? []).map((o) => o.id).filter((id) => !args.choices.includes(id)) };
    }
  } else {
    if (args.choice == null && args.text == null) no("Podaj „choice” albo „text”.", "Give \"choice\" or \"text\".");
    if (args.choice != null && !known(args.choice)) no(`Opcje: ${(p.options ?? []).map((o) => o.id).join(", ")}`, `Options: ${(p.options ?? []).map((o) => o.id).join(", ")}`);
    const extra = clean({ text: args.text, n: args.n, dice: args.dice, tokens: args.tokens });
    value = args.choice == null ? args.text : !round && Object.keys(extra).length ? { id: args.choice, ...extra } : args.choice;
  }
  const picked = p.multi ? args.choices.map(label).join(", ") : [args.choice != null ? label(args.choice) : null, args.text ? `„${cut(args.text, 120)}”` : null].filter(Boolean).join(" ");
  return { F, value, summary: `${word(`ITAC.${p.to === "gm" ? "card" : "prompt"}.${p.kind}`, p.kind)}${p.about ? ` (${nameOf(F, p.about)})` : ""}: ${picked || say("nic", "nothing")}` };
}

function turnOf(args) {
  const F = fight(), c = who(F, args.combatant);
  if (args.how !== "hold") return { F, c, summary: say(`${c.name} kończy turę`, `${c.name} ends the turn`) };
  const slots = F.T.order();
  let slot = slots.find((s) => s.slot === args.with);
  if (!slot && args.with) { const other = who(F, args.with); slot = slots.find((s) => s.members.includes(other.id)); }
  if (!slot) no("Wstrzymanie wymaga „with” (tactics.options → holdOff).", "Holding needs \"with\" (tactics.options → holdOff).");
  const names = slot.members.map((m) => nameOf(F, m)).join(", ");
  return { F, c, slot: slot.slot, summary: say(`${c.name} wstrzymuje turę (zamiana z: ${names})`, `${c.name} holds off (swaps with ${names})`) };
}

function gmOf(args) {
  const F = fight();
  const need = (...keys) => { const miss = keys.filter((k) => args[k] === undefined); if (miss.length) no(`Brakuje: ${miss.join(", ")}`, `Missing: ${miss.join(", ")}`); };
  if (args.op === "undo") {
    need("tx");
    const row = (F.T.desk()?.journal ?? []).find((j) => j.id === args.tx);
    if (!row?.undo) no("Tego wpisu nie da się cofnąć (tactics.state → journal).", "That entry cannot be undone (tactics.state → journal).");
    /* the engine's `force` takes back this one entry only, behind a drift check; `drift` says what to do with what changed since */
    const what = cut(marks(t, row.text), 200);
    if (args.force) return { F, req: clean({ op: "undo", tx: args.tx, force: true, drift: args.drift }), summary: say(`Cofnij tylko ten wpis: ${what}${args.drift ? ` (zmienione od tamtej pory: ${args.drift})` : ""}`, `Undo only this entry: ${what}${args.drift ? ` (changed since: ${args.drift})` : ""}`) };
    return { F, req: { op: "undo", tx: args.tx }, summary: say(`Cofnij: ${what} (i późniejsze wpisy: ${row.undo.alsoUndoes})`, `Undo: ${what} (and later entries: ${row.undo.alsoUndoes})`) };
  }
  need("inst");
  const inst = F.state.stack?.find((i) => i.id === args.inst);
  if (!inst) no("Nie ma takiej akcji w toku (tactics.state).", "No such action in progress (tactics.state).");
  const head = `${nameOf(F, inst.actor) ?? say("MG", "GM")}: ${word(inst.data?.label ?? `ITAC.action.${inst.action}`, inst.action)}`;
  if (args.op === "veto") return { F, req: { op: "abort", inst: inst.id, refund: true }, summary: say(`Weto (koszt wraca): ${head}`, `Veto (cost refunded): ${head}`) };
  if (args.op === "ask_roll") { need("roll"); return { F, req: { op: "askRoll", inst: inst.id, roll: args.roll }, summary: say(`${head}: poproś o rzut ${args.roll} jeszcze raz`, `${head}: ask for roll ${args.roll} again`) }; }
  need("target");
  const c = who(F, args.target);
  if (args.op === "set_outcome") { need("hit"); return { F, req: { op: "setOutcome", inst: inst.id, target: c.id, hit: args.hit }, summary: `${head} → ${c.name}: ${args.hit ? say("trafienie", "hit") : say("pudło", "miss")}` }; }
  need("amount");
  return { F, req: clean({ op: "setDamage", inst: inst.id, target: c.id, amount: args.amount, armor: args.armor }), summary: say(`${head} → ${c.name}: obrażenia ${args.amount}`, `${head} → ${c.name}: damage ${args.amount}`) };
}

/* ------------------------------------------------------------------ the list */
const str = (description, max = 120) => ({ type: "string", maxLength: max, description });
const list = (description, max = 12) => ({ type: "array", maxItems: max, items: { type: "string", maxLength: 120 }, description });
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const combatant = str("Combatant: id from tactics.state, or name");

const read = (id, title, description, input, fn) => ({ id, title, description, input, effects: { visible: false, destructive: false }, run: guard(async (args) => ({ data: await fn(args) })) });
/* the summary the Gamemaster was shown, per call: the table goes on while the dialog is open, and the bridge runs `run` without
   looking at the plan again. A call whose summary reads otherwise by then is refused. */
const shown = new Map();
const callOf = (id, args) => `${id} ${JSON.stringify(args ?? {})}`;
const write = (id, title, description, input, prepare, act, destructive = false) => ({
  id, title, description, input, effects: { visible: true, destructive },
  plan: guard(async (args) => {
    const { summary } = await prepare(args);
    if (shown.size >= 50) shown.delete(shown.keys().next().value);
    shown.set(callOf(id, args), summary);
    return { summary };
  }),
  run: guard(async (args, ctx) => {
    const key = callOf(id, args), seen = shown.get(key);
    shown.delete(key);
    const p = await prepare(args);
    if (seen !== undefined && seen !== p.summary) no(`Stół się zmienił od potwierdzenia (teraz: ${p.summary}). Nic nie zrobiono.`, `The table changed since it was confirmed (now: ${p.summary}). Nothing was done.`);
    ctx?.assertAllowed?.();
    return act(p, args);
  }),
});

export function actions() {
  return [
    read("tactics.state", say("Walka taktyczna: stan", "Tactical fight: state"),
      say("Stan trwającej walki taktycznej w widoku MG: kolejność, tura, budżety akcji, otwarte pytania, akcje w toku z rzutami, na co stół czeka, ostatni dziennik. Po każdej zmianie czytaj ponownie.",
        "The running tactical fight as the Gamemaster sees it: order, turn, action budgets, open prompts, actions in progress with their rolls, what the table waits for, recent journal. Poll it after every change."),
      obj({ journal: { type: "integer", minimum: 0, maximum: 30, description: "How many journal entries (default 6)" } }), (a) => stateData(a)),
    read("tactics.options", say("Walka taktyczna: możliwości", "Tactical fight: options"),
      say("Co uczestnik może teraz zrobić (akcje, koszt, powód blokady, bronie). Z „action”: legalność i kości wobec celów; dla ruchu lista miejsc.",
        "What a combatant can do now (actions, cost, why blocked, weapons). With \"action\": legality and dice per target; for move the places to go."),
      obj({ combatant, action: str("Action id, for details", 60), targets: list("Targets to check"), weapon: str("Weapon id") }, ["combatant"]), (a) => optionsData(a)),
    write("tactics.declare", say("Walka taktyczna: zadeklaruj akcję", "Tactical fight: declare an action"),
      say("Deklaruje akcję uczestnika według zasad silnika walki. Rzuty MG wykonują się same; potem sprawdź tactics.state (reakcje, forsowanie).",
        "Declares a combatant's action under the combat engine's rules. The Gamemaster's dice are thrown by themselves; then poll tactics.state (reactions, pushes)."),
      obj({ combatant, action: str("Action id from tactics.options", 60), targets: list("Targets"), weapon: str("Weapon id from tactics.options"), attr: str("Attribute, when the action lets you choose", 12),
        to: str("Destination of a move, from tactics.options", 60), opt: str("Choice an action asks for"), text: str("Description, for free actions", 300), mode: str("Way of moving / action mode", 40), power: str("Power"), zone: str("Zone", 40),
        special: { enum: ["charge", "grapple", "grappleAttack"] }, stress: { type: "boolean", description: "Pay stress (stressed move)" }, fullAuto: { type: "boolean" }, area: { type: "boolean" }, wreck: { type: "boolean" }, force: { type: "boolean", description: "A move that forces its barriers (as the option says)" }, noPush: { type: "boolean" },
        mod: { type: "integer", minimum: -12, maximum: 12, description: "Gamemaster's bonus or penalty dice" }, pulled: { type: "integer", minimum: 0, maximum: 99, description: "Pulled damage" } }, ["combatant", "action"]),
      declaration, (p) => send(() => p.F.T.request({ op: "declare", actor: p.c.id, decl: p.decl }))),
    write("tactics.answer", say("Walka taktyczna: odpowiedz", "Tactical fight: answer"),
      say("Odpowiada na otwarte pytanie (reakcja, karta MG, sztuczki): prompt + choice lub choices. Albo forsuje / akceptuje rzut: inst + roll + roll_choice.",
        "Answers an open prompt (reaction, GM card, stunts): prompt + choice or choices. Or pushes / accepts a roll: inst + roll + roll_choice."),
      obj({ prompt: str("Prompt id from tactics.state", 60), choice: str("Option id"), choices: list("Option ids of a multiple choice", 24), text: str("Free text", 300), n: { type: "integer", minimum: 0, maximum: 99 }, dice: { type: "integer", minimum: -12, maximum: 12 }, tokens: list("Token ids"),
        inst: str("Action id from tactics.state", 60), roll: str("Roll key from tactics.state", 60), roll_choice: { enum: ["push", "accept"] } }),
      answerOf, async (p, a) => {
        if (a.roll_choice) {
          let timer;
          const done = await Promise.race([(a.roll_choice === "push" ? p.F.T.adapter.pushRoll : p.F.T.adapter.acceptRoll)(p.rec.messageId), new Promise((r) => { timer = setTimeout(r, WAIT, "late"); })]);
          clearTimeout(timer);
          return done === false ? { ok: false, message: say("Nie ma karty tego rzutu.", "The card of that roll is gone.") } : { data: { done: a.roll_choice, next: "tactics.state", ...(done === "late" ? { pending: true } : {}) } };
        }
        return send(() => p.F.T.request({ op: "answer", prompt: a.prompt, value: p.value }));
      }),
    write("tactics.end_turn", say("Walka taktyczna: koniec tury", "Tactical fight: end turn"),
      say("Kończy turę uczestnika (how=end) albo ją wstrzymuje, zamieniając karty z późniejszym miejscem (how=hold, with).",
        "Ends a combatant's turn (how=end) or holds it, swapping cards with a later slot (how=hold, with)."),
      obj({ combatant, how: { enum: ["end", "hold"] }, with: str("Slot id, or a combatant of that slot (hold)") }, ["combatant"]),
      turnOf, (p, a) => send(() => (a.how === "hold" ? p.F.T.holdOff(p.c.id, p.slot) : p.F.T.endTurn(p.c.id)))),
    write("tactics.gm", say("Walka taktyczna: narzędzia MG", "Tactical fight: GM tools"),
      say("Ręczne decyzje MG: veto (odwołaj akcję), set_outcome (trafienie/pudło), set_damage, ask_roll (poproś o rzut jeszcze raz), undo (cofnij wpis dziennika i późniejsze; force: tylko ten wpis).",
        "The Gamemaster's overrides: veto (call an action off), set_outcome (hit / miss), set_damage, ask_roll (ask for a roll again), undo (a journal entry and everything after it; force: that entry only)."),
      obj({ op: { enum: ["veto", "set_outcome", "set_damage", "ask_roll", "undo"] }, inst: str("Action id", 60), target: combatant, hit: { type: "boolean" }, amount: { type: "integer", minimum: 0, maximum: 999 }, armor: { type: "integer", minimum: 0, maximum: 99 },
        roll: str("Roll key", 60), tx: str("Journal entry id", 60), force: { type: "boolean", description: "Undo this entry only, not the later ones" },
        drift: { enum: ["restore", "difference", "leave"], description: "With force, when the engine answers that things changed since: restore the old values, take back only the difference, or leave the changed ones" } }, ["op"]),
      gmOf, (p) => send(() => p.F.T.request(p.req)), true),
  ];
}

let started = false;
export function start() {
  if (started) return;
  started = true;
  Hooks.on("moinensMcp.register", (mcp) => mcp.register({ id: MOD, apiVersion: 1, actions: actions() }));
}
