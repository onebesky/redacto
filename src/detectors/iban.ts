import type { Detector, DetectorMatch } from '../types.js';
import { ibanValid } from '../utils/checksum.js';

const CANDIDATE =
  /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?(?![A-Za-z0-9])/g;

/** IBAN lengths per country, used to reject strings that merely pass mod 97. */
const LENGTHS: Record<string, number> = {
  AD: 24,
  AE: 23,
  AT: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FR: 27,
  GB: 22,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IL: 23,
  IS: 26,
  IT: 27,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  RO: 24,
  SA: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
  TR: 26,
};

function isIban(value: string): boolean {
  const compact = value.replace(/ /g, '');
  const expected = LENGTHS[compact.slice(0, 2)];
  if (expected !== undefined && compact.length !== expected) return false;
  return ibanValid(compact);
}

export const iban: Detector = {
  name: 'iban',
  type: 'IBAN',
  score: 0.95,
  *detect(text: string): Iterable<DetectorMatch> {
    for (const match of text.matchAll(CANDIDATE)) {
      // The candidate is greedy and may have swallowed a following uppercase
      // word or number, so retry with trailing groups removed.
      let candidate = match[0];
      while (candidate.length >= 15) {
        if (isIban(candidate)) {
          yield { start: match.index, end: match.index + candidate.length };
          break;
        }
        const cut = candidate.lastIndexOf(' ');
        if (cut === -1) break;
        candidate = candidate.slice(0, cut);
      }
    }
  },
};
