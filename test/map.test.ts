import { describe, expect, it } from 'vitest';
import { assertValidMap, createMap, mergeMaps, redact, RedactoError } from '../src/index.js';

describe('map', () => {
  it('survives JSON serialisation', () => {
    const { map } = redact('jane@acme.io', { strategy: 'fake' });
    expect(JSON.parse(JSON.stringify(map))).toEqual(map);
  });

  it('createMap returns an empty, valid map', () => {
    expect(createMap()).toEqual({ version: 1, entries: [] });
    expect(() => assertValidMap(createMap())).not.toThrow();
  });

  it.each([
    [null, /expected an object/],
    ['map', /expected an object/],
    [{ entries: [] }, /unsupported version undefined/],
    [{ version: 1 }, /"entries" must be an array/],
    [{ version: 1, entries: [null] }, /entries\[0\]/],
    [{ version: 1, entries: [{ replacement: '', original: 'a', type: 'A' }] }, /entries\[0\]/],
    [{ version: 1, entries: [{ replacement: 'x', original: 1, type: 'A' }] }, /entries\[0\]/],
  ])('rejects %j', (value, message) => {
    expect(() => assertValidMap(value)).toThrow(message);
    expect(() => assertValidMap(value)).toThrow(RedactoError);
  });
});

describe('mergeMaps', () => {
  const a = redact('jane@acme.io').map;

  it('combines entries and drops duplicates', () => {
    const b = redact('10.0.0.1').map;
    expect(mergeMaps(a, b, a).entries).toEqual([...a.entries, ...b.entries]);
    expect(mergeMaps()).toEqual(createMap());
  });

  it('does not alias the inputs', () => {
    const merged = mergeMaps(a);
    merged.entries[0]!.original = 'changed';
    expect(a.entries[0]!.original).toBe('jane@acme.io');
  });

  it('refuses maps that disagree about a replacement', () => {
    const other = redact('joe@acme.io').map;
    expect(() => mergeMaps(a, other)).toThrow(/stands for two different values/);
  });
});
