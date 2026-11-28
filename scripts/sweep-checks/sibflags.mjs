/* node scripts/sweep-checks/sibflags.mjs -- bughunt r2 (2026-11-28): linking an unlinked challenge token copies its module flags into the
   world actor; every OTHER unlinked token of that actor pins each of those keys in its own delta first (its own value, else what it reads
   today: the default time unit, null = unset), so the link never changes a sibling's time unit. */
import { ok, eq, done, summary } from "../tactics/testkit.mjs";
globalThis.foundry ??= { utils: { deepClone: (x) => structuredClone(x) } };
const { siblingFlags } = await import("../challenges/drag.mjs");
const { DEFAULT_UNIT } = await import("../challenges/lang.mjs");

eq(siblingFlags(undefined, undefined), null, "no flags anywhere: nothing to pin");
eq(siblingFlags(undefined, {}), null, "source has an empty block: nothing to pin");
eq(siblingFlags(undefined, { timeUnit: "minutes" }), { timeUnit: DEFAULT_UNIT }, "untouched sibling keeps the default unit");
eq(siblingFlags({ timeUnit: "hours" }, { timeUnit: "minutes" }), { timeUnit: "hours" }, "sibling's own unit stays");
eq(siblingFlags({ other: 1 }, { timeUnit: "minutes", extra: { a: 1 } }), { other: 1, timeUnit: DEFAULT_UNIT, extra: null }, "missing keys pinned, own kept");
eq(siblingFlags({ timeUnit: "hours" }, undefined), { timeUnit: "hours" }, "source without flags: the sibling's own block is still pinned");
const own = { nested: { a: 1 } }, out = siblingFlags(own, { timeUnit: "days" });
ok(out.nested !== own.nested, "the sibling's block is a copy");
done("sweep sibflags");
const s = summary(); console.log(`sweep sibflags: ${s.checks} checks, ${s.failed} failed`);
