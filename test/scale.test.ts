import { describe, expect, it } from 'vitest';
import { createRedactor, defaultDetectors, detect, redact, restore } from '../src/index.js';

/** Runs `task` and fails when it takes implausibly long for linear-time code. */
function quickly<T>(task: () => T, limitMs = 5000): T {
  const start = performance.now();
  const result = task();
  expect(performance.now() - start).toBeLessThan(limitMs);
  return result;
}

describe('scale', () => {
  it('restores with a map of thousands of entries', () => {
    const text = Array.from(
      { length: 3000 },
      (_, i) => `user${i}@acme.io at 10.1.${i >> 8}.${i & 255}`,
    );
    const input = text.join('\n');
    const result = redact(input, { strategy: 'fake', seed: 1 });
    expect(result.map.entries).toHaveLength(6000);
    expect(quickly(() => restore(result.text, result.map))).toBe(input);
  });

  it('matches thousands of known terms', () => {
    const names = Array.from({ length: 20000 }, (_, i) => `Person${i} Family${i}`);
    const redactor = createRedactor({ terms: { PERSON: names }, detectors: [] });
    const input = `${names.slice(0, 500).join(', ')} ${'and nobody else '.repeat(2000)}`;
    expect(quickly(() => redactor.detect(input))).toHaveLength(500);
  });

  it.each([
    ['unterminated key headers', '-----BEGIN PRIVATE KEY-----'],
    ['digit groups', '1 '],
    ['dashed digits', '1-'],
    ['open parentheses', '(1'],
    ['capitalised words', 'Aa '],
    ['given names', 'John '],
    ['colons', 'a:'],
    ['at signs', 'a@'],
    ['url schemes', 'http://'],
    ['assignments', 'password='],
    ['iban prefixes', 'GB82 '],
    ['date fragments', '2024-01-'],
    ['month names', '15 January '],
  ])('stays linear on repeated %s', (_, unit) => {
    const detectors = [...defaultDetectors, 'date'] as const;
    quickly(() => detect(unit.repeat(Math.ceil(300_000 / unit.length)), { detectors }));
  });
});

describe('private keys', () => {
  const begin = `-----BEGIN ${'PRIVATE'} KEY-----`;
  const end = `-----END ${'PRIVATE'} KEY-----`;

  it('pairs each header with the nearest footer', () => {
    const text = `${begin}\nAAA\n${end} and ${begin}\nBBB\n${end}`;
    const found = detect(text, { detectors: ['secret'] }).map((entity) => entity.value);
    expect(found).toEqual([`${begin}\nAAA\n${end}`, `${begin}\nBBB\n${end}`]);
  });

  it('treats a repeated header as part of the same block', () => {
    const text = `${begin} ${begin}\nAAA\n${end} tail`;
    expect(detect(text, { detectors: ['secret'] })).toHaveLength(1);
    expect(redact(text, { detectors: ['secret'] }).text).toBe('[SECRET_1] tail');
  });

  it('ignores a header without a footer', () => {
    expect(detect(`${begin}\nAAA`, { detectors: ['secret'] })).toEqual([]);
  });
});
