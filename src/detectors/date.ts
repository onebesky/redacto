import { RedactoError } from '../errors.js';
import type { Detector, DetectorMatch, EntityType } from '../types.js';
import { escapeRegExp } from '../utils/text.js';

/** A notation for calendar dates. */
export type DateFormat = 'iso' | 'numeric' | 'written';

export interface DateDetectorOptions {
  /**
   * Notations to look for.
   *
   * - `iso` – year first: `2024-01-15`, `2024/01/15`, with an optional time
   * - `numeric` – year last: `15/01/2024`, `1.2.2024`, `01-15-2024`
   * - `written` – month by name: `15 January 2024`, `Jan 15th, 2024`
   *
   * @default ['iso', 'numeric', 'written']
   */
  formats?: readonly DateFormat[];
  /**
   * How to read numeric dates. `DMY` and `MDY` reject dates that are invalid
   * in that order; `any` accepts a date that is valid either way.
   * @default 'any'
   */
  order?: 'DMY' | 'MDY' | 'any';
  /** Accept two-digit years in numeric dates (`15/01/24`). @default false */
  twoDigitYears?: boolean;
  /** Earliest year that counts as a date. @default 1900 */
  minYear?: number;
  /** Latest year that counts as a date. @default 2100 */
  maxYear?: number;
  /**
   * Only report dates that follow one of these cues, e.g. `['born', 'DOB']`
   * to redact dates of birth but keep meeting dates. Words match
   * case-insensitively and must lead up to the date, with no other number or
   * sentence end in between. A regular expression is tested against the text
   * just before the date; anchor it with `$` to tie it to the date.
   */
  context?: readonly string[] | RegExp;
  /** How many characters before the date to search for `context`. @default 40 */
  contextWindow?: number;
  /**
   * Additional month names for written dates, e.g. German or French ones.
   * English names and abbreviations are always recognised.
   */
  monthNames?: readonly string[];
  /** Extra regular expressions that should count as dates. They are not validated. */
  patterns?: readonly RegExp[];
  /** Entity type of the matches. @default 'DATE' */
  type?: EntityType;
  /** Detector name reported on entities. @default 'date' */
  name?: string;
}

export const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const ENGLISH_ABBREVIATIONS = [
  ...ENGLISH_MONTHS.filter((month) => month.length > 3).map((month) => month.slice(0, 3)),
  'Sept',
];

const TIME = '(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?';
const BEFORE = '(?<![\\w/.-])';
const AFTER = '(?!\\w|[/.-]\\d)';
const ORDINAL = '(?:st|nd|rd|th)?';

/** Year-first dates. Named groups: y, m, d and the separator s. */
export const ISO_DATE = new RegExp(
  `${BEFORE}(?<y>\\d{4})(?<s>[-/.])(?<m>\\d{1,2})\\k<s>(?<d>\\d{1,2})${TIME}${AFTER}`,
  'gd',
);
/** Year-last dates. Named groups: a, b (day and month in either order), y and s. */
export const NUMERIC_DATE = new RegExp(
  `${BEFORE}(?<a>\\d{1,2})(?<s>[-/.])(?<b>\\d{1,2})\\k<s>(?<y>\\d{4}|\\d{2})${AFTER}`,
  'gd',
);

/** Dates with a month name, day first or month first. Named groups: d, mon, y. */
export function writtenDatePatterns(extraMonths: readonly string[] = []): RegExp[] {
  const names = [...ENGLISH_MONTHS, ...ENGLISH_ABBREVIATIONS, ...extraMonths]
    .map((name) => name.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const month = `(?<mon>${names})\\.?`;
  const start = '(?<![\\p{L}\\p{N}_])';
  const end = '(?![\\p{L}\\p{N}_])';
  return [
    new RegExp(
      `${start}(?<d>\\d{1,2})${ORDINAL}(?:[ \\t]+of)?[ \\t]+${month},?[ \\t]+(?<y>\\d{4})${end}`,
      'giud',
    ),
    new RegExp(
      `${start}${month}[ \\t]+(?<d>\\d{1,2})${ORDINAL},?[ \\t]+(?<y>\\d{4})${end}`,
      'giud',
    ),
  ];
}

function daysInMonth(month: number, year: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function validDay(day: number, month: number, year: number): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(month, year);
}

function contextTest(
  context: DateDetectorOptions['context'],
): ((before: string) => boolean) | undefined {
  if (context === undefined) return undefined;
  if (context instanceof RegExp) {
    const pattern = new RegExp(context.source, context.flags.replace(/[gy]/g, ''));
    return (before) => pattern.test(before);
  }
  if (!Array.isArray(context) || context.some((word) => typeof word !== 'string')) {
    throw new RedactoError('INVALID_OPTIONS', 'date context must be an array of words or a RegExp');
  }
  const words = context.map((word) => escapeRegExp(word.trim())).filter(Boolean);
  if (words.length === 0) return undefined;
  // The cue must lead up to the date: no other number and no sentence end in between.
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])[^\\d.;!?\\n]*$`,
    'iu',
  );
  return (before) => pattern.test(before);
}

/**
 * Creates a detector for calendar dates. Dates are not redacted by default,
 * because most dates in a text are not personal and models often need them.
 * Use the options to choose which dates matter to you.
 *
 * @example
 * // Every date
 * redact(text, { detectors: [...defaultDetectors, 'date'] });
 *
 * // Only dates of birth, in European notation
 * const birthDates = dateDetector({
 *   type: 'DATE_OF_BIRTH',
 *   order: 'DMY',
 *   context: ['born', 'DOB', 'date of birth'],
 * });
 * redact(text, { detectors: [...defaultDetectors, birthDates] });
 */
export function dateDetector(options: DateDetectorOptions = {}): Detector {
  const {
    formats = ['iso', 'numeric', 'written'],
    order = 'any',
    twoDigitYears = false,
    minYear = 1900,
    maxYear = 2100,
    contextWindow = 40,
    type = 'DATE',
    name = 'date',
  } = options;
  for (const format of formats) {
    if (!['iso', 'numeric', 'written'].includes(format)) {
      throw new RedactoError('INVALID_OPTIONS', `Unknown date format "${String(format)}"`);
    }
  }
  if (!['DMY', 'MDY', 'any'].includes(order)) {
    throw new RedactoError('INVALID_OPTIONS', 'date order must be "DMY", "MDY" or "any"');
  }
  const hasContext = contextTest(options.context);
  const written = formats.includes('written') ? writtenDatePatterns(options.monthNames) : [];
  const custom = (options.patterns ?? []).map(
    (pattern) =>
      new RegExp(pattern.source, [...new Set(`${pattern.flags}g`)].join('').replace('y', '')),
  );
  const englishMonth = (word: string): number =>
    ENGLISH_MONTHS.findIndex(
      (month) => month.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase(),
    ) + 1;
  const yearOk = (year: number): boolean => year >= minYear && year <= maxYear;

  return {
    name,
    type,
    score: 0.85,
    *detect(text: string): Iterable<DetectorMatch> {
      const hit = function* (match: RegExpMatchArray, score?: number): Iterable<DetectorMatch> {
        const start = match.index!;
        if (match[0].length === 0) return;
        if (hasContext && !hasContext(text.slice(Math.max(0, start - contextWindow), start)))
          return;
        yield { start, end: start + match[0].length, score };
      };

      if (formats.includes('iso')) {
        for (const match of text.matchAll(ISO_DATE)) {
          const { y, m, d } = match.groups!;
          if (yearOk(Number(y)) && validDay(Number(d), Number(m), Number(y)))
            yield* hit(match, 0.9);
        }
      }
      if (formats.includes('numeric')) {
        for (const match of text.matchAll(NUMERIC_DATE)) {
          const { a, b, y } = match.groups!;
          const short = y!.length === 2;
          if (short && !twoDigitYears) continue;
          // A two-digit year cannot be range-checked; 2000 keeps 29 February valid.
          const year = short ? 2000 : Number(y);
          if (!short && !yearOk(year)) continue;
          const dmy = validDay(Number(a), Number(b), year);
          const mdy = validDay(Number(b), Number(a), year);
          const valid = order === 'DMY' ? dmy : order === 'MDY' ? mdy : dmy || mdy;
          if (valid) yield* hit(match, short ? 0.7 : 0.85);
        }
      }
      for (const pattern of written) {
        for (const match of text.matchAll(pattern)) {
          const { d, mon, y } = match.groups!;
          if (!yearOk(Number(y))) continue;
          // Month names from other languages cannot be checked against the day.
          const month = englishMonth(mon!);
          const valid =
            month > 0 ? validDay(Number(d), month, Number(y)) : Number(d) >= 1 && Number(d) <= 31;
          if (valid) yield* hit(match, 0.9);
        }
      }
      for (const pattern of custom) {
        for (const match of text.matchAll(pattern)) yield* hit(match);
      }
    },
  };
}
