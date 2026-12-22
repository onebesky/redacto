import { describe, expect, it } from 'vitest';
import { resolveOverlaps } from '../src/overlap.js';
import { createRng, randomSeed } from '../src/rng.js';
import { maskValue } from '../src/strategies/simple.js';
import {
  ibanCheckDigits,
  ibanValid,
  luhnCheckDigit,
  luhnValid,
  mod97,
} from '../src/utils/checksum.js';
import { boundedLiteral, escapeRegExp, withFlags } from '../src/utils/text.js';

describe('checksums', () => {
  it('validates Luhn numbers', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('4111 1111')).toBe(false);
    expect(luhnCheckDigit('411111111111111')).toBe('1');
  });

  it('validates IBANs', () => {
    expect(ibanValid('GB82WEST12345698765432')).toBe(true);
    expect(ibanValid('GB83WEST12345698765432')).toBe(false);
    expect(ibanValid('gb82west12345698765432')).toBe(false);
    expect(ibanCheckDigits('GB', 'WEST12345698765432')).toBe('82');
    expect(mod97('3214282912345698765432161182')).toBe(1);
  });
});

describe('rng', () => {
  it('is deterministic per seed', () => {
    const a = createRng('seed');
    const b = createRng('seed');
    const c = createRng('other');
    const draw = (rng: ReturnType<typeof createRng>): number[] =>
      Array.from({ length: 5 }, () => rng.next());
    const first = draw(a);
    expect(draw(b)).toEqual(first);
    expect(draw(c)).not.toEqual(first);
  });

  it('stays within bounds', () => {
    const rng = createRng('bounds');
    for (let i = 0; i < 1000; i++) {
      const n = rng.int(3, 5);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(5);
      expect(rng.next()).toBeLessThan(1);
    }
    expect(rng.string(6, 'ab')).toMatch(/^[ab]{6}$/);
    expect(['x', 'y']).toContain(rng.pick(['x', 'y']));
    expect(() => rng.pick([])).toThrow(RangeError);
  });

  it('creates distinct random seeds', () => {
    expect(randomSeed()).not.toBe(randomSeed());
  });
});

describe('resolveOverlaps', () => {
  const span = (start: number, end: number, score = 0.5) => ({ start, end, score });

  it('keeps the longest, then the most confident, sorted by position', () => {
    const result = resolveOverlaps([
      span(10, 12),
      span(0, 4, 0.9),
      span(2, 8),
      span(0, 4, 0.5),
      span(8, 10),
    ]);
    expect(result).toEqual([span(2, 8), span(8, 10), span(10, 12)]);
  });

  it('prefers the higher score for identical spans', () => {
    expect(resolveOverlaps([span(0, 4, 0.5), span(0, 4, 0.9)])).toEqual([span(0, 4, 0.9)]);
  });

  it('handles no input', () => {
    expect(resolveOverlaps([])).toEqual([]);
  });
});

describe('text helpers', () => {
  it('escapes regex syntax', () => {
    const literal = 'a.b*c+d?e^f$g{h}i(j)k|l[m]n\\o/p-q';
    expect(new RegExp(`^${escapeRegExp(literal)}$`, 'u').test(literal)).toBe(true);
  });

  it('bounds only the word-like ends of a literal', () => {
    expect(boundedLiteral('[A]')).toBe('\\[A\\]');
    expect(new RegExp(boundedLiteral('ab'), 'u').test('xab')).toBe(false);
    expect(new RegExp(boundedLiteral('ab'), 'u').test('(ab)')).toBe(true);
    expect(new RegExp(boundedLiteral('a b', true), 'u').test('a \n b')).toBe(true);
  });

  it('adds and removes flags', () => {
    expect(withFlags(/a/giy, 'u', 'y').flags).toBe('giu');
  });
});

describe('maskValue', () => {
  it('counts characters, not UTF-16 units', () => {
    expect(maskValue('a😀b')).toBe('***');
  });
});
