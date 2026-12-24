# Changelog

## 0.11.1 — es-toolkit replaces lodash-es

- `appendUnique` compares values with json-rules' `isEqualValue`, as `check()` does, so two equal
  Prisma `Decimal`s, or the same bytes in a `Buffer` and a `Uint8Array`, count as one. It needs
  `@inixiative/json-rules` ^4.15.5, now the peer.
- An `append` path reads as a rule's field does: `meta["a.b"]` is the key `a.b`, and `a.b` is always
  two keys. lodash read `a.b` as one key where the record had one. Where the path crosses an array
  slot that isn't there, the result holds an object, not an array.
- In `deepMerge` and `append`, an object merged onto a class instance replaces it, and a Node
  `Buffer` in the result shares its bytes with the input. A record that contains itself throws.
  Rows of plain data merge as before.

Why: every inixiative package uses one utility library (Aron 2026-12-23).

## 0.11.0 — json-rules and permissions are peer dependencies

**Breaking.** Install `@inixiative/json-rules` ^4.14.0 and `@inixiative/permissions` ^1.4.0 beside
transitions, with `@inixiative/globals`, which both need. They were regular dependencies.

Why: an app on permissions 1.x got a second copy (0.30) for transitions alone.

- The `transitions` engine-globals namespace is gone. It never held a setting.
- A CommonJS TypeScript consumer now gets the CommonJS types.

## 0.10.1 — permissions 0.30

`@inixiative/permissions` ^0.30.0 (was ^0.29.0) and `@inixiative/json-rules` ^4.8.0. No source change:
transitions calls no hydrator, which is what 0.30 reshaped.

Why: an app on permissions 0.30 installed a second copy (0.29) for transitions alone.

## 0.10.0 — permissions 0.29: one schema map, `make…`, `bridgeData`

**Breaking.** `@inixiative/permissions` ^0.29.0 (was ^0.27).

Why: permissions 0.28 folded the rebac schema into the schema map (Aron 2026-11-23: "They should
all just be part of the schema map") and names a resource `map:Model`.

- `createAuthorize` is `makeAuthorize({ schemaMap, isSuperadmin?, bridgeDataOf? })`: it hands you the
  function you then call, as every `make…` in permissions does. `schema` is gone (the rules are the
  map's `permissions`), `data` is `bridgeDataOf` (it gives a check its `bridgeData`), and a resource
  is `map:Model` (`db:Inquiry`).
- Nothing is called bare `map`: the option is `schemaMap`, as in permissions 0.29, whose schema
  map is `{ fieldMaps, polymorphismRegistries?, bridges?, permissions }` with who is acting declared
  as supplied bridges.
- `validateTransition`'s `lens` is `predicateLens`: it is the lens a predicate is judged in, not
  the permission lens, and rules-builder already calls it that.
- `validateTransition(t, { permission: { schemaMap, resource } })` checks each side's permission for
  everything a permissions check refuses at that resource, in the one `validateActionRule` call
  permissions gives for a rule kept outside the schema map. Without the option it checks shape, as
  before.

## 0.9.0 — the actor is the app's own; permissions 0.27, json-rules 4.6

**Breaking.** `@inixiative/permissions` ^0.27.0 (was ^0.25) and `@inixiative/json-rules` ^4.6.0.
Permissions 0.26 holds no actor: a rule reads who is acting from rows its check is given, under the
map's supplied models (`actor:User.id`), and `__actor`, `getActor` and the `Actor` type are gone.

- **`Actor` is `unknown`**: the app's own value. The kernel hands it to `authorize` untouched.
- **`createAuthorize`'s `data` gives the rows for who is acting** (`(record, actor) => ({ 'actor:User': [row] })`),
  beside the far rows of joined bridges it already gave. Without it, a rule that reads who is acting
  is denied. `createAuthorize<R, A>` types the actor its `isSuperadmin` and `data` receive; the kernel
  takes any actor, so the caller keeps the two in step.
- **The permix the adapter builds no longer carries `getActor`.**
- A `{ rule }` follows permissions 0.27's gate (see its changelog); a rule the gate refuses makes
  every check on that schema throw.
- **Why.** Published 0.8.0 depends on permissions `^0.24.0`, so an app on 0.26 or later carried a
  second copy of the library (Zealot's lockfile held 0.24.0 nested under transitions).

## 0.8.0

- **`@inixiative/permissions` ^0.24.0** (was ^0.22): one json-rules (4.2) across the stack. permissions 0.23+ judges every rule path against the schema map, so the adapter test's map now declares the columns its rules and keys read (`id`, `role`, each relation's foreign key).

- **Requires `@inixiative/json-rules@^4.2.0`.** Breaking through json-rules 4.0:
  `validateTransition(t, { lens })` now refuses a predicate path that continues past a to-many
  relation (`votes.approved` is `not_in_lens`; compare the rows with an `arrayOperator` rule on
  `votes`). Why: json-rules' lens gate admits only what every rail runs, and `check()` reads such a
  path off the array's missing property. A map handed to `eligible` is json-rules'
  `LensFieldMap` (a `@inixiative/field-map` map); json-rules no longer exports `FieldMap`.

## 0.7.2

- **Requires `@inixiative/permissions@^0.21.0`.**

## 0.7.1

- **Requires `@inixiative/json-rules@^3.18.0` and `@inixiative/permissions@^0.20.0`**, so it shares
  one copy of each with an app on the current versions.

## 0.7.0

- **Requires `@inixiative/json-rules@^3.17.0` and `@inixiative/permissions@^0.19.0`.** One copy of
  each beside an app on the same versions; the published 0.6.0 still pulled permissions 0.12.
- **Registers the `transitions` namespace** in json-rules' `engineGlobals`, the one engine
  interaction point shared with permissions and rules-builder. It holds no setting yet: every
  option is per call.

## 0.6.0

- **Requires `@inixiative/permissions@^0.12.1`.**
- **Breaking: `createAuthorize` takes `map`**, permissions' `SchemaMap` (`{ resources, fieldMap, polymorphism? }`): a `{ rel }` walk follows the relation the map names. `resolveRelation` and `selfResource` are gone.
- **Breaking: the actor is permissions' `{ model, record }`**, read in a `{ rule }` as `__actor` (`__actor.model`, `__actor.record.id`). The `{ self }` and `{ actor }` arms are gone: acting as yourself is a walk to your own entry (`{ rel: 'user', action }` on a row hydrated with its `user`), and a row without the relation loaded is denied.
- **Breaking: `validateTransition` checks a permission with `validateActionRule`**: every `{ rule }` is a positive json-rules condition, so a negation is an `invalid_permission` issue. An unrecognized shape reads `not an action rule`.

## 0.5.0

- **`eligible(rules, resource, action, options)` returns json-rules' Prisma plan** (`toPrisma`'s
  `ToPrismaResult`), not a `where`. Run it with `executePrismaPlan(plan, prisma)`; the resolved
  `where` selects the rows the single check accepts. Its options (`EligibleOptions =
  PredicateOptions & ToPrismaOptions`) take toPrisma's schema beside the predicate options: `map`
  / `mapName` / `model`, or a `lens`. A from-predicate comparing a column with a column (`{ field:
  'approvals', operator: 'lessThan', path: 'required' }`), which `checkTransition` accepts, now
  compiles to a Prisma field reference; a count compiles to its groupBy steps. Before, a column
  comparison threw for want of the schema. Callers that read `eligible(...)` as a `where` move to
  `(await executePrismaPlan(eligible(...), prisma))`; there is no second, where-returning
  function.
- `eligible` resolves a `{ bind }` `timeZone` from `bindings` (through json-rules' `bindRule`), as
  `check()` does; before, it threw "Unresolved binding".

## 0.4.0

- json-rules 3.4: `PredicateOptions` is json-rules' `CheckOptions` — `context` is gone (caller values
  are binds: pass them in `bindings`); a bare `path` reads a column of the record.

## 0.3.0 — json-rules 3.0, permissions 0.4.0

- **Requires `@inixiative/json-rules@^3.0.0` and `@inixiative/permissions@^0.4.0`.** Predicates
  and abac `{ rule }` permissions take json-rules 3.0's semantics: an absent path reads as NULL,
  a negation keeps NULL rows, values compare as JSON (`"3"` never equals `3`), and a rule
  json-rules refuses (an `in` with a scalar, an unknown period unit or aggregate mode) throws out
  of `checkTransition` / `available` / `eligible` instead of answering. Review stored guards that
  leaned on the old coercions.
- **`validateTransition` returns json-rules' `ValidationResult`**: each issue is
  `{ path, message, code }`. json-rules' issues keep their codes; transitions' own are
  `missing_side`, `missing_predicate`, `invalid_permission`, `invalid_requires`, `invalid_merge`
  and `unserializable_merge`. The lens check is json-rules' `validateRuleInLens` (was
  `checkRuleAgainstLens`), so lens issues carry its codes (`not_in_lens`, …).
- `Row` and `ValidationIssue` / `ValidationResult` are json-rules' own types, re-exported.
  `PredicateOptions` is `CheckOptions` with `context` from `CompileOptions` (a `Row`), so one
  options object serves `check()` and `toPrisma`.
- `eligible` for a single-path action returns that path's `from` predicate unwrapped
  (`{ status: … }`, not `{ OR: [{ status: … }] }`); json-rules 3.0 no longer wraps a one-arm
  OR / AND. An empty action is still `{ OR: [] }` (match-nothing).
- `prepare` installs lefthook only inside a git checkout.

## 0.2.0 — predicates evaluate with json-rules' `check()` options

- `checkTransition`, `checkPath` and `available` take json-rules' own `check()` options —
  `now`, `timeZone`, `weekStart`, `bindings`, `context` — alongside `actor` / `authorize`
  (`TransitionOptions = AuthorizeOptions & PredicateOptions`, where `PredicateOptions` is
  json-rules' `CheckOptions` with `context` a row), and pass them to both sides. Before, the
  kernel called `check()` with no options, so a predicate with a relative date (`{ ago: … }`),
  a `{ bind }` token or a context path threw.
- `eligible(rules, resource, action, options?)` takes the same `PredicateOptions`: bindings are
  resolved into the union of `from` predicates, and `now` / `context` reach `toPrisma`, so the
  set query and the single check agree. A guard `toPrisma` can't express — a `$.` row ref in an
  offset or magnitude — throws rather than return the wrong set.
- json-rules `^2.27.0`: date and aggregate `bind` on `check()`, `offset` on path and bind,
  `{ path }` magnitudes.
- **First consumer:** Zealot platform alert incidents. `autoResolve` reads each incident's
  window off its own rule — `lastBreachedAt before { ago: { seconds: { path:
  '$.platformAlertRule.autoResolveAfterSeconds' } } }` — and is checked per incident under a row
  lock with `checkTransition`.

## 0.1.0 — reference rebac evaluator replaced by a permissions adapter

Breaking: the bundled reference rebac evaluator is removed and replaced by a thin adapter over `@inixiative/permissions` — the production engine, injected rather than re-forked.

- **Removed `src/rebac/`** (the forked evaluator). It had drifted from `@inixiative/permissions` and carried bugs the sibling already fixes: an infinite CPU hang on a string-delegation cycle, spurious cycle detection on id-less records, and crashes on the boolean terminals permissions added.
- **Added `createAuthorize({ schema, ... })`** — bridges permissions' `check` onto the `Authorize` seam; `createAuthorize(options)(resource)` returns an `Authorize` bound to a (map-qualified) resource. permissions owns the evaluation (string delegation with cycle detection, `rel` walks, `{ self }`, abac `{ rule }`, boolean terminals, `any`/`all`, per-row overrides).
- **`validateTransition` returns structured issues instead of throwing** on the malformed input it exists to validate (`permission: true`, a missing `to`, `{ any: 'x' }`), delegating ActionRule validation to permissions' zod `actionRuleSchema`.
- `ActionRule` is re-exported directly from `@inixiative/permissions` (single source of truth, including boolean terminals) — the parity is real, not asserted.
- Deps: `@inixiative/permissions@^0.3.0` (+ `zod` for the schema) and `@inixiative/json-rules@^2.12.1`. The guard/affordance kernel (`checkTransition`, `checkPath`, `merge`) is unchanged.
