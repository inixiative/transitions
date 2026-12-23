import { pathSegments, readOwnPath } from '@inixiative/json-rules';
import {
  cloneDeepWith,
  isBuffer,
  isEqualWith,
  isPlainObject,
  mergeWith,
  omit,
  uniqWith,
} from 'es-toolkit';
import type { Merge, MergeStrategy, Row } from './types';

const UNSAFE_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const ARRAY_INDEX_SEGMENT = /^(?:0|[1-9]\d*)$/;

// why: es-toolkit's cloneDeep turns own "__proto__" keys into prototype mutation and aliases Buffers via subarray().
const cloneDeep = <T>(value: T): T =>
  cloneDeepWith(value, (at) => {
    if (isBuffer(at)) return Buffer.from(at);
    if (isPlainObject(at) && Object.hasOwn(at, '__proto__'))
      return cloneDeep(omit(at as Record<string, unknown>, ['__proto__']));
    return undefined;
  });

const toArray = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

const isDecimal = (value: unknown): value is { equals: (other: unknown) => boolean } =>
  typeof value === 'object' &&
  value !== null &&
  Object.prototype.toString.call(value) === '[object Decimal]' &&
  typeof (value as { equals?: unknown }).equals === 'function';

const isEqualValue = (a: unknown, b: unknown): boolean =>
  isEqualWith(a, b, (x, y) => {
    if (isDecimal(x) && isDecimal(y)) return x.equals(y);
    if (x instanceof Uint8Array && y instanceof Uint8Array)
      return x.byteLength === y.byteLength && x.every((byte, index) => byte === y[index]);
    return undefined;
  });

const writeOwnPath = (record: Row, path: string, value: unknown): void => {
  const segments = pathSegments(path);
  if (!segments.length || segments.some((segment) => UNSAFE_PATH_SEGMENTS.has(segment))) return;
  let current: Record<string, unknown> = record;
  for (let i = 0; i < segments.length - 1; i++) {
    const segment = segments[i];
    const next = Object.hasOwn(current, segment) ? current[segment] : undefined;
    if (next === null || typeof next !== 'object') {
      current[segment] = ARRAY_INDEX_SEGMENT.test(segments[i + 1]) ? [] : {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments[segments.length - 1]] = value;
};

// why: deepMerge replaces arrays wholesale and recurses into plain-tagged class instances without mutating tagged values like Decimal.
const replaceArrays = (target: unknown, source: unknown): unknown => {
  if (Array.isArray(source)) return source;
  if (
    isPlainObject(source) &&
    !isPlainObject(target) &&
    Object.prototype.toString.call(target) === '[object Object]'
  )
    return mergeWith(target as Row, source as Row, replaceArrays);
  return undefined;
};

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
  // clone BOTH inputs: mergeWith assigns nested objects/arrays from `changes` by reference, which
  // would alias the caller's `changes` into the returned record (a mutation footgun for a pure guard).
  if (strategy === 'deepMerge')
    return mergeWith(cloneDeep(record), cloneDeep(changes), replaceArrays);

  // field-scoped array strategies: spread the rest of `changes`, then concat at `path`.
  const { kind, path } = strategy;
  const base = cloneDeep({ ...record, ...changes }) as R;
  const merged = [...toArray(readOwnPath(record, path)), ...toArray(readOwnPath(changes, path))];
  writeOwnPath(
    base as Row,
    path,
    kind === 'appendUnique' ? uniqWith(merged, isEqualValue) : merged,
  );
  return base;
};
