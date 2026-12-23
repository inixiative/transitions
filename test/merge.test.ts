import { describe, expect, test } from 'bun:test';
import type { Transition } from '../index';
import { applyMerge, isSerializable, isSerializableMerge } from '../index';

describe('applyMerge', () => {
  const record = { status: 'pending', tags: ['a'], meta: { x: 1, y: 2 } as Record<string, number> };

  test('spread (default) shallow-overwrites', () => {
    expect(applyMerge(undefined, record, { status: 'approved' })).toEqual({
      ...record,
      status: 'approved',
    });
    expect(applyMerge('spread', record, { status: 'approved' })).toEqual({
      ...record,
      status: 'approved',
    });
  });

  test('spread replaces nested objects wholesale', () => {
    expect(applyMerge('spread', record, { meta: { x: 9 } })).toEqual({
      status: 'pending',
      tags: ['a'],
      meta: { x: 9 },
    });
  });

  test('deepMerge recurses into objects but replaces arrays', () => {
    expect(applyMerge('deepMerge', record, { meta: { x: 9 } })).toEqual({
      status: 'pending',
      tags: ['a'],
      meta: { x: 9, y: 2 },
    });
    expect(applyMerge('deepMerge', record, { tags: ['z'] })).toEqual({
      status: 'pending',
      tags: ['z'],
      meta: { x: 1, y: 2 },
    });
  });

  test('append concatenates at the field path', () => {
    expect(applyMerge({ kind: 'append', path: 'tags' }, record, { tags: ['b', 'a'] })).toEqual({
      status: 'pending',
      tags: ['a', 'b', 'a'],
      meta: { x: 1, y: 2 },
    });
  });

  test('append coerces a non-array incoming value', () => {
    const r = applyMerge({ kind: 'append', path: 'tags' }, record, { tags: 'b' } as never);
    expect(r.tags).toEqual(['a', 'b']);
  });

  test('appendUnique dedupes by deep equality', () => {
    const r = { items: [{ id: 1 }] };
    const out = applyMerge({ kind: 'appendUnique', path: 'items' }, r, {
      items: [{ id: 1 }, { id: 2 }],
    });
    expect(out.items).toEqual([{ id: 1 }, { id: 2 }]);
  });

  test('append at a nested path', () => {
    const r = { box: { items: ['a'] } };
    const out = applyMerge({ kind: 'append', path: 'box.items' }, r, { box: { items: ['b'] } });
    expect(out.box.items).toEqual(['a', 'b']);
  });

  test('append at bracket, quoted, and numeric-index paths preserves siblings and rejects prototype keys', () => {
    const withSections = {
      sections: [{ tags: ['a'], title: 'keep' }, { title: 'second' }],
    };
    const appended = applyMerge({ kind: 'append', path: 'sections[0].tags' }, withSections, {
      sections: [{ tags: ['b'], title: 'keep' }, { title: 'second' }],
    });
    expect(appended).toEqual({
      sections: [{ tags: ['a', 'b'], title: 'keep' }, { title: 'second' }],
    });

    const withQuoted = { meta: { 'a.b': ['x'] } };
    expect(
      applyMerge({ kind: 'append', path: 'meta["a.b"]' }, withQuoted, { meta: { 'a.b': ['y'] } }),
    ).toEqual({ meta: { 'a.b': ['x', 'y'] } });

    expect(applyMerge({ kind: 'append', path: 'a.0.b' }, {}, {})).toEqual({ a: [{ b: [] }] });

    const safe = applyMerge({ kind: 'append', path: '__proto__.polluted' }, {}, {});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(safe).toEqual({});
  });

  test('appendUnique dedupes Decimal-like values and byte arrays', () => {
    const makeDecimal = (v: string) => ({
      [Symbol.toStringTag]: 'Decimal',
      v,
      equals(other: unknown) {
        return typeof other === 'object' && other !== null && (other as { v?: string }).v === v;
      },
    });
    const out = applyMerge(
      { kind: 'appendUnique', path: 'prices' },
      { prices: [makeDecimal('9.99')] },
      { prices: [makeDecimal('9.99'), makeDecimal('10.00')] },
    );
    expect((out.prices as { v: string }[]).map((p) => p.v)).toEqual(['9.99', '10.00']);

    const bytesOut = applyMerge(
      { kind: 'appendUnique', path: 'digests' },
      { digests: [Buffer.from([1, 2, 3])] as Uint8Array[] },
      { digests: [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])] },
    );
    expect((bytesOut.digests as Uint8Array[]).map((b) => [...b])).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
  });

  test('deepMerge preserves sibling fields on nested class instances without mutating the input', () => {
    class Settings {
      constructor(
        public locked: boolean,
        public theme: string,
      ) {}
    }
    const original = new Settings(true, 'light');
    const merged = applyMerge(
      'deepMerge',
      { settings: original },
      { settings: { theme: 'dark' } as unknown as Settings },
    );
    expect(merged.settings.locked).toBe(true);
    expect(merged.settings.theme).toBe('dark');
    expect(original.theme).toBe('light');
  });

  test('deepMerge and append copy Buffer fields without aliasing caller memory', () => {
    const recordBuf = Buffer.from('abc');
    const changesBuf = Buffer.from('xyz');
    const merged = applyMerge(
      'deepMerge',
      { payload: recordBuf, extra: Buffer.from('123') },
      { extra: changesBuf },
    );
    merged.payload[0] = 'z'.charCodeAt(0);
    merged.extra[0] = 'q'.charCodeAt(0);
    expect(recordBuf.toString()).toBe('abc');
    expect(changesBuf.toString()).toBe('xyz');

    const appendBuf = Buffer.from('abc');
    const appended = applyMerge(
      { kind: 'append', path: 'tags' },
      { payload: appendBuf, tags: ['a'] },
      { tags: ['b'] },
    );
    appended.payload[0] = 'z'.charCodeAt(0);
    expect(appendBuf.toString()).toBe('abc');
  });

  test('deepMerge and append strip JSON-parsed __proto__ keys on cloned objects without dropping siblings or injecting prototypes', () => {
    const base = { settings: { locked: true, role: 'viewer' } };
    const changes = JSON.parse(
      '{"settings":{"__proto__":{"role":"admin"},"theme":"dark"}}',
    ) as Record<string, unknown>;
    const merged = applyMerge('deepMerge', base, changes) as {
      settings: Record<string, unknown>;
    };
    expect(merged.settings.locked).toBe(true);
    expect(merged.settings.role).toBe('viewer');
    expect(merged.settings.theme).toBe('dark');

    const appendChanges = JSON.parse('{"__proto__":{"isAdmin":true},"tags":["b"]}') as Record<
      string,
      unknown
    >;
    const appended = applyMerge({ kind: 'append', path: 'tags' }, { tags: ['a'] }, appendChanges);
    expect((appended as Record<string, unknown>).isAdmin).toBeUndefined();
    expect(appended.tags).toEqual(['a', 'b']);
  });

  test('callback merge gets full power', () => {
    const out = applyMerge(
      (rec: { n: number }, ch: { n?: number }) => ({ n: rec.n + (ch.n ?? 0) }),
      { n: 1 },
      { n: 4 },
    );
    expect(out).toEqual({ n: 5 });
  });

  test('does not mutate the input record', () => {
    applyMerge({ kind: 'append', path: 'tags' }, record, { tags: ['b'] });
    expect(record.tags).toEqual(['a']);
  });

  test('deepMerge does not alias the caller changes into the result', () => {
    const changes = { meta: { z: 3 }, tags: ['z'] };
    const out = applyMerge('deepMerge', record, changes);
    // result must not share references with `changes` — mutating the output is a footgun otherwise
    expect(out.meta).not.toBe(changes.meta);
    expect(out.tags).not.toBe(changes.tags);
    (out.tags as string[]).push('mutated');
    expect(changes.tags).toEqual(['z']);
  });
});

describe('serializability', () => {
  test('isSerializableMerge', () => {
    expect(isSerializableMerge(undefined)).toBe(true);
    expect(isSerializableMerge('spread')).toBe(true);
    expect(isSerializableMerge({ kind: 'append', path: 'tags' })).toBe(true);
    expect(isSerializableMerge(() => ({}))).toBe(false);
  });

  test('isSerializable(transition) reflects the merge', () => {
    const base: Transition = {
      from: { predicate: true },
      to: { predicate: true },
    };
    expect(isSerializable(base)).toBe(true);
    expect(isSerializable({ ...base, to: { predicate: true, merge: 'deepMerge' } })).toBe(true);
    expect(isSerializable({ ...base, to: { predicate: true, merge: () => ({}) } })).toBe(false);
  });
});
