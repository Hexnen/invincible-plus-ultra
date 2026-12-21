/* Activity log - SCRIBE (phase L3). Runs on the active GM client only: post-update hooks -> drafts -> absorb / coalesce / bulk / throttle -> entries -> store.commit.
   It never writes to the logged actor (no loops) and ignores log documents. Attribution = the server-attested userId of the hook; time = options.modifiedTime
   (identical on every client, so two scribe tabs of one GM produce the same deterministic ids). Spec 3.3, 3.4.
   L8 TRUST: update options (ipLogCause / ipLogSrc / ipbSync) are honoured only for an update made by a staff user; chat-derived entries (rolls, damage cards) take the
   server time of the message, need an owner of the speaker as author and carry `ua` (unattested: content written by a player's browser); a push patches the roll by
   the deleted card id (lineage), not by flavour; an explicit record swallows only drafts of its own user. */
import { role, page } from "../sync-local.mjs";
import * as E from "./events.mjs";
import * as M from "./model.mjs";
import * as D from "./diff.mjs";
import * as CO from "./coalesce.mjs";
import * as C from "./capture-pure.mjs";
import * as Store from "./store.mjs";
import { damageCardKind } from "../i18n/sys-labels.mjs";
import { slicer } from "../util.mjs";

const MOD = E.MOD_ID;
const LOG = `${MOD} | log |`;
const HOLD = ["item.", "stat.", "team.", "member.", "upgrade.", "crate.", "card."];   // may be absorbed by an explicit parent record: held for the absorb window
const KEEP_RECENT_MS = 60000;
const RUN_HOLD_MS = 20000;

const S = {
  on: false, hooked: false, states: new Map(), snaps: new Map(),
  co: new CO.Coalescer(), ab: new CO.AbsorbBuffer(), thr: new CO.Throttle(), edits: new C.EditBuffer(),
  direct: [], rollsById: new Map(), delRolls: new Map(), lost: new Set(), runHold: new Map(), recent: new Map(), init: new Map(),
  dirty: new Set(), gen: new Map(), held: new Map(), timer: 0, chain: Promise.resolve(), skew: 0, lease: true, reconcileTimers: new Map(), get cid() { return page.id; },      /* cleanup C6 (IPU-3): this page's one id (sync-local.mjs); stage 3: read when used, not at load */
  counts: { hooks: 0, drafts: 0, entries: 0, batches: 0, dropped: 0, failures: 0, gaps: 0, starts: 0, refused: 0 }
};
export const state = S;
export const isScribe = () => S.on;

/* ------------------------------------------------------------------ eligibility */
export function isBaseCard(a) { return a?.flags?.[MOD]?.base?.kind === "teamBase"; }
export function scopeOf(actor, ignoreScope = false) {
  if (!actor || actor.documentName !== "Actor" || actor.isToken) return null;
  if (!Store.enabled()) return null;
  let scope = null;
  if (isBaseCard(actor)) scope = "base";
  else if (E.POLICY.actorTypes.includes(actor.type) || (Store.setting("logActorTypes", "superhero") || "superhero").split(",").includes(actor.type)) scope = "hero";
  if (!scope) return null;
  const lim = Store.scopeIds();
  if (!ignoreScope && lim && !lim.includes(actor.id)) return null;
  return scope;
}
const userName = (id) => game.users.get(id)?.name ?? "";
const staffId = (id) => { const u = game.users.get(id); return !!u && (u.isGM === true || u.hasRole?.(CONST.USER_ROLES.ASSISTANT) === true); };
const timeOf = (options, doc) => {
  const mt = options?.modifiedTime ?? doc?._stats?.modifiedTime;
  if (Number.isFinite(mt)) { S.skew = Math.max(-5000, Math.min(60000, Date.now() - mt)); return mt; }
  return Date.now() - S.skew;
};
const nowT = () => Date.now() - S.skew;

function ctxOf(actor) {
  try {
    const has = (c) => c?.started && c.combatants.some((x) => x.actorId === actor.id);
    const cb = has(game.combat) ? game.combat : game.combats.find(has);
    if (!cb) return undefined;
    return { i: cb.id, r: cb.round, tn: cb.turn };
  } catch { return undefined; }
}

/* ------------------------------------------------------------------ states */
function resolver(actor) { return (id) => actor.items.get(id)?.name ?? id; }
function itemSnaps(actor) {
  const out = {};
  for (const i of actor.items) {
    out[i.id] = D.itemSnap({ type: i.type, name: i.name, level: i._source.system?.level || undefined, active: i.system?.active === true, powerSource: i._source.system?.powerSource || "" }, resolver(actor));
  }
  return out;
}
function buildState(actor, scope) {
  const st = { actorId: actor.id, scope, prev: C.actorMirror(actor._source, scope), items: new Map() };
  if (scope === "hero") for (const i of actor.items) st.items.set(i.id, { m: C.itemMirror(i._source, resolver(actor)), created: 0 });
  return st;
}
const snapNow = (actor, scope) => D.makeSnapshot(C.snapshotSource(actor._source, scope, scope === "hero" ? itemSnaps(actor) : {}), Date.now());

/* ------------------------------------------------------------------ emit / pipeline */
function emit(actor, draft) {
  const st = S.states.get(actor.id);
  if (!st) return;
  if (!Store.setting("logCombat", true) && draft.k.startsWith("combat.")) return;
  if (E.typeDef(draft.k)?.minor && Store.policy().minorRecorded === false) return;
  draft.actorId = actor.id;
  if (draft.c === undefined) { const c = ctxOf(actor); if (c) draft.c = c; }
  if (!E.inScope(draft.k, st.scope)) return;
  S.counts.drafts++;
  if (HOLD.some((p) => draft.k.startsWith(p))) S.ab.push(draft, Date.now()); else S.co.add(draft);
  arm();
}
function arm(ms = 450) { if (!S.timer && S.on) S.timer = setTimeout(() => { S.timer = 0; tick(); }, ms); }
const pending = () => S.co.open + S.ab.pending + S.edits.open.size + S.direct.length + S.runHold.size;
const pendingFor = (actorId) => [...S.co.pending.values()].some((l) => l[0]?.actorId === actorId) || S.co.passthrough.some((d) => d.actorId === actorId) || S.ab.held.some((h) => h.draft.actorId === actorId) || S.ab.ready.some((d) => d.actorId === actorId) || [...S.edits.open.keys()].some((k) => k.startsWith(actorId)) || S.direct.some((e) => e.actorId === actorId) || S.runHold.has(actorId);

export function tick(force = false) {
  if (!S.on) return;
  const now = Date.now();
  const tNow = now - S.skew;
  // expired chargen holds: emit the items normally
  for (const [aid, h] of [...S.runHold]) {
    if (force || now - h.since > RUN_HOLD_MS) { S.runHold.delete(aid); const a = game.actors.get(aid); if (a) for (const dr of h.adds) emit(a, dr.draft); }
  }
  for (const ed of S.edits.drain(tNow, force)) {
    const [aid, iid, u] = ed.key.split("|");
    const a = game.actors.get(aid); if (!a) continue;
    const it = a.items.get(iid);
    S.co.add({ actorId: aid, k: "item.edit", path: `item:${iid}`, u, t: ed.t, t2: ed.t2, d: { id: iid, name: it?.name ?? ed.base.name, type: it?.type ?? ed.base.type, changes: ed.changes }, ...(ctxOf(a) ? { c: ctxOf(a) } : {}) });
  }
  for (const d of S.ab.drain(tNow, { force })) S.co.add(d);
  let out = CO.collapseBulk(S.co.drain(tNow, { force }));
  const byActor = new Map();
  const put = (e, extra) => { const g = byActor.get(e.actorId) ?? { pub: [], sec: [], patches: [] }; byActor.set(e.actorId, g); (e.v ? g.sec : g.pub).push(e); if (extra) extra(g); };
  for (const dr of out) {
    const st = S.states.get(dr.actorId); if (!st) continue;
    const bucket = `${dr.actorId}|${dr.rel ? "r" : "a"}|${dr.u || ""}`;       // L8: one user's (or the relay's) flood can never use up the budget of the others
    const verdict = S.thr.admit(bucket, now);
    if (verdict === "drop") { S.counts.dropped++; if (!dr.rel) S.lost.add(dr.actorId); continue; }       // a dropped attested change must stay visible to the next catch-up (snapshot not advanced)
    const e = CO.finalizeDraft(dr, { actorId: dr.actorId });
    if (!e) continue;
    const v = M.validateEntry(e, st.scope);
    if (!v.ok) { console.warn(`${LOG} entry refused`, dr.k, v.errors); continue; }
    put({ ...e, actorId: dr.actorId });
    if (verdict === "trip") {
      const tm = CO.finalizeDraft({ actorId: dr.actorId, k: "log.throttle", path: `throttle:${dr.rel ? "r" : "a"}:${dr.u || ""}`, u: "", t: dr.t + 1, d: { n: CO.TIMING.throttleMax, by: dr.u || "", ...(dr.rel ? { rel: 1 } : {}) } }, { actorId: dr.actorId });
      if (tm) put({ ...tm, actorId: dr.actorId });
    }
  }
  for (const e of S.direct.splice(0)) { const st = S.states.get(e.actorId); if (st) put(e); }
  for (const [actorId, g] of byActor) {
    explain(actorId, g);
    S.counts.entries += g.pub.length + g.sec.length;
    for (const e of [...g.pub, ...g.sec]) delete e.actorId;
    const gen = S.gen.get(actorId) ?? 0;
    S.chain = S.chain.then(() => write(actorId, g, 0, gen));
  }
  for (const id of [...S.dirty]) {
    if (pendingFor(id)) continue;
    S.dirty.delete(id);
    const a = game.actors.get(id), st = S.states.get(id);
    if (a && st) S.chain = S.chain.then(() => persistSnapshot(a, st.scope)).catch((e) => console.warn(`${LOG} snapshot failed`, e));
  }
  if (pending() > 0 || S.dirty.size) arm(force ? 100 : 450);
}

/** cross-entry explanations (spec 2.3) against the batch and the recently flushed entries of the same actor */
function explain(actorId, g) {
  const now = Date.now();
  const rec = (S.recent.get(actorId) ?? []).filter((e) => now - (e._at || 0) < KEEP_RECENT_MS);
  const all = [...rec.map((e) => e), ...g.pub, ...g.sec];
  const patches = [...CO.explainPatches(all), ...undoPatches(all)];
  const inBatch = new Map([...g.pub, ...g.sec].map((e) => [e.id, e]));
  const seen = new Set();
  for (const p of patches) {
    if (seen.has(p.id)) continue; seen.add(p.id);
    if (inBatch.has(p.id)) {
      const e = inBatch.get(p.id), np = M.patchEntry(e, p.patch);
      const list = e.v ? g.sec : g.pub; list[list.indexOf(e)] = np;
    } else {
      const old = rec.find((x) => x.id === p.id);
      if (old) { const np = M.patchEntry(old, p.patch); delete np._at; delete np.actorId; g.patches.push({ entry: np, secret: !!old.v }); Object.assign(old, np); }
    }
  }
  const keep = [...g.pub, ...g.sec].filter((e) => ["stat.vital", "damage.taken", "damage.undone", "roll.made"].includes(e.k)).map((e) => ({ ...e, _at: now }));
  S.recent.set(actorId, [...rec, ...keep].slice(-60));
}
/** a vital change that restores what a damage.undone says is explained by it */
function undoPatches(all) {
  const out = [];
  for (const u of all.filter((e) => e.k === "damage.undone")) {
    for (const v of all) {
      if (v.k !== "stat.vital" || v.g || v.d.key !== "health") continue;
      if (v.d.to - v.d.from === u.d.to - u.d.from && Math.abs(v.t - u.t) <= CO.TIMING.explainDamageMs) out.push({ id: v.id, patch: { h: 1, g: u.id, d: { cause: "undo" } } });
    }
  }
  return out;
}

const RETRY = [2000, 5000, 15000];
async function write(actorId, g, attempt, gen = S.gen.get(actorId) ?? 0) {
  if ((S.gen.get(actorId) ?? 0) !== gen) return;                // T030 / T034: the log this batch belonged to was deleted meanwhile: it must not open the fresh one
  if (heldOff(actorId)) return;                                   // FXY (T030 / T034): the log is being deleted right now: nothing is written into it
  const actor = game.actors.get(actorId);
  const st = S.states.get(actorId);
  if (!actor || !st) return;
  try {
    S.counts.batches++;
    await Store.commit(actor, st.scope, g);
    await Store.pruneIfNeeded(actor, st.scope);
    await persistSnapshot(actor, st.scope);
    for (const e of [...g.pub, ...g.sec]) { try { Hooks.callAll(`${MOD}.logEntry`, { actorId, entry: e }); } catch { /* listener */ } }
  } catch (err) {
    S.counts.failures++; Store.stats.failures++;
    if (attempt < RETRY.length) {
      console.warn(`${LOG} write failed, retry ${attempt + 1}`, err);
      await new Promise((r) => setTimeout(r, RETRY[attempt]));
      return write(actorId, g, attempt + 1, gen);
    }
    console.warn(`${LOG} write dropped after ${RETRY.length} retries (a log.gap is written on the next scribe start)`, err);
  }
}
async function persistSnapshot(actor, scope) {
  if (heldOff(actor.id)) return;                                  // FXY: no snapshot into a log being deleted
  if (S.lost.has(actor.id)) return;                              // entries were dropped by the throttle: keep the old snapshot so the next catch-up writes a log.gap
  if (pendingFor(actor.id)) { S.dirty.add(actor.id); arm(); return; }
  const cur = snapNow(actor, scope);
  const prev = S.snaps.get(actor.id) ?? {};
  const ops = C.snapOps(prev, cur);
  if (!Object.keys(ops.set).some((k) => k !== "at") && !ops.del.length) return;
  await Store.writeSnapshot(actor.id, ops);
  S.snaps.set(actor.id, cur);
}

/* ------------------------------------------------------------------ catch-up / baseline */
async function baselineActor(actor, scope, startAt = null) {
  const st = buildState(actor, scope);
  S.states.set(actor.id, st);
  const had = Store.actorJournal(actor.id);
  S.lost.delete(actor.id);
  if (had?.flags?.[MOD]?.log?.deletedAt) { try { await Store.flagJournal(actor.id, { "-=deletedAt": null }); } catch (e) { console.warn(`${LOG} could not clear deletedAt`, e); } }
  if (had?.flags?.[MOD]?.log?.deleting) { try { await Store.flagJournal(actor.id, { "-=deleting": null }); } catch (e) { console.warn(`${LOG} could not clear deleting`, e); } }      // FXY: a deletion that died half way
  const snap = Store.loadSnapshot(actor.id);
  const cur = snapNow(actor, scope);
  if (!had || !snap) {
    const r = await Store.ensureJournal(actor, scope);
    if (r.created || !snap) {
      const e = [];
      if (r.created) { S.counts.starts++; e.push(M.normalizeEntry({ t: startAt ?? actor._stats?.createdTime ?? Date.now(), u: startAt ? game.user.id : actor._stats?.lastModifiedBy ?? "", k: "log.start", d: { baseline: true } }, { actorId: actor.id, path: "start" })); }
      await Store.commit(actor, scope, { pub: e.filter(Boolean) });
    }
    await Store.writeSnapshot(actor.id, C.snapOps(snap ?? {}, cur));      // T034: a part-snapshot written while another client deleted the log loses its stale keys
    S.snaps.set(actor.id, cur);
    return;
  }
  S.snaps.set(actor.id, snap);
  const diffs = D.diffSnapshots(snap, cur);
  if (diffs.length) {
    const g = D.gapChildren(diffs, 30, scope);
    // actor stats do not move on item edits: stamp the gap now, author unknown
    const e = M.normalizeEntry({ t: Date.now(), u: "", k: "log.gap", a: 1, d: { from: snap.at ?? 0, to: Date.now(), changes: g.kids, more: g.more, total: g.total } }, { actorId: actor.id, path: "gap" });
    S.counts.gaps++;
    await Store.commit(actor, scope, { pub: [e] });
    const ops = C.snapOps(snap, cur);
    await Store.writeSnapshot(actor.id, ops);
    S.snaps.set(actor.id, cur);
  }
}
export async function catchUp() {
  for (const j of game.journal.contents.filter((x) => x.flags?.[MOD]?.log?.kind === "actor")) {
    const aid = j.flags[MOD].log.actorId;
    if (!game.actors.get(aid) && !j.flags[MOD].log.deletedAt && (!Store.scopeIds() || Store.scopeIds().includes(aid))) {
      const stat = j.flags[MOD].log.type === "base" ? "base" : "hero";
      await Store.commit({ id: aid, name: j.flags[MOD].log.name, uuid: j.flags[MOD].log.actorUuid }, stat, { pub: [M.normalizeEntry({ t: Date.now(), u: "", k: stat === "base" ? "base.deleted" : "actor.deleted", a: 1, d: { name: j.flags[MOD].log.name || "" } }, { actorId: aid, path: "gone" })] });
      await Store.flagJournal(aid, { deletedAt: Date.now() });
    }
  }
  /* stall audit 2026-12-03: one actor's baseline is 30-40 ms of mirrors and snapshots and most of them await nothing, so the whole world
     used to run as ONE task (up to 0.6 s at load): the page gets an idle turn between actors (slicer). An actor gone, or whose log is being
     deleted (FXY), by the time its turn comes is skipped; a scribe switched off meanwhile stops (the next evaluate() catches up again). */
  const turn = slicer(CATCHUP_SLICE_MS);
  for (const a of [...game.actors]) {
    await turn();
    if (!S.on) return;
    if (game.actors.get(a.id) !== a || heldOff(a.id)) continue;
    const scope = scopeOf(a);
    if (!scope) continue;
    try { await baselineActor(a, scope); await Store.reconcile(a); }
    catch (err) { console.warn(`${LOG} catch-up failed for ${a.name}`, err); }
  }
}
const CATCHUP_SLICE_MS = 8;
/** after the scope setting / enabled flag changed: baseline newly eligible actors, forget the others */
export async function rescan() {
  if (!S.on) return;
  for (const [id] of [...S.states]) { const a = game.actors.get(id); if (!a || !scopeOf(a)) { await flushActor(id); S.states.delete(id); } }
  const turn = slicer(CATCHUP_SLICE_MS);      // the same idle turns between actors as catchUp
  for (const a of [...game.actors]) {
    await turn();
    if (!S.on) return;
    if (game.actors.get(a.id) !== a || heldOff(a.id)) continue;
    const scope = scopeOf(a); if (scope && !S.states.has(a.id)) { try { await baselineActor(a, scope); await Store.reconcile(a); } catch (e) { console.warn(`${LOG} baseline failed`, e); } }
  }
}
async function flushActor(id) { void id; tick(true); await S.chain; }
/** Stop capturing an actor right now (the maintenance window is about to delete its log): in-flight flushes find no state and write nothing, so they cannot re-create the journal. */
export function forget(actorId) {
  S.states.delete(actorId); S.snaps.delete(actorId); S.lost.delete(actorId);
  /* T030 / T034: when another GM client deleted the log, nothing was drained first: what this client still holds for the actor (drafts not
     yet written, batches queued for the store) belongs to the deleted log and is dropped, so the fresh log starts with its own log.start */
  S.gen.set(actorId, (S.gen.get(actorId) ?? 0) + 1);
  CO.dropActor(S.co, S.ab, actorId); C.dropActorEdits(S.edits, actorId);
  S.direct = S.direct.filter((e) => e.actorId !== actorId);
  S.runHold.delete(actorId); S.dirty.delete(actorId); S.recent.delete(actorId);
}
/* FXY (T030 / T034 residue): deleteLog marks the public journal `deleting` BEFORE it deletes the pages (store.mjs). From that mark until the
   journal's deleteJournalEntry the scribe writes nothing for the actor: forget() drops what it held, and a batch or snapshot made in
   the window (a capture that came meanwhile) is dropped too, so no write lands between the page delete and the journal delete. The
   mark is let go by the fresh log (rebaseline) or the journal's delete, and by itself after HELD_MS (a deletion that died half way
   never stops the log for good). */
export const HELD_MS = 30000;
function heldOff(actorId) {
  const at = S.held.get(actorId);
  if (at === undefined) return false;
  if (Date.now() - at < HELD_MS) return true;
  S.held.delete(actorId); return false;
}
/** The log of the actor is about to be deleted (this client's remove(), or another GM's deleteLog seen by its `deleting` mark). */
export function holdLog(actorId) { forget(actorId); S.held.set(actorId, Date.now()); }
/* hunt-r3: the actor ids THIS tab's own remove() (maint.mjs) is deleting right now. A user id names the user, not the tab: another tab of the same GM
   deleting a log must be handled like another GM's deletion (hold on the mark, forget + rebaseline on the delete) */
const ownDeletes = new Set();
export async function ownDelete(actorId, fn) { ownDeletes.add(actorId); try { return await fn(); } finally { ownDeletes.delete(actorId); } }
/** After the log of a LIVE actor was deleted from the maintenance window: forget its snapshot and start a fresh log (journal, `log.start` stamped now, snapshot). */
export async function rebaseline(actorId) {
  if (!S.on) return false;
  S.held.delete(actorId);                                         // FXY: the deletion is over, the fresh log may be written
  const a = game.actors.get(actorId);
  S.snaps.delete(actorId); S.states.delete(actorId);
  const scope = a ? scopeOf(a) : null;
  if (!a || !scope) return false;
  await baselineActor(a, scope, Date.now());
  await Store.reconcile(a);
  return true;
}

/* ------------------------------------------------------------------ hooks */
const guard = (name, fn) => (...args) => { if (!S.on) return; S.counts.hooks++; try { return fn(...args); } catch (err) { console.warn(`${LOG} ${name} capture failed`, err); } };
const actorOfDoc = (doc) => { const p = doc?.parent; if (p?.documentName === "Actor") return p; return null; };
// sweep S042: an unlinked token's synthetic actor shares its base actor's id; it is never logged (scopeOf and combatActor refuse it too);
// ANSG (SWEEPM-11): its rolls only are logged into the world actor's log (onCreateMessage, rollActorOf)
const elig = (actor) => (actor && !actor.isToken && S.states.has(actor.id) ? S.states.get(actor.id) : null);

/** An actor log journal deleted by another client (a second GM's maintenance window): forget its state and snapshot and start a fresh log. Our own remove() forgets first, so it finds no state here. */
const onDeleteLogJournal = guard("deleteJournal", (j, options, userId) => {
  const lg = j?.flags?.[MOD]?.log;
  if (lg?.kind !== "actor") return;
  const held = S.held.delete(lg.actorId);                         // FXY: the deletion this client held the log for is over
  if (ownDeletes.has(lg.actorId)) return;                         // FXY: our own remove() (maint.mjs) starts the fresh log itself (hunt-r3: this tab's, not this user's)
  if (!held && !S.states.has(lg.actorId)) return;
  forget(lg.actorId);
  if (game.actors.get(lg.actorId)) rebaseline(lg.actorId).catch((err) => console.warn(`${LOG} rebaseline after log delete failed`, err));
});
/** FXY (T030 / T034): another GM's deleteLog marked the journal `deleting`: hold the actor's log from now on (holdLog) */
const onFlagLogJournal = guard("updateJournal", (j, changes, options, userId) => {
  const lg = j?.flags?.[MOD]?.log;
  // only a new mark (a timestamp) counts: clearing the mark arrives in v14 as a ForcedDeletion operator object, which is truthy too
  if (lg?.kind !== "actor" || typeof changes?.flags?.[MOD]?.log?.deleting !== "number" || ownDeletes.has(lg.actorId)) return;
  holdLog(lg.actorId);
});

const onUpdateActor = guard("updateActor", (actor, changes, options, userId) => {
  const scope = scopeOf(actor);
  if (!scope) return;
  const st = S.states.get(actor.id);
  if (!st) { S.states.set(actor.id, buildState(actor, scope)); return; }
  const before = st.prev, after = C.actorMirror(actor._source, scope);
  st.prev = after;
  const diffs = D.diffFlat(before, after);
  if (!diffs.length) return;
  const t = timeOf(options, actor), u = userId ?? "";
  if (diffs.some((c) => c.p.startsWith("ownership"))) scheduleReconcile(actor);
  const bk = diffs.find((c) => c.p === "__chargen.backup");
  const staff = staffId(userId);                                   // update options are client-written: only a staff user's wording hints are believed (L7-08)
  const drafts = D.draftsFromDiff(diffs.filter((c) => !c.p.startsWith("__chargen")), { scope, before, after, ipbSync: staff && !!options?.ipbSync, trackCause: staff && typeof options?.ipLogCause === "string" ? options.ipLogCause : undefined, nameOf: (id) => game.actors.get(id)?.name ?? "" });
  for (const dr of drafts) if (dr.k === "access.owner") dr.d.name = userName(dr.d.user);
  const cgFlag = actor.flags?.[MOD]?.chargen;
  const runBefore = before["__chargen.runId"];
  const bkDoc = actor.flags?.[MOD]?.chargenBackup;
  // L7-04: a real apply writes the chargen flag (runId) and a backup with the SAME runId in one update; a bare truthy flag is just an edit
  const realApply = !!(bk && bk.to === true && scope === "hero" && typeof cgFlag?.runId === "string" && cgFlag.runId && bkDoc && typeof bkDoc === "object" && bkDoc.runId === cgFlag.runId);
  const realUndo = !!(bk && bk.to === false && scope === "hero" && runBefore);
  if (realApply) {          // chargen apply: ONE summary entry, children absorbed
    const hold = S.runHold.get(actor.id); S.runHold.delete(actor.id);
    const add = (hold?.adds ?? []).map((x) => ({ t: x.draft.d.type, n: x.draft.d.name, ...(x.draft.d.level ? { l: x.draft.d.level } : {}) }));
    const now = Date.now();
    const dels = S.ab.held.filter((h) => h.draft.actorId === actor.id && h.draft.k === "item.remove" && now - h.at <= 6000).map((h) => ({ t: h.draft.d.type, n: h.draft.d.name }));
    const fields = drafts.filter((x) => !x.k.startsWith("team.") && !x.k.startsWith("access.")).map((x) => x.path).slice(0, 30);
    const d = { runId: cgFlag?.runId ?? "", rank: cgFlag?.rank ?? undefined, archetype: cgFlag?.archetype ?? undefined, mode: cgFlag?.mode ?? "manual", add: add.slice(0, 40), del: dels.slice(0, 40), more: { add: Math.max(0, add.length - 40), del: Math.max(0, dels.length - 40) }, fields, destructive: dels.length > 0 };
    /* hunt-r5: credited to the user the SERVER names for the update (L8), never to the client-written flags.chargen.appliedBy (a real apply writes it as that same user) */
    S.ab.parent({ actorId: actor.id, k: "chargen.apply", path: d.runId, u, t, d, ...(ctxOf(actor) ? { c: ctxOf(actor) } : {}), absorb: { actors: [actor.id], types: ["item.", "stat.", "team."], ms: 6000, u } }, now);
    for (const dr of drafts) if (dr.k.startsWith("team.") || dr.k.startsWith("access.")) pushDraft(actor, dr, u, t);
    arm(); return;
  }
  if (realUndo) {         // chargen undo
    S.ab.parent({ actorId: actor.id, k: "chargen.undo", path: String(runBefore || ""), u, t, d: { runId: String(runBefore || "") }, absorb: { actors: [actor.id], types: ["item.", "stat.", "team."], ms: 6000, u } }, Date.now());
    for (const dr of drafts) if (dr.k.startsWith("team.") || dr.k.startsWith("access.")) pushDraft(actor, dr, u, t);
    arm(); return;
  }
  for (const dr of drafts) pushDraft(actor, dr, u, t);
});
function pushDraft(actor, dr, u, t) {
  emit(actor, { ...dr, u, t });
  if ((dr.k === "team.join" || dr.k === "team.leave") && dr.d.baseId) {      // mirrored into the base's own log (member.add / member.remove)
    const base = game.actors.get(dr.d.baseId);
    if (base && S.states.has(base.id)) emit(base, { k: dr.k === "team.join" ? "member.add" : "member.remove", path: `member:${actor.id}`, u, t, d: { id: actor.id, name: M.clampText(actor.name, 120) }, actorId: base.id });
  }
}
function scheduleReconcile(actor) {
  clearTimeout(S.reconcileTimers.get(actor.id));
  S.reconcileTimers.set(actor.id, setTimeout(() => { Store.reconcile(actor).catch((e) => console.warn(`${LOG} reconcile failed`, e)); }, 600));
}

const onCreateItem = guard("createItem", (item, options, userId) => {
  const actor = actorOfDoc(item); const st = elig(actor);
  if (!st || st.scope !== "hero") return;
  const t = timeOf(options, item);
  st.items.set(item.id, { m: C.itemMirror(item._source, resolver(actor)), created: t });
  const d = { id: item.id, name: M.clampText(item.name, 120), type: item.type };
  const lvl = item._source.system?.level; if (lvl) d.level = String(lvl);
  const run = item.flags?.[MOD]?.chargenRun;
  if (run) d.src = "chargen"; else if (options?.ipLogSrc === "transfer" && staffId(userId)) d.src = "transfer"; else if (item._stats?.compendiumSource) d.src = "compendium";
  const draft = { k: "item.add", path: `item:${item.id}`, u: userId ?? "", t, d };
  if (run) { let h = S.runHold.get(actor.id); if (!h) { h = { runId: run, adds: [], since: Date.now() }; S.runHold.set(actor.id, h); } draft.actorId = actor.id; h.adds.push({ draft }); arm(1000); return; }
  emit(actor, draft);
});
const onDeleteItem = guard("deleteItem", (item, options, userId) => {
  const actor = actorOfDoc(item); const st = elig(actor);
  if (!st || st.scope !== "hero") return;
  st.items.delete(item.id);
  const d = { id: item.id, name: M.clampText(item.name, 120), type: item.type };
  const lvl = item._source.system?.level; if (lvl) d.level = String(lvl);
  emit(actor, { k: "item.remove", path: `item:${item.id}`, u: userId ?? "", t: timeOf(options, item), d });
});
const onUpdateItem = guard("updateItem", (item, changes, options, userId) => {
  const actor = actorOfDoc(item); const st = elig(actor);
  if (!st || st.scope !== "hero") return;
  const rec = st.items.get(item.id);
  const next = C.itemMirror(item._source, resolver(actor));
  st.items.set(item.id, { m: next, created: rec?.created ?? 0 });
  if (!rec) return;
  const t = timeOf(options, item);
  if (t - rec.created < 3000) return;                                // creation noise
  const ch = C.diffItemMirror(rec.m, next);
  if (!ch.length) return;
  S.edits.add(`${actor.id}|${item.id}|${userId ?? ""}`, { name: item.name, type: item.type }, ch, t);
  arm();
});

const ACTION_RE = /^(fastAction|slowAction|action[1-9])$/;
function effectEvent(kind, effect, changes, options, userId) {
  const parent = effect.parent;
  const t = timeOf(options, effect), u = userId ?? "";
  if (parent?.documentName === "Item") {
    const actor = actorOfDoc(parent); const st = elig(actor);
    if (!st || st.scope !== "hero") return;
    if (kind !== "update" || !("disabled" in (changes ?? {}))) return;
    const on = parent.effects.some((e) => !e.disabled);
    emit(actor, { k: "item.toggle", path: `toggle:${parent.id}`, u, t, d: { id: parent.id, name: M.clampText(parent.name, 120), type: parent.type, on } });
    return;
  }
  const actor = parent?.documentName === "Actor" ? parent : null; const st = elig(actor);
  if (!st || st.scope !== "hero") return;
  const statuses = [...(effect.statuses ?? [])];
  const act = statuses.find((s) => ACTION_RE.test(s));
  if (act) { if (kind !== "update") emit(actor, { k: "combat.action", path: `act:${act}`, u, t, d: { status: act, on: kind === "create" } }); return; }
  const base = { id: effect.id, name: M.clampText(effect.name ?? "", 120) };
  if (kind === "create") emit(actor, { k: "effect.add", path: `fx:${effect.id}`, u, t, d: { ...base, statuses } });
  else if (kind === "delete") emit(actor, { k: "effect.remove", path: `fx:${effect.id}`, u, t, d: { ...base, statuses } });
  else {
    const ch = []; if ("disabled" in (changes ?? {})) ch.push({ p: "disabled", from: !changes.disabled, to: !!changes.disabled });
    if (changes?.duration) ch.push({ p: "duration", from: null, to: JSON.stringify(changes.duration).slice(0, 80) });
    if (ch.length) emit(actor, { k: "effect.edit", path: `fx:${effect.id}`, u, t, d: { ...base, changes: ch } });
  }
}
const onFxCreate = guard("createActiveEffect", (e, o, u) => effectEvent("create", e, null, o, u));
const onFxUpdate = guard("updateActiveEffect", (e, c, o, u) => effectEvent("update", e, c, o, u));
const onFxDelete = guard("deleteActiveEffect", (e, o, u) => effectEvent("delete", e, null, o, u));

/* ---- chat: rolls, damage taken, undo */
const speakerActor = (m) => { try { return m.speakerActor ?? game.actors.get(m.speaker?.actor) ?? null; } catch { return null; } };
/* the flavor is stored text in the language of whoever applied the damage: matched in every language (scripts/i18n/sys-labels.mjs) */
const isDamageCard = (m) => damageCardKind(m?.flavor) === "hit";
const isNoDamageCard = (m) => damageCardKind(m?.flavor) === "none";       // system 2.2.0: "Attacked, but no damage taken"
/** Time of a chat message: the server stamp (_stats.createdTime), never the author's `timestamp`; an implausible stamp is replaced by the scribe's clock. */
function chatTime(message) {
  const now = nowT(), ct = Number(message._stats?.createdTime);
  return Number.isFinite(ct) && Math.abs(ct - now) < 300000 ? ct : now;
}
/** The creating user must be allowed to speak for the actor (an owner, or staff): otherwise the card is not logged (a forged card would be a forged entry). */
const mayLogFor = (actor, userId) => { const u = game.users.get(userId); return !!u && (staffId(userId) || actor.testUserPermission(u, "OWNER")); };
/** Roll cards by id, so a push (delete the old card, create the new one) finds ITS entry, not "the newest roll with that flavour". */
const REMEMBER = 200;
function findPushParent(actor, info, mode, name) {
  const now = Date.now();
  let best = null;
  for (const [mid, dl] of S.delRolls) {                              // 1) the card of this actor that was deleted a moment ago (the normal order of a push)
    if (now - dl.at > 8000) continue;
    const rec = S.rollsById.get(mid);
    if (!rec || rec.actorId !== actor.id || rec.p !== info.p - 1 || rec.mode !== mode) continue;
    if (!best || dl.at > best.at) best = { mid, rec, at: dl.at };
  }
  if (best) return best;
  const live = [];                                                   // 2) no delete seen yet: exactly one unpushed roll of this actor and flavour, else do not guess
  for (const [mid, rec] of S.rollsById) if (rec.actorId === actor.id && rec.p === info.p - 1 && rec.mode === mode && rec.name === name && now - rec.at < 600000) live.push({ mid, rec });
  return live.length === 1 ? live[0] : null;
}
/* ANSG (SWEEPM-11, the user 2026-11-12): a ROLL of an unlinked token of a hero is logged in the log of the token's actor (the world actor
   the token was made from; its id is the synthetic actor's id), with the token's name kept as d.tok when it differs. Only the roll: the
   damage card, items, effects and the sheet of such a copy stay out of the hero's log (S042: the copy is not the hero). */
const rollActorOf = (speaker) => (speaker?.isToken ? game.actors.get(speaker.id) ?? null : speaker);
const onCreateMessage = guard("createChatMessage", (message, options, userId) => {
  const speaker = speakerActor(message), actor = rollActorOf(speaker); const st = elig(actor);
  if (!st || st.scope !== "hero") return;
  const viaToken = speaker?.isToken ? speaker : null;
  if (viaToken && (isDamageCard(message) || !message.rolls?.length)) return;
  const gmIds = game.users.filter((x) => x.isGM).map((x) => x.id);
  const author = message.author?.id ?? message.author ?? userId;
  const mode = C.rollModeOf({ whisper: message.whisper, blind: message.blind, author }, gmIds);
  if (mode === "self") return;                                       // the roller chose that nobody sees it
  if (!mayLogFor(actor, userId)) { S.counts.refused++; return; }
  const t = chatTime(message);
  if (isDamageCard(message)) return damageTaken(actor, message, mode, t, userId);
  if (isNoDamageCard(message)) return damageBlocked(actor, message, mode, t, userId);
  if (!message.rolls?.length) return;
  const roll = message.rolls[0], info = C.rollInfo(roll);
  const name = M.clampText(message.flavor || roll.options?.splash?.attribute || "", 80);
  const d = { msgId: message.id, name, mode, s: info.s, b: info.b, p: info.p, dice: info.dice };
  const tok = viaToken ? M.clampText(String(viaToken.token?.name ?? viaToken.name ?? ""), 80) : "";
  if (tok && tok !== actor.name) d.tok = tok;
  if (info.str) d.str = info.str; if (info.dmg) d.dmg = info.dmg;
  const parent = info.p > 0 ? findPushParent(actor, info, mode, name) : null;
  if (parent) {                                                      // a push = delete + new message: patch the entry of the card that was replaced
    const { mid, rec } = parent;
    const patched = CO.patchRoll({ ...rec.entry }, { s: info.s, b: info.b, dice: info.dice, dmg: info.dmg, str: info.str }, t);
    patched.d = { ...patched.d, msgId: message.id };
    S.rollsById.delete(mid); S.delRolls.delete(mid);
    S.rollsById.set(message.id, { entry: patched, p: info.p, at: Date.now(), mode, actorId: actor.id, name });
    const pending = S.direct.findIndex((x) => x.id === patched.id);
    if (pending >= 0) S.direct[pending] = { ...patched, actorId: actor.id };
    else queuePatch(actor, patched, mode !== "public");
    arm(); return;
  }
  const dr = { actorId: actor.id, k: "roll.made", path: message.id, u: userId ?? "", t, d, ua: 1, ...(ctxOf(actor) ? { c: ctxOf(actor) } : {}), ...(mode !== "public" ? { v: 1 } : {}) };
  const e = CO.finalizeDraft(dr, { actorId: actor.id });
  if (!e) return;
  S.rollsById.set(message.id, { entry: e, p: info.p, at: Date.now(), mode, actorId: actor.id, name });
  while (S.rollsById.size > REMEMBER) S.rollsById.delete(S.rollsById.keys().next().value);
  S.direct.push({ ...e, actorId: actor.id }); S.counts.drafts++;
  arm();
});
function queuePatch(actor, entry, secret) {
  const st = S.states.get(actor.id);
  const e = { ...entry }; delete e.actorId;
  S.chain = S.chain.then(() => Store.commit(actor, st.scope, { patches: [{ entry: e, secret }] })).catch((err) => console.warn(`${LOG} patch failed`, err));
}
function damageTaken(actor, message, mode, t, userId) {
  const f = C.damageFacts(message.content);
  const dmg = message.flags?.[MOD]?.dmg ?? {};
  const d = { msgId: message.id, amount: f.amount, from: Number.isFinite(dmg.from) ? dmg.from : null, to: Number.isFinite(dmg.to) ? dmg.to : null };
  if (Number.isFinite(dmg.max)) d.max = dmg.max;
  if (Number.isFinite(f.atk)) { d.atk = f.atk; d.armor = f.armor; }          // system 2.2.0 cards only
  if (dmg.attacker?.name) d.attacker = { name: M.clampText(dmg.attacker.name, 80), ...(dmg.attacker.id ? { uuid: String(dmg.attacker.id) } : {}) };
  if (f.injury) { d.broken = true; d.injury = { name: M.clampText(f.injury, 80) }; }
  const dr = { actorId: actor.id, k: "damage.taken", path: message.id, u: userId ?? "", t, d, ua: 1, ...(ctxOf(actor) ? { c: ctxOf(actor) } : {}), ...(mode !== "public" ? { v: 1 } : {}) };
  S.dmg.set(message.id, { id: M.makeId(t, actor.id, "damage.taken", message.id, dr.u), from: d.from, to: d.to, v: dr.v });
  while (S.dmg.size > 200) S.dmg.delete(S.dmg.keys().next().value);
  setTimeout(() => {                                                 // the undo ledger is written about 0.5 s after the card: link the attack message
    try { const l = game.modules.get(MOD)?.api?.ledgerFor?.(message.id); if (l?.attack?.id) dr.d.atkMsgId = l.attack.id; } catch { /* optional */ }
    if (S.on) { emit(actor, dr); }
  }, 1400);
}
/* system 2.2.0: a hit the Armor stopped whole has its own card; it changes no Health, so it is a fact of its own (damage.blocked), never undone */
function damageBlocked(actor, message, mode, t, userId) {
  const f = C.damageFacts(message.content);
  if (!Number.isFinite(f.atk)) return;
  const dmg = message.flags?.[MOD]?.dmg ?? {};
  const d = { msgId: message.id, atk: f.atk, armor: f.armor };
  if (dmg.attacker?.name) d.attacker = { name: M.clampText(dmg.attacker.name, 80), ...(dmg.attacker.id ? { uuid: String(dmg.attacker.id) } : {}) };
  emit(actor, { actorId: actor.id, k: "damage.blocked", path: message.id, u: userId ?? "", t, d, ua: 1, ...(ctxOf(actor) ? { c: ctxOf(actor) } : {}), ...(mode !== "public" ? { v: 1 } : {}) });
}
S.dmg = new Map();
const onDeleteMessage = guard("deleteChatMessage", (message, options, userId) => {
  if (S.rollsById.has(message.id)) { S.delRolls.set(message.id, { at: Date.now() }); while (S.delRolls.size > 50) S.delRolls.delete(S.delRolls.keys().next().value); }
  if (!isDamageCard(message)) return;
  const rec = S.dmg.get(message.id);
  const actor = speakerActor(message); const st = elig(actor);
  if (!rec || !st || rec.from === null) return;
  if (Number(actor.system?.derived?.health?.value) !== rec.from) return;      // the card was just deleted by hand: not an undo
  S.dmg.delete(message.id);
  emit(actor, { k: "damage.undone", path: message.id, u: userId ?? "", t: timeOf(options, message) || nowT(), d: { msgId: message.id, of: rec.id, from: rec.to, to: rec.from }, ua: 1, ...(rec.v ? { v: 1 } : {}) });
});

/* ---- combat */
const combatActor = (cm) => { const a = cm?.actor ?? game.actors.get(cm?.actorId); return a && !a.isToken ? a : null; };
// sweep S043: S.init (the "from" of the next combat.init) is filled when a combatant is created and emptied when it or its combat is deleted
const onCreateCombatant = guard("createCombatant", (cm, options, userId) => { S.init.set(cm.id, cm.initiative ?? null); const a = combatActor(cm); if (!elig(a)) return; emit(a, { k: "combat.join", path: `c:${cm.combat?.id}`, u: userId ?? "", t: timeOf(options, cm), d: { combatId: cm.combat?.id ?? "", ...(cm.combat?.round ? { round: cm.combat.round } : {}) }, c: undefined }); });
const onDeleteCombatant = guard("deleteCombatant", (cm, options, userId) => { S.init.delete(cm.id); const a = combatActor(cm); if (!elig(a)) return; emit(a, { k: "combat.leave", path: `c:${cm.combat?.id}`, u: userId ?? "", t: timeOf(options, cm), d: { combatId: cm.combat?.id ?? "", ...(cm.combat?.round ? { round: cm.combat.round } : {}) } }); });
const onUpdateCombat = guard("updateCombat", (combat, changes, options, userId) => {
  if (!("turn" in changes) && !("round" in changes)) return;
  if (!combat.started) return;
  const cm = combat.combatant; const a = combatActor(cm); if (!elig(a)) return;
  emit(a, { k: "combat.turn", path: `turn:${combat.round}:${combat.turn}`, u: userId ?? "", t: timeOf(options, combat), d: { round: combat.round, turn: combat.turn } });
});
/* Tactical combat (scripts/tactics/): action marks are entries of the module's own ledger, not status effects. The executor (the same client as
   the scribe) announces every event of a fight on its hook, one event per call: { type, combat: combatId, by: userId, ... } (combat spec 16).
   A paid or marked action is the event "ledger"; the entry keeps the existing type "combat.action" with status "fullAction" / "quickAction". */
const onTactics = guard("tactics", (e) => {
  if (e?.type !== "ledger" || (e.unit !== "full" && e.unit !== "quick")) return;
  const a = combatActor(game.combats?.get(e.combat)?.combatants?.get(e.combatant)); const st = elig(a);
  if (!st || st.scope !== "hero") return;
  emit(a, { k: "combat.action", path: `act:${e.unit}Action`, u: String(e.by ?? ""), t: timeOf(null, null), d: { status: `${e.unit}Action`, on: !!e.on } });
});
const onUpdateCombatant = guard("updateCombatant", (cm, changes, options, userId) => {
  if (!("initiative" in changes)) return;
  const a = combatActor(cm); if (!elig(a)) return;
  const from = S.init.get(cm.id) ?? null; S.init.set(cm.id, cm.initiative);
  emit(a, { k: "combat.init", path: `init:${cm.id}`, u: userId ?? "", t: timeOf(options, cm), d: { from, to: changes.initiative } });
});
const onDeleteCombat = guard("deleteCombat", (combat, options, userId) => {
  for (const cm of combat.combatants) S.init.delete(cm.id);
  const seen = new Set();
  for (const cm of combat.combatants) { const a = combatActor(cm); if (!a || seen.has(a.id) || !elig(a)) continue; seen.add(a.id); emit(a, { k: "combat.end", path: `c:${combat.id}`, u: userId ?? "", t: timeOf(options, combat), d: { combatId: combat.id, rounds: combat.round ?? 0 } }); }
});

/* ---- actor lifecycle */
const onCreateActor = guard("createActor", async (actor, options, userId) => {
  const scope = scopeOf(actor); if (!scope) return;
  const t = timeOf(options, actor);
  try {
    const r = await Store.ensureJournal(actor, scope);
    if (!r.created) {                                                // L7-14: the actor RETURNED (restore / re-import): forget the deleted mark, write what changed meanwhile
      S.states.set(actor.id, buildState(actor, scope));
      await baselineActor(actor, scope);
      await Store.commit(actor, scope, { pub: [M.normalizeEntry({ t, u: userId ?? "", k: scope === "base" ? "base.created" : "actor.created", d: scope === "base" ? { name: M.clampText(actor.name, 120), restored: 1 } : { restored: 1 } }, { actorId: actor.id, path: "restored" })].filter(Boolean) });
      return;
    }
    S.states.set(actor.id, buildState(actor, scope));
    const dup = actor._stats?.duplicateSource;
    const e = [];
    if (r.created) {
      e.push(M.normalizeEntry({ t, u: userId ?? "", k: scope === "base" ? "base.created" : "actor.created", d: scope === "base" ? { name: M.clampText(actor.name, 120) } : { ...(dup ? { dupOf: { id: dup } } : {}) } }, { actorId: actor.id, path: "created" }));
      e.push(M.normalizeEntry({ t: t + 1, u: userId ?? "", k: "log.start", d: { baseline: true } }, { actorId: actor.id, path: "start" }));
    }
    await Store.commit(actor, scope, { pub: e.filter(Boolean) });
    const cur = snapNow(actor, scope); await Store.writeSnapshot(actor.id, C.snapOps({}, cur)); S.snaps.set(actor.id, cur);
  } catch (err) { console.warn(`${LOG} createActor failed`, err); }
});
const onDeleteActor = guard("deleteActor", async (actor, options, userId) => {
  const st = S.states.get(actor.id); if (!st) return;
  S.states.delete(actor.id);
  try {
    await Store.commit(actor, st.scope, { pub: [M.normalizeEntry({ t: timeOf(options, actor), u: userId ?? "", k: st.scope === "base" ? "base.deleted" : "actor.deleted", d: { name: M.clampText(actor.name, 120) } }, { actorId: actor.id, path: "deleted" })] });
    await Store.flagJournal(actor.id, { deletedAt: Date.now() });
  } catch (err) { console.warn(`${LOG} deleteActor failed`, err); }
});

/* ------------------------------------------------------------------ explicit records (api / relay) */
export function recordLocal(actor, spec, userId, { rel = false } = {}) {
  const st = S.states.get(actor.id);
  if (!st) return null;
  const t = Number.isFinite(spec.t) ? Math.floor(spec.t) : nowT();
  const draft = { actorId: actor.id, k: spec.k, path: String(spec.rid || "rec"), u: userId, t, d: spec.d ?? {}, ...(spec.v ? { v: 1 } : {}), ...(rel ? { rel: 1 } : {}), ...(spec.a ? { a: 1 } : {}) };
  if (ctxOf(actor) && !draft.c) draft.c = ctxOf(actor);
  const probe = M.buildEntry(draft, { scope: st.scope, actorId: actor.id });
  if (probe.errors.length) return { error: probe.errors };
  const id = M.makeId(t, actor.id, spec.k, draft.path, userId);
  S.counts.drafts++;
  if (spec.absorb) {
    const a = spec.absorb;
    S.ab.parent({ ...draft, absorb: { actors: Array.isArray(a.actors) && a.actors.length ? a.actors : [actor.id], types: Array.isArray(a.types) ? a.types : [], ms: Math.min(6000, Number(a.ms) || 3000), u: userId } }, Date.now());
    arm();
  } else emit(actor, draft);
  return { id };
}

/* ------------------------------------------------------------------ lifecycle */
function registerHooks() {
  if (S.hooked) return;
  S.hooked = true;
  Hooks.on("updateActor", onUpdateActor);
  Hooks.on("createItem", onCreateItem); Hooks.on("updateItem", onUpdateItem); Hooks.on("deleteItem", onDeleteItem);
  Hooks.on("createActiveEffect", onFxCreate); Hooks.on("updateActiveEffect", onFxUpdate); Hooks.on("deleteActiveEffect", onFxDelete);
  Hooks.on("createChatMessage", onCreateMessage); Hooks.on("deleteChatMessage", onDeleteMessage);
  Hooks.on("createCombatant", onCreateCombatant); Hooks.on("deleteCombatant", onDeleteCombatant); Hooks.on("updateCombatant", onUpdateCombatant);
  Hooks.on("updateCombat", onUpdateCombat); Hooks.on("deleteCombat", onDeleteCombat);
  Hooks.on("deleteJournalEntry", onDeleteLogJournal); Hooks.on("updateJournalEntry", onFlagLogJournal);
  Hooks.on("createActor", onCreateActor); Hooks.on("deleteActor", onDeleteActor);
  Hooks.on("invincible-plus-ultra.tacticsGm", onTactics);
  window.addEventListener("pagehide", () => { if (S.on) tick(true); });
}

/* stage 3 of the sync migration (sync-primitives §12): the "ip-log-scribe" BroadcastChannel lease between the GM's tabs is gone. role.isWriter() is
   the active GM's ACTING page (moinen-sync S1), one page across all the GM's tabs and devices; log/main.mjs runs evaluate() again when that changes */
export async function evaluate() {
  const should = Store.enabled() && role.isWriter();      // cleanup C6 (IPU-1); stage 3: the acting page only
  if (should && !S.on) {
    S.on = true; registerHooks();
    for (const c of game.combats ?? []) for (const cm of c.combatants) S.init.set(cm.id, cm.initiative);
    try { await Store.ensureFolder(); await catchUp(); } catch (err) { console.warn(`${LOG} catch-up failed`, err); }
    Hooks.callAll(`${MOD}.scribe`, { on: true });
  } else if (!should && S.on) { tick(true); S.on = false; Hooks.callAll(`${MOD}.scribe`, { on: false }); }
  return S.on;
}
export function summary() {
  return { on: S.on, cid: S.cid, peers: 0, actors: [...S.states.values()].map((s) => ({ id: s.actorId, scope: s.scope })), open: { co: S.co.open, held: S.ab.pending, edits: S.edits.open.size, direct: S.direct.length, runHold: S.runHold.size }, counts: { ...S.counts }, store: { ...Store.stats }, skew: S.skew };
}
export async function drain() { tick(true); await S.chain; tick(true); await S.chain; }
