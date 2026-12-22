import type { Detector, DetectorMatch } from '../types.js';

const CANDIDATE = /(?<![\w+])\+?\(?\d[\d \t().-]{5,24}\d(?!\w)/g;
// A run of digits, with its parentheses only when they are balanced: "(415)".
const GROUP = /\+?(?:\(\d+\)|\d+)/g;
const NANP = /^(?:1[ .-]?)?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])\d{3}[ .-]\d{4}$/;
const CONTEXT = /(?:phone|tel|telephone|mobile|cell|fax|call|whatsapp|sms)\b[^\n\d]{0,16}$/i;
const DATE_LIKE = /^(?:\d{4}[.-]\d{1,2}[.-]\d{1,2}|\d{1,2}[.-]\d{1,2}[.-]\d{4})$/;
const IPV4_LIKE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

interface Group {
  start: number;
  end: number;
  /** Number of digits in all groups before this one. */
  digitsBefore: number;
  digits: number;
  /** Whether a word such as "phone" precedes the group; computed on demand. */
  context?: boolean;
}

/**
 * Confidence that `value` is a phone number, or 0 when it is not.
 * `hasContext` is only evaluated when the shape alone does not decide.
 */
function classify(value: string, digits: number, hasContext: () => boolean): number {
  if (digits < 7 || digits > 15) return 0;
  if (value.split('(').length !== value.split(')').length) return 0;

  // International format: the plus sign makes this unambiguous.
  if (value.startsWith('+')) return digits >= 8 ? 0.85 : 0;
  if (NANP.test(value)) return 0.8;
  if (DATE_LIKE.test(value) || IPV4_LIKE.test(value)) return 0;
  // National format with a trunk prefix, e.g. "020 7946 0958" or "06 12 34 56 78".
  if (digits >= 9 && /^\(?0\d/.test(value) && /^[\d ()-]+$/.test(value) && /[ ()-]/.test(value)) {
    return 0.7;
  }
  // Anything else only counts when the surrounding words say it is a phone number.
  return hasContext() ? 0.75 : 0;
}

/**
 * Phone numbers in international (`+44 20 7946 0958`), North American
 * (`(415) 555-2671`) and trunk-prefixed national formats. Bare digit runs are
 * only reported when preceded by a word such as "phone" or "tel".
 */
export const phone: Detector = {
  name: 'phone',
  type: 'PHONE',
  score: 0.75,
  *detect(text: string): Iterable<DetectorMatch> {
    for (const candidate of text.matchAll(CANDIDATE)) {
      const base = candidate.index;
      let digitsBefore = 0;
      const groups: Group[] = [];
      for (const group of candidate[0].matchAll(GROUP)) {
        const digits = group[0].replace(/\D/g, '').length;
        const start = base + group.index;
        groups.push({ start, end: start + group[0].length, digitsBefore, digits });
        digitsBefore += digits;
      }
      yield* search(text, groups, 0, groups.length - 1);
    }
  },
};

/**
 * Finds the longest run of digit groups that forms a phone number, then looks
 * for more on either side. Needed because a candidate can include unrelated
 * neighbouring numbers ("order 12 555-123-4567").
 */
function* search(text: string, groups: Group[], lo: number, hi: number): Iterable<DetectorMatch> {
  for (let size = hi - lo + 1; size >= 1; size--) {
    for (let i = lo; i + size - 1 <= hi; i++) {
      const first = groups[i]!;
      const last = groups[i + size - 1]!;
      const digits = last.digitsBefore + last.digits - first.digitsBefore;
      const hasContext = (): boolean =>
        (first.context ??= CONTEXT.test(text.slice(Math.max(0, first.start - 40), first.start)));
      const score = classify(text.slice(first.start, last.end), digits, hasContext);
      if (score > 0) {
        yield* search(text, groups, lo, i - 1);
        yield { start: first.start, end: last.end, score };
        yield* search(text, groups, i + size, hi);
        return;
      }
    }
  }
}
