# @inixiative/transitions

> One of the [inixiative](https://www.inixiative.com) building blocks. Stop rediscovering what you need to build. See [all the projects](https://github.com/inixiative).

**Stateless, serializable JSON transition guards and affordances on top of `@inixiative/json-rules` and `@inixiative/permissions`.**

One declarative `TransitionMap` validates proposed record updates with structured per-side failure reasons, lists which actions a UI can offer on a record, and compiles the same current-state predicates into Prisma `where` queries so bulk queues select the records whose current state allows the action (permissions and proposed changes are still checked per record). MIT licensed.

## Why one serializable map beats scattered guards

Status-driven workflows usually split transition rules across three copies: imperative `if/else` checks inside API handlers, boolean flags in the UI to enable buttons, and separate database filters for worker queues or admin tables. When a rule changes (adding a minimum approval count or restricting who can move a record out of a sensitive state), those copies drift, and tenants cannot customize lifecycles without a deploy.

Code-centric statechart and actor libraries solve a different problem: they own long-lived runtime state, hierarchical machines, and side-effect execution using JavaScript guard callbacks. Those callbacks cannot be persisted per tenant, validated against a field allowlist, or compiled into a database `WHERE` clause.

`@inixiative/transitions` stays stateless. It does not own state, execute mutations, or run side effects. One JSON `TransitionMap` answers three questions:

| Question | Function | Result |
| --- | --- | --- |
| Can this proposed change happen? | [`checkTransition`](#define-and-check-transitions) | `true`, or a structured failure object saying which side failed and whether legality or authorization denied it. |
| Which actions can this record take right now? | [`available`](#ui-affordances-and-prisma-set-queries) | Action names currently allowed from the record's present state. |
| Which database records are eligible for this action? | [`eligible`](#ui-affordances-and-prisma-set-queries) | A Prisma query plan you resolve into a `where` filter with `@inixiative/json-rules`. |

## Install

```bash
bun add @inixiative/transitions @inixiative/json-rules @inixiative/permissions @inixiative/globals
# or
npm install @inixiative/transitions @inixiative/json-rules @inixiative/permissions @inixiative/globals
```

- **Peer dependencies:** `@inixiative/json-rules` (`^4.15.5`), `@inixiative/permissions` (`^1.4.0`), and optional `typescript` (`>=6.0.0`). Both `@inixiative/json-rules` and `@inixiative/permissions` require `@inixiative/globals` (`^0.1.0`) as a peer dependency.
- **Direct runtime dependency:** `es-toolkit` (`^1.54.0`), installed automatically.

## Define and check transitions

A `TransitionMap` maps a map-qualified `resource` (`db:Document`, matching `@inixiative/permissions`) to named `Action` objects. Each `Action` holds an array of atomic `Transition` edges (`paths`) and an optional UI `label`. Disjunction lives at the action level: `checkTransition` returns `true` on the first passing path.

Each `Transition` splits into two sides: `from` evaluates against the **current** record before changes apply; `to` evaluates against the **merged** record produced by applying `changes` through `to.merge` (shallow spread by default). Each side carries a required `@inixiative/json-rules` `predicate`, an optional `@inixiative/permissions` `ActionRule` (`permission`, absent means open), and optional Prisma-include-shaped `requires` metadata (ignored by the kernel so it never imports Prisma; callers load needed relations before evaluating).

```ts
import { Operator } from '@inixiative/json-rules';
import { checkTransition, describe, type TransitionMap } from '@inixiative/transitions';

const documentRules: TransitionMap = {
  'db:Document': {
    submit: {
      label: 'Submit for review',
      paths: [
        {
          from: {
            predicate: { field: 'status', operator: Operator.equals, value: 'draft' },
            permission: { rel: 'author', action: 'operate' },
          },
          to: { predicate: { field: 'status', operator: Operator.equals, value: 'in_review' } },
        },
      ],
    },
    publish: {
      label: 'Publish',
      paths: [
        {
          from: {
            predicate: {
              all: [
                { field: 'status', operator: Operator.equals, value: 'in_review' },
                { field: 'approvals', operator: Operator.greaterThanEquals, path: 'requiredApprovals' },
              ],
            },
            permission: 'publish',
          },
          to: { predicate: { field: 'status', operator: Operator.equals, value: 'published' } },
        },
      ],
    },
    archive: {
      label: 'Archive',
      paths: [
        {
          from: { predicate: { field: 'status', operator: Operator.equals, value: 'draft' } },
          to: { predicate: { field: 'status', operator: Operator.equals, value: 'archived' } },
        },
        {
          from: { predicate: { field: 'status', operator: Operator.equals, value: 'published' } },
          to: { predicate: { field: 'status', operator: Operator.equals, value: 'archived' } },
        },
      ],
    },
  },
};

const doc = {
  id: 'doc-1',
  status: 'in_review',
  approvals: 2,
  requiredApprovals: 2,
  authorId: 'u-alice',
  author: { id: 'u-alice' },
};

// Legality-only check (omit `authorize` to check predicates without authorization):
checkTransition(documentRules, 'db:Document', 'publish', doc, { status: 'published' });
// true

const denied = checkTransition(
  documentRules,
  'db:Document',
  'publish',
  { ...doc, approvals: 1 },
  { status: 'published' },
);
// { paths: [{ from: { predicate: 'approvals must be greater than or equal to 2' } }] }

if (denied !== true) {
  describe(denied);
  // 'from: approvals must be greater than or equal to 2'
}
```

- `path: 'requiredApprovals'` compares `approvals` against the `requiredApprovals` column on the same record.
- `permission: { rel: 'author', action: 'operate' }` delegates across the `author` relation; `permission: 'publish'` delegates to the `'publish'` action in your `@inixiative/permissions` schema. Both permission rules are skipped in this block because no `authorize` callback is passed (`operate` on a user passes when the acting user's `id` matches that user's `id`; `publish` passes when the acting user's role is `editor` or `compliance`).
- `checkTransition` returns `true` or a structured `Reason` (`{ paths: PathReason[] }`), reporting `from` and `to` failures separately (`{ predicate?: string; permission?: string }`) without stopping at the first failure on an edge.
- Map `Reason` to HTTP status codes in your route handler: a candidate path that fails only on `permission` is a `403`; a `predicate` failure is a `409`. Calling `checkTransition` with an unregistered resource or action throws an `Error`.
- `checkPath(transition, record, changes, options)` is the single-edge kernel underneath `checkTransition`, returning `true | PathReason`.

## Per-side authorization with `@inixiative/permissions`

The transition kernel never imports an authorization evaluator. You inject an `authorize` callback matching `(rule: ActionRule, record: Row, actor: Actor) => boolean`.

`makeAuthorize` bridges `@inixiative/permissions`' `makeRebacCheck` onto that seam for one map-qualified resource. It grants nothing from role or entitlement grants (for those, see the `permix` example below): every decision comes from the `permission` rule, the schema rules it delegates into, and the rows `bridgeDataOf` supplies (with an optional `isSuperadmin` bypass). If a string rule such as `'publish'` delegates back to itself through other string rules, the check denies instead of looping.

`documentFieldMap` is the field map (`SchemaMap['fieldMaps'][string]`) that `bunx --package @inixiative/field-map field-map generate --client src/generated/client --out src/generated/prismaMap.gen.ts --export documentFieldMap` writes from your generated Prisma client (run after `prisma generate`); it is written inline below so the example runs without a build step.

```ts
import { ruleFieldEqualsPath, type SchemaMap } from '@inixiative/permissions';
import { makeAuthorize } from '@inixiative/transitions';

type ActingUser = { id: string; role: 'author' | 'editor' | 'compliance'; isSuperadmin?: boolean };

const documentFieldMap: SchemaMap['fieldMaps'][string] = {
  models: {
    Document: {
      fields: {
        id: { kind: 'scalar', type: 'String', isId: true },
        status: { kind: 'scalar', type: 'String' },
        classification: { kind: 'scalar', type: 'String' },
        approvals: { kind: 'scalar', type: 'Int' },
        requiredApprovals: { kind: 'scalar', type: 'Int' },
        authorId: { kind: 'scalar', type: 'String' },
        author: { kind: 'object', type: 'User', isList: false, fromFields: ['authorId'], toFields: ['id'] },
      },
    },
    User: { fields: { id: { kind: 'scalar', type: 'String', isId: true } } },
  },
};

const schemaMap: SchemaMap = {
  fieldMaps: {
    db: documentFieldMap,
    actor: {
      models: {
        User: { fields: { id: { kind: 'scalar', type: 'String', isId: true }, role: { kind: 'scalar', type: 'String' } } },
      },
    },
  },
  bridges: [{ endpoints: [{ fieldMap: 'db' }, { fieldMap: 'actor', model: 'User' }], cardinality: 'oneToOne' }],
  permissions: {
    'db:User': { actions: { operate: ruleFieldEqualsPath('id', 'actor:User.id') } },
    'db:Document': {
      actions: {
        publish: {
          any: [
            { rule: { field: 'actor:User.role', operator: Operator.equals, value: 'editor' } },
            { rule: { field: 'actor:User.role', operator: Operator.equals, value: 'compliance' } },
          ],
        },
      },
    },
  },
};

const authorize = makeAuthorize<string, ActingUser>({
  schemaMap,
  isSuperadmin: (user) => user.isSuperadmin === true,
  bridgeDataOf: (_record, user) => ({ 'actor:User': [user] }),
})('db:Document');

const alice: ActingUser = { id: 'u-alice', role: 'author' };
const bob: ActingUser = { id: 'u-bob', role: 'editor' };

checkTransition(documentRules, 'db:Document', 'publish', doc, { status: 'published' }, { actor: alice, authorize });
// { paths: [{ from: { permission: 'not authorized' } }] }

checkTransition(documentRules, 'db:Document', 'publish', doc, { status: 'published' }, { actor: bob, authorize });
// true

const draftDoc = { ...doc, status: 'draft' };
checkTransition(documentRules, 'db:Document', 'submit', draftDoc, { status: 'in_review' }, { actor: alice, authorize });
// true (Alice matches `draftDoc.author.id` through `{ rel: 'author', action: 'operate' }`)
```

- `documentFieldMap` and `fieldMaps.actor`: `kind: 'scalar'` marks a column, `isId: true` marks a model's primary key, `kind: 'object'` marks a relation whose `type` names the target model (`'User'`), `isList: false` marks `author` as to-one, and `fromFields: ['authorId'], toFields: ['id']` joins `Document.authorId` to `User.id` so `{ rel: 'author' }` can walk to `author`. `fieldMaps.actor` describes the acting-user row supplied per check rather than a database table.
- `{ rule }` and `any`/`all`: inside a permissions schema, `{ rule }` runs a `@inixiative/json-rules` condition against the record plus the supplied `actor:User` row; `any` and `all` combine permission rules with OR and AND.
- `'db:User'.operate`: `ruleFieldEqualsPath('id', 'actor:User.id')` builds `{ rule: { all: [{ field: 'id', operator: 'exists' }, { field: 'id', operator: 'equals', path: 'actor:User.id' }] } }`. The `submit` action's `{ rel: 'author', action: 'operate' }` permission walks from the document to `author` and runs that rule there.
- `makeAuthorize<string, ActingUser>`: the first type argument is the resource-key string type (`R`), and the second (`A`) is the actor type passed into `bridgeDataOf` and `isSuperadmin`.
- `bridges`: declares a supplied bridge from every `db` model to `actor:User`, letting rules read `actor:User.id` and `actor:User.role`; `cardinality: 'oneToOne'` tells the evaluator each document check receives one acting user row.
- `bridgeDataOf`: supplies the acting user row to each check. Without it, any rule reading `actor:User` denies.
- `isSuperadmin`: optional actor check evaluated before any rule.

To evaluate per-request role grants or anchored entitlements stored in a `@inixiative/permissions` `permix` object (`createPermissions()`), pass a custom `Authorize` callback closing over `makeRebacCheck(schemaMap)` instead of `makeAuthorize`:

```ts
import { createPermissions, makeRebacCheck } from '@inixiative/permissions';
import type { Authorize } from '@inixiative/transitions';

const rebacCheck = makeRebacCheck(schemaMap);
const alicePermix = createPermissions();
await alicePermix.setup([{ resource: 'db:Document', id: 'doc-1', actions: { publish: true } }]);

const authorizeWithPermix: Authorize = (rule, record, actor) =>
  rebacCheck(alicePermix, { resource: 'db:Document', record, bridgeData: { 'actor:User': [actor as ActingUser] } }, rule);

checkTransition(documentRules, 'db:Document', 'publish', doc, { status: 'published' }, {
  actor: alice,
  authorize: authorizeWithPermix,
});
// true (Alice holds a direct `publish` grant on `doc-1` even though her role is `author`)
```

- Each `setup` entry grants `actions` on the row matching `resource` and `id`. The second argument to `rebacCheck` is a `@inixiative/permissions` `Subject`: `resource` and `record` identify the target row, and `bridgeData` carries the same `map:Model` row map that `bridgeDataOf` returns. Construct `authorizeWithPermix` per request from that request's `permix` instance.

### Current vs. merged permission asymmetry

Because `from.permission` runs on the current record and `to.permission` runs on the merged record, you can gate leaving a sensitive state separately from entering the target state. Here, only `compliance` may move a document out of `classification: 'restricted'`; evaluating `from.permission` on the merged record (`classification: 'public'`) would wrongly deny Carol:

```ts
import { checkPath, type Transition } from '@inixiative/transitions';

const declassify: Transition = {
  from: {
    predicate: { field: 'classification', operator: Operator.equals, value: 'restricted' },
    permission: {
      rule: {
        all: [
          { field: 'classification', operator: Operator.equals, value: 'restricted' },
          { field: 'actor:User.role', operator: Operator.equals, value: 'compliance' },
        ],
      },
    },
  },
  to: {
    predicate: { field: 'classification', operator: Operator.equals, value: 'public' },
    permission: 'publish',
  },
};

const carol: ActingUser = { id: 'u-carol', role: 'compliance' };
const restrictedDoc = { ...doc, classification: 'restricted' };

checkPath(declassify, restrictedDoc, { classification: 'public' }, { actor: bob, authorize });
// { from: { permission: 'not authorized' } }

checkPath(declassify, restrictedDoc, { classification: 'public' }, { actor: carol, authorize });
// true
```

## UI affordances and Prisma set queries

`available` checks every registered action on a resource against the current record's `from` side (`from.predicate` and `from.permission`) and returns offerable action names. `to` predicates and permissions require proposed changes, so they defer to `checkTransition`.

`eligible` compiles the union (`any`) of an action's `from` predicates through `@inixiative/json-rules`' `toPrisma`, returning a `ToPrismaResult` plan. Pass that plan and your generated `PrismaClient` instance (`prisma`) to `executePrismaPlan` to resolve column references and multi-step `groupBy` counts into a Prisma `where` object:

```ts
import { executePrismaPlan } from '@inixiative/json-rules';
import { available, eligible } from '@inixiative/transitions';

available(documentRules, 'db:Document', doc, { actor: bob, authorize });
// ['publish']

available(documentRules, 'db:Document', draftDoc, { actor: alice, authorize });
// ['submit', 'archive']

// Multi-path action compiles to an OR filter (no schema needed for literal comparisons):
const archivePlan = eligible(documentRules, 'db:Document', 'archive');
// { steps: [{ operation: 'where', where: { OR: [{ status: { equals: 'draft' } }, { status: { equals: 'published' } }] } }] }

// Column-to-column comparison (`approvals >= requiredApprovals`) requires `{ map, model }` or `{ lens }`:
const publishPlan = eligible(documentRules, 'db:Document', 'publish', {
  map: documentFieldMap,
  model: 'Document',
});
// Stubbed here so this snippet runs standalone; pass your generated PrismaClient in production:
const prisma = { document: { fields: { requiredApprovals: { column: 'requiredApprovals' } } } };
const publishWhere = await executePrismaPlan(publishPlan, prisma);
// { AND: [{ status: { equals: 'in_review' } }, { approvals: { gte: prisma.document.fields.requiredApprovals } }] }
```

- Single-path actions unwrap the single-arm `OR` automatically; empty actions produce `{ OR: [] }`.
- Calling `eligible` on a column-to-column comparison or relation count without `{ map, model }`, `{ map: { maps }, mapName, model }` (for a multi-map set keyed by prefix), or `{ lens }` throws instead of returning a wrong filter.

### Time-based guards with `now` and `bindings`

`checkTransition`, `checkPath`, `available`, and `eligible` accept `@inixiative/json-rules`' `CheckOptions` (including `now`, `timeZone`, and `bindings`). `eligible` substitutes `bindings` before compiling with `now`:

```ts
import { DateOperator } from '@inixiative/json-rules';

const autoArchiveRules: TransitionMap = {
  'db:Document': {
    expireDraft: {
      paths: [
        {
          from: {
            predicate: {
              all: [
                { field: 'status', operator: Operator.equals, value: 'draft' },
                { field: 'updatedAt', dateOperator: DateOperator.before, bind: 'staleCutoff' },
              ],
            },
          },
          to: { predicate: { field: 'status', operator: Operator.equals, value: 'archived' } },
        },
      ],
    },
  },
};

const evalOptions = {
  now: new Date('2026-12-21T12:00:00Z'),
  bindings: { staleCutoff: { ago: { days: 30 } } },
};
const staleDraft = { ...draftDoc, updatedAt: new Date('2026-11-01T00:00:00Z') };

checkTransition(autoArchiveRules, 'db:Document', 'expireDraft', staleDraft, { status: 'archived' }, evalOptions);
// true

eligible(autoArchiveRules, 'db:Document', 'expireDraft', evalOptions);
// { steps: [{ operation: 'where', where: { AND: [{ status: { equals: 'draft' } }, { updatedAt: { lt: new Date('2026-11-21T12:00:00.000Z') } }] } }] }
```

- `dateOperator: DateOperator.before` compares `updatedAt` against a timestamp; `bind: 'staleCutoff'` reads that comparison value from `bindings.staleCutoff`; `{ ago: { days: 30 } }` resolves relative to `now` (`2026-11-21T12:00:00.000Z`).
- A guard can also read its window from a column on the record: `{ field: 'updatedAt', dateOperator: DateOperator.before, value: { ago: { seconds: { path: '$.staleAfterSeconds' } } } }`. Inside a nested value expression, the `$.` prefix reads a field off the root record (unlike a top-level leaf `path`, which already targets the record). `checkTransition` and `available` evaluate that per record; `eligible` throws because Prisma `where` cannot perform date arithmetic on a column.

## Merge strategies and serializability

`to.merge` computes the resulting record before `to.predicate` and `to.permission` run. Keyword strategies are JSON-serializable; callback merges `(record, changes) => next` give code callers arbitrary transforms without serializability.

- `'spread'` (default): shallow overwrite (`{ ...record, ...changes }`).
- `'deepMerge'`: recursive object merge without mutating or aliasing `record` or `changes`; arrays are replaced wholesale.
- `{ kind: 'append', path }`: spreads other fields from `changes`, then concatenates `changes` at `path` onto `record` at `path`.
- `{ kind: 'appendUnique', path }`: same as `append`, deduplicating elements by deep equality.

```ts
import { applyMerge, isSerializable, isSerializableMerge } from '@inixiative/transitions';

const tagOnPublish: Transition = {
  from: { predicate: { field: 'status', operator: Operator.equals, value: 'in_review' } },
  to: {
    predicate: {
      all: [
        { field: 'status', operator: Operator.equals, value: 'published' },
        { field: 'tags', operator: Operator.contains, value: 'published' },
      ],
    },
    merge: { kind: 'appendUnique', path: 'tags' },
  },
};

const taggedDoc = { ...doc, tags: ['guide'] };
applyMerge(tagOnPublish.to.merge, taggedDoc, { status: 'published', tags: ['published'] });
// { ...taggedDoc, status: 'published', tags: ['guide', 'published'] }

checkPath(tagOnPublish, taggedDoc, { status: 'published', tags: ['published'] }); // true
isSerializable(tagOnPublish); // true
isSerializableMerge((record, changes) => ({ ...record, ...changes })); // false
```

## Validating tenant-authored transitions on save

Before persisting a tenant-edited transition, call `validateTransition(transition, options)`. It returns `@inixiative/json-rules`' `ValidationResult` (`{ ok: boolean, errors: { path, message, code }[] }`) with structured issues for missing sides, invalid predicates, invalid permissions, bad `requires`, and invalid merge strategies:

```ts
import { createLens } from '@inixiative/json-rules';
import { validateTransition } from '@inixiative/transitions';

const documentLens = createLens({ maps: { db: documentFieldMap }, mapName: 'db', model: 'Document' });

const tenantDraft: Transition = {
  from: {
    predicate: { field: 'author.id', operator: Operator.equals, value: 'u-alice' },
    permission: { rule: { field: 'status', operator: Operator.notEquals, value: 'archived' } },
  },
  to: {
    predicate: { field: 'status', operator: Operator.equals, value: 'published' },
    merge: (record, changes) => ({ ...record, ...changes }),
  },
};

validateTransition(tenantDraft, {
  predicateLens: documentLens,
  permission: { schemaMap, resource: 'db:Document' },
  requireSerializable: true,
});
// {
//   ok: false,
//   errors: [
//     { path: 'from.predicate.author.id', code: 'not_in_lens', message: "'author' is a relation the lens does not turn on (turn it on with `relations`)" },
//     { path: 'from.permission.rule', code: 'invalid_permission', message: 'notEquals can hold on a missing value' },
//     { path: 'to.merge', message: 'callback merge is not serializable; use a keyword strategy', code: 'unserializable_merge' },
//   ],
// }
```

- `createLens({ maps: { db: documentFieldMap }, mapName: 'db', model: 'Document' })`: `maps` registers each field map under its prefix (`db`), `mapName: 'db'` picks the default map for bare predicate fields, and `model: 'Document'` sets the root model. A base `Lens` allows only scalar fields on the root model; a to-one relation such as `author` stays off until turned on in a `LensNarrowing` (`{ parent: documentLens, root: { relations: { author: {} } } }`), so `author.id` is refused here.
- `validateRule` always checks each predicate's shape; `predicateLens` adds `@inixiative/json-rules`' `validateRuleInLens`, blocking unknown columns, disabled relations, and paths past to-many relations (`not_in_lens`).
- `permission`: runs `@inixiative/permissions`' `validateActionRule` on both sides, rejecting negated `{ rule }` leaves and reads outside the resource's permission lens (`invalid_permission`). Without `permission`, `validateActionRule` still checks rule shape and positivity.
- `requireSerializable`: rejects callback merges with `unserializable_merge`.
- Package issue codes: `missing_side`, `missing_predicate`, `invalid_permission`, `invalid_requires`, `invalid_merge`, `unserializable_merge`. Predicate and lens issues keep `@inixiative/json-rules`' codes.

## API reference

Every value and type exported from `@inixiative/transitions`:

| Export | Kind | Purpose |
| --- | --- | --- |
| `checkTransition` | function | Check an action's candidate paths in order; returns `true` or `Reason`. |
| `checkPath` | function | Single-edge kernel; returns `true` or `PathReason`. |
| `describe` | function | Format a `Reason` into a human-readable string for logs or API errors. |
| `available` | function | Return action names whose `from` predicate and `from` permission pass on `record`. |
| `eligible` | function | Compile an action's `from` predicates into a `@inixiative/json-rules` Prisma plan (`ToPrismaResult`). |
| `makeAuthorize` | function | Build an `Authorize` callback backed by `@inixiative/permissions`' `makeRebacCheck`. |
| `applyMerge` | function | Apply a keyword `MergeStrategy` (without mutating inputs) or a custom callback to `(record, changes)`. |
| `isSerializable` | function | Return `true` if a `Transition` can be persisted as JSON (no callback merge). |
| `isSerializableMerge` | function | Return `true` if a `Merge` is absent or a keyword strategy. |
| `validateTransition` | function | Validate predicates, lens scope, permissions, `requires`, and merge strategy; returns `ValidationResult`. |
| `TransitionMap`, `Action`, `Transition`, `Side`, `ToSide` | types | Core data shapes for resources, actions, edges, and `from`/`to` sides. |
| `Merge`, `MergeStrategy`, `Include` | types | Merge strategies/callbacks and Prisma-include-shaped `requires` metadata. |
| `CheckResult`, `Reason`, `PathReason`, `SideReason` | types | Structured failure types returned by `checkTransition` and `checkPath`. |
| `Actor`, `Authorize`, `ActionRule`, `Row` | types | Authorization seam types (`ActionRule` from `@inixiative/permissions`; `Row` from `@inixiative/json-rules`). |
| `AuthorizeOptions`, `PredicateOptions`, `TransitionOptions`, `EligibleOptions` | types | Call options for checks, affordances, and `eligible` compilation. |
| `PermissionsAuthorizeOptions` | type | Options for `makeAuthorize` (`schemaMap`, `isSuperadmin`, `bridgeDataOf`). |
| `ValidateOptions`, `ValidationIssue`, `ValidationResult` | types | Authoring validation options (`ValidateOptions` from this package; `ValidationIssue`, `ValidationResult` re-exported from `@inixiative/json-rules`). |

## How it composes and scope boundaries

[`@inixiative/field-map`](https://github.com/inixiative/field-map) generates `documentFieldMap` from your generated Prisma client. [`@inixiative/json-rules`](https://github.com/inixiative/json-rules) uses it to compile `eligible` into `publishWhere` and to validate tenant edits through `documentLens`. [`@inixiative/permissions`](https://github.com/inixiative/permissions) evaluates `schemaMap` inside `authorize`. `@inixiative/transitions` combines those pieces into `documentRules`, so your API route returns `403` or `409` from `Reason`, your UI renders action buttons from `available`, and your worker queries `publishWhere`.

- **Side effects stay in your service layer:** write the merged update and fire events or webhooks only after `checkTransition` returns `true`.
- **No reachability analysis:** `validateTransition` checks each transition on its own (syntax, lens scope, permission validity, serializability). It does not check whether a sequence of actions can reach a given state.

**Footprint (`v0.11.0`):** 559 lines (23 KB) of production TypeScript across `index.ts` and 8 files in `src/`; 1,321 lines (47 KB) across 8 test files (91 tests, 161 assertions).

## Contributing

Contributions are welcome. Read the [contributing guide](https://github.com/inixiative/.github/blob/main/CONTRIBUTING.md) before you open a pull request. Aron Greenspan and the inixiative project own inixiative. You keep ownership of what you contribute and give them full rights to use it under the contributor agreement.

## License

MIT
