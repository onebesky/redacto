import { describe, expect, it } from 'vitest';
import {
  builtinFakers,
  dateDetector,
  defaultDetectors,
  detect,
  redact,
  restore,
  type DateDetectorOptions,
} from '../src/index.js';

const find = (text: string, options?: DateDetectorOptions): string[] =>
  detect(text, { detectors: [dateDetector(options)] }).map((entity) => entity.value);

describe('date detector', () => {
  it('is opt-in', () => {
    expect(detect('Born 1990-05-17')).toEqual([]);
    expect(detect('Born 1990-05-17', { detectors: ['date'] })).toMatchObject([
      { type: 'DATE', value: '1990-05-17', detector: 'date' },
    ]);
  });

  it.each([
    '2024-01-15',
    '2024/1/5',
    '2024.01.15',
    '2024-01-15T10:30:00Z',
    '2024-01-15 10:30',
    '2024-02-29T23:59:59.123+02:00',
    '15/01/2024',
    '1.2.2024',
    '01-15-2024',
    '15 January 2024',
    '15th of January 2024',
    '1st Jan 2024',
    'January 15, 2024',
    'Jan. 15th, 2024',
    'SEPT 3 1999',
  ])('finds %s', (value) => {
    expect(find(`on ${value}, we met`)).toEqual([value]);
    expect(find(`(${value})`)).toEqual([value]);
  });

  it.each([
    '2024-13-01',
    '2024-02-30',
    '2023-02-29',
    '32/01/2024',
    '13/13/2024',
    '15/01/24',
    '1850-01-01',
    '3000-01-01',
    '1.2.3',
    '10.0.0.12',
    'version 2024.1.15.3',
    '15 Janvier 2024',
    'May 2024',
    'March 5',
    '31 April 2024',
    '2024-01/15',
  ])('ignores %s', (value) => {
    expect(find(`on ${value}, we met`)).toEqual([]);
  });

  it('limits the notations', () => {
    const text = '2024-01-15, 15/01/2024, 15 January 2024';
    expect(find(text, { formats: ['iso'] })).toEqual(['2024-01-15']);
    expect(find(text, { formats: ['numeric', 'written'] })).toEqual([
      '15/01/2024',
      '15 January 2024',
    ]);
  });

  it('applies the day and month order', () => {
    const text = '15/01/2024 01/15/2024 03/04/2024';
    expect(find(text)).toEqual(['15/01/2024', '01/15/2024', '03/04/2024']);
    expect(find(text, { order: 'DMY' })).toEqual(['15/01/2024', '03/04/2024']);
    expect(find(text, { order: 'MDY' })).toEqual(['01/15/2024', '03/04/2024']);
  });

  it('accepts two-digit years on request', () => {
    expect(find('15/01/24', { twoDigitYears: true })).toEqual(['15/01/24']);
    expect(find('29/02/24 and 32/01/24', { twoDigitYears: true })).toEqual(['29/02/24']);
  });

  it('applies the year range', () => {
    const options = { minYear: 1990, maxYear: 2000 };
    expect(find('1989-12-31 1990-01-01 2000-12-31 2001-01-01', options)).toEqual([
      '1990-01-01',
      '2000-12-31',
    ]);
  });

  it('can require context words', () => {
    const text = 'Born 17/05/1990, met on 03/04/2024. DOB: 1990-05-17. Reborn 2001-01-01.';
    expect(find(text, { context: ['born', 'DOB'] })).toEqual(['17/05/1990', '1990-05-17']);
    expect(find(text, { context: /met on\s*$/i })).toEqual(['03/04/2024']);
    expect(find(text, { context: [] })).toHaveLength(4);
  });

  it('limits how far back context is searched', () => {
    const text = `born ${'x'.repeat(50)} 1990-05-17`;
    expect(find('born on a sunny day, 1990-05-17', { context: ['born'] })).toHaveLength(1);
    expect(find(text, { context: ['born'] })).toEqual([]);
    expect(find(text, { context: ['born'], contextWindow: 80 })).toEqual(['1990-05-17']);
  });

  it('accepts month names from other languages', () => {
    const options = { monthNames: ['Januar', 'März', 'janvier'] };
    expect(
      find('15. Januar 2024? No: 15 Januar 2024, 3 März 2021, 1 janvier 2020', options),
    ).toEqual(['15 Januar 2024', '3 März 2021', '1 janvier 2020']);
  });

  it('accepts custom patterns, type and name', () => {
    const detector = dateDetector({
      formats: [],
      patterns: [/\bQ[1-4] \d{4}\b/],
      type: 'QUARTER',
      name: 'quarter',
    });
    expect(detect('Due Q3 2024 or 2024-09-30', { detectors: [detector] })).toMatchObject([
      { type: 'QUARTER', value: 'Q3 2024', detector: 'quarter' },
    ]);
  });

  it('rejects bad options', () => {
    expect(() => dateDetector({ formats: ['nope' as never] })).toThrow(/Unknown date format/);
    expect(() => dateDetector({ order: 'YMD' as never })).toThrow(/date order/);
    expect(() => dateDetector({ context: 'born' as never })).toThrow(/date context/);
  });

  it('does not clash with the phone and IP detectors', () => {
    const text = 'On 15.01.2024 from 10.0.0.12, call +1 415 555 2671';
    const types = detect(text, { detectors: [...defaultDetectors, 'date'] }).map((e) => e.type);
    expect(types).toEqual(['DATE', 'IP_ADDRESS', 'PHONE']);
  });
});

describe('fake dates', () => {
  const options = { strategy: 'fake', seed: 3, detectors: ['date'] } as const;

  it.each([
    ['2024-01-15', /^\d{4}-\d{2}-\d{2}$/],
    ['2024/1/5', /^\d{4}\/\d{1,2}\/\d{1,2}$/],
    ['2024-01-15T10:30:00Z', /^\d{4}-\d{2}-\d{2}T10:30:00Z$/],
    ['15/01/2024', /^\d{2}\/\d{2}\/\d{4}$/],
    ['15 January 2024', /^\d{2} [A-Z][a-z]+ \d{4}$/],
    ['Jan. 15th, 2024', /^[A-Z][a-z]{2}\. \d{2}(st|nd|rd|th), \d{4}$/],
    ['SEPT 3 1999', /^[A-Z]{3} \d{1,2} \d{4}$/],
  ])('keeps the notation of %s', (value, shape) => {
    const result = redact(`on ${value}.`, options);
    const fake = result.entities[0]!.replacement;
    expect(fake).toMatch(shape);
    expect(fake).not.toBe(value);
    // The fake is itself a valid date in the same notation.
    expect(detect(fake, { detectors: ['date'] })).toHaveLength(1);
    expect(restore(result.text, result.map)).toBe(`on ${value}.`);
  });

  it('uses a grammatical ordinal', () => {
    for (let seed = 0; seed < 40; seed++) {
      const { text } = redact('1st January 2024', { ...options, seed });
      expect(text).toMatch(/^(\d?1st|\d?2nd|\d?3rd|\d{1,2}th) /);
      expect(text).not.toMatch(/^1[123](st|nd|rd)/);
    }
  });

  it('falls back to a token for notations it cannot rebuild', () => {
    const quarter = dateDetector({ formats: [], patterns: [/\bQ[1-4] \d{4}\b/] });
    expect(redact('Due Q3 2024', { strategy: 'fake', detectors: [quarter] }).text).toBe(
      'Due [DATE_1]',
    );
  });

  it('can be reused for a custom type', () => {
    const births = dateDetector({ type: 'DATE_OF_BIRTH', context: ['born'] });
    const result = redact('born 1990-05-17, hired 2020-03-01', {
      strategy: 'fake',
      seed: 3,
      detectors: [births],
      fakers: { DATE_OF_BIRTH: builtinFakers.DATE! },
    });
    expect(result.text).toMatch(/^born \d{4}-\d{2}-\d{2}, hired 2020-03-01$/);
    expect(result.text).not.toContain('1990-05-17');
  });

  it('lets a custom replacer decline, which yields a token', () => {
    expect(redact('a@b.io', { strategy: () => undefined }).text).toBe('[EMAIL_1]');
  });
});
