import { describe, expect, test } from 'bun:test';
import {
  createLens,
  type LensFieldMap,
  type LensNarrowing,
  Operator,
} from '@inixiative/json-rules';
import type { SchemaMap } from '@inixiative/permissions';
import type { Transition } from '../index';
import { validateTransition } from '../index';

const valid: Transition = {
  from: {
    predicate: { field: 'status', operator: Operator.equals, value: 'pending' },
    permission: { all: ['resolve', { rel: 'user', action: 'resolve' }] },
  },
  to: {
    predicate: { field: 'status', operator: Operator.equals, value: 'approved' },
    merge: 'spread',
  },
};

describe('validateTransition', () => {
  test('accepts a well-formed transition', () => {
    expect(validateTransition(valid)).toEqual({ ok: true, errors: [] });
  });

  test('flags an invalid predicate (delegates to json-rules)', () => {
    const t: Transition = {
      from: { predicate: { field: 'status', operator: 'wat' as never, value: 1 } },
      to: { predicate: true },
    };
    const result = validateTransition(t);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.path.startsWith('from.predicate'))).toBe(true);
  });

  test('flags an unknown merge strategy', () => {
    const t: Transition = {
      from: { predicate: true },
      to: { predicate: true, merge: 'smush' as never },
    };
    expect(validateTransition(t).errors).toContainEqual({
      path: 'to.merge',
      message: 'unknown merge strategy "smush"',
      code: 'invalid_merge',
    });
  });

  test('flags an array merge kind missing its path', () => {
    const t: Transition = {
      from: { predicate: true },
      to: { predicate: true, merge: { kind: 'append' } as never },
    };
    expect(validateTransition(t).errors).toContainEqual({
      path: 'to.merge',
      message: 'merge "append" requires a `path`',
      code: 'invalid_merge',
    });
  });

  test('flags null, primitive, array, or non-string-path merge values without throwing', () => {
    for (const bad of [null, 123, []]) {
      const t: Transition = {
        from: { predicate: true },
        to: { predicate: true, merge: bad as never },
      };
      expect(() => validateTransition(t)).not.toThrow();
      expect(validateTransition(t).errors).toContainEqual({
        path: 'to.merge',
        message: 'merge must be a strategy name, array merge object, or function',
        code: 'invalid_merge',
      });
    }
    const nonStringPath: Transition = {
      from: { predicate: true },
      to: { predicate: true, merge: { kind: 'append', path: 42 } as never },
    };
    expect(validateTransition(nonStringPath).errors).toContainEqual({
      path: 'to.merge',
      message: 'merge "append" requires a `path`',
      code: 'invalid_merge',
    });
    for (const badKind of [{ toString: null }, Symbol('x'), null, 42]) {
      const t: Transition = {
        from: { predicate: true },
        to: { predicate: true, merge: { kind: badKind, path: 'tags' } as never },
      };
      expect(() => validateTransition(t)).not.toThrow();
      expect(validateTransition(t).errors).toContainEqual({
        path: 'to.merge',
        message: 'merge `kind` must be a string',
        code: 'invalid_merge',
      });
    }
  });

  test('flags a malformed permission rule (rel-rule missing its action)', () => {
    const t: Transition = {
      from: { predicate: true, permission: { rel: 'org' } as never },
      to: { predicate: true },
    };
    const result = validateTransition(t);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.path === 'from.permission')).toBe(true);
  });

  test('flags an unrecognized ActionRule shape', () => {
    const t: Transition = {
      from: { predicate: true, permission: { bogus: true } as never },
      to: { predicate: true },
    };
    expect(validateTransition(t).errors).toContainEqual({
      path: 'from.permission',
      message: 'not an action rule',
      code: 'invalid_permission',
    });
  });

  test('with where it is judged, a permission that reads outside its lens is flagged', () => {
    const schemaMap: SchemaMap = {
      fieldMaps: {
        db: { models: { Doc: { fields: { status: { kind: 'scalar', type: 'String' } } } } },
      },
      permissions: {},
    };
    const reading = (field: string): Transition => ({
      from: {
        predicate: true,
        permission: { rule: { field, operator: Operator.equals, value: 'open' } },
      },
      to: { predicate: true },
    });
    const permission = { schemaMap, resource: 'db:Doc' };
    expect(validateTransition(reading('status'), { permission }).ok).toBe(true);
    expect(validateTransition(reading('noSuchColumn')).ok).toBe(true);
    const result = validateTransition(reading('noSuchColumn'), { permission });
    expect(result.ok).toBe(false);
    expect(result.errors.every((e) => e.path.startsWith('from.permission'))).toBe(true);
    expect(result.errors.every((e) => e.code === 'invalid_permission')).toBe(true);
  });

  test('a permission { rule } is positive: a negation is flagged', () => {
    const t: Transition = {
      from: {
        predicate: true,
        permission: { rule: { field: 'status', operator: Operator.notEquals, value: 'blocked' } },
      },
      to: { predicate: true },
    };
    const result = validateTransition(t);
    expect(result.ok).toBe(false);
    expect(result.errors.every((e) => e.path.startsWith('from.permission'))).toBe(true);
  });

  // --- structured issues instead of raw TypeErrors on malformed input ---

  test('a boolean-terminal permission (`true`) is legal (permissions 0.3.0) — no throw, valid', () => {
    const t: Transition = {
      from: { predicate: true, permission: true },
      to: { predicate: true, permission: false },
    };
    expect(() => validateTransition(t)).not.toThrow();
    expect(validateTransition(t)).toEqual({ ok: true, errors: [] });
  });

  test('a missing `to` side yields a structured issue, not a thrown TypeError', () => {
    const t = { from: { predicate: true } } as unknown as Transition;
    let result: ReturnType<typeof validateTransition> | undefined;
    expect(() => {
      result = validateTransition(t);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    expect(result?.errors.some((e) => e.path === 'to')).toBe(true);
  });

  test('a malformed combinator (`{ any: "x" }`) yields a structured issue, not a thrown TypeError', () => {
    const t: Transition = {
      from: { predicate: true, permission: { any: 'x' } as never },
      to: { predicate: true },
    };
    let result: ReturnType<typeof validateTransition> | undefined;
    expect(() => {
      result = validateTransition(t);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    expect(result?.errors.some((e) => e.path === 'from.permission')).toBe(true);
  });

  test('requireSerializable rejects a callback merge', () => {
    const t: Transition = { from: { predicate: true }, to: { predicate: true, merge: () => ({}) } };
    expect(validateTransition(t).ok).toBe(true); // callbacks are valid...
    expect(validateTransition(t, { requireSerializable: true }).errors).toContainEqual({
      path: 'to.merge',
      message: 'callback merge is not serializable; use a keyword strategy',
      code: 'unserializable_merge',
    });
  });

  test('flags a non-object `requires`', () => {
    const t: Transition = {
      from: { predicate: true, requires: 'nope' as never },
      to: { predicate: true },
    };
    expect(validateTransition(t).errors).toContainEqual({
      path: 'from.requires',
      message: '`requires` must be a Prisma-include-shaped object',
      code: 'invalid_requires',
    });
  });

  describe('with a lens', () => {
    const map: LensFieldMap = {
      models: {
        Review: {
          fields: {
            id: { kind: 'scalar', type: 'String' },
            status: { kind: 'scalar', type: 'String' },
            votes: { kind: 'object', type: 'Vote', isList: true },
          },
        },
        Vote: {
          fields: {
            id: { kind: 'scalar', type: 'String' },
            approved: { kind: 'scalar', type: 'Boolean' },
          },
        },
      },
    };
    const lens: LensNarrowing = {
      parent: createLens({ maps: { prisma: map }, mapName: 'prisma', model: 'Review' }),
      root: { relations: { votes: {} } },
    };
    const fromPredicate = (predicate: Transition['from']['predicate']): Transition => ({
      from: { predicate },
      to: { predicate: true },
    });

    test('flags a predicate path past a to-many relation (json-rules 4 lens gate)', () => {
      const result = validateTransition(
        fromPredicate({ field: 'votes.approved', operator: Operator.equals, value: true }),
        { predicateLens: lens },
      );
      expect(result).toEqual({
        ok: false,
        errors: [
          {
            path: 'from.predicate.votes.approved',
            code: 'not_in_lens',
            message:
              "'votes.approved' reads through the to-many relation 'votes'; compare its rows with an arrayOperator rule on 'votes'.",
          },
        ],
      });
    });

    test('accepts the same comparison under an array rule on the relation', () => {
      const result = validateTransition(
        fromPredicate({
          field: 'votes',
          arrayOperator: 'any',
          condition: { field: 'approved', operator: Operator.equals, value: true },
        }),
        { predicateLens: lens },
      );
      expect(result).toEqual({ ok: true, errors: [] });
    });
  });
});
