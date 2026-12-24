import { isEqualValue, pathSegments, readOwnPath } from '@inixiative/json-rules';
import { cloneDeep, isPlainObject, mergeWith, uniqWith } from 'es-toolkit';
import type { Merge, MergeStrategy, Row } from './types';

const toArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

// Plain objects merge key by key; an array or any other value replaces the one before it.
const copyValue = (_target: unknown, source: unknown): unknown => {
  if (isPlainObject(source)) return undefined;
  return Array.isArray(source) ? mergeWith([], source, copyValue) : cloneDeep(source);
};

/** Merge rows left to right into a new one that shares nothing with them. */
const deepMerge = (...rows: Row[]): Row =>
  rows.reduce<Row>((merged, row) => mergeWith(merged, row, copyValue), {});

/** A transition is persistable iff its merge is absent or a keyword strategy (callbacks are not). */
export const isSerializableMerge = (merge?: Merge): boolean => typeof merge !== 'function';

/**
 * Produce the resulting record from a current record + proposed changes.
 *
 * - `spread` (default) — shallow overwrite (`{ ...record, ...changes }`)
 * - `deepMerge` — recursive object merge, arrays replaced
 * - `{ kind: 'append', path }` — concat `changes[path]` onto `record[path]`
 * - `{ kind: 'appendUnique', path }` — append + dedupe (deep equality)
 * - a callback — full power, not serializable
 */
export const applyMerge = <R extends Row>(
  merge: Merge<R> | undefined,
  record: R,
  changes: Partial<R> = {},
): R => {
  if (typeof merge === 'function') return merge(record, changes);

  const strategy: MergeStrategy = merge ?? 'spread';

  if (strategy === 'spread') return { ...record, ...changes };
  if (strategy === 'deepMerge') return deepMerge(record, changes) as R;

  // field-scoped array strategies: spread the rest of `changes`, then concat at `path`.
  const { kind, path } = strategy;
  const appended = [...toArray(readOwnPath(record, path)), ...toArray(readOwnPath(changes, path))];
  const atPath = pathSegments(path).reduceRight<unknown>(
    (value, key) => ({ [key]: value }),
    kind === 'appendUnique' ? uniqWith(appended, isEqualValue) : appended,
  );
  return deepMerge({ ...record, ...changes }, atPath as Row) as R;
};
