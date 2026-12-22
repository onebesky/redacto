import { GIVEN_NAMES, NAME_STOP_WORDS } from '../data/names.js';
import type { Detector, DetectorMatch } from '../types.js';

// Covers "Smith", "McDonald", "O'Brien" and "Smith-Jones".
const WORD = "(?:\\p{Lu}['’])?\\p{Lu}\\p{Ll}+(?:\\p{Lu}\\p{Ll}+)?(?:['’-]\\p{Lu}?\\p{Ll}+)*";
const INITIAL = '\\p{Lu}\\.';
// A name must not stop in the middle of a word: "Kennedy123" is not a name.
const END = '(?![\\p{L}\\p{N}_])';
const TITLED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Sir|Herr|Frau|Mme)\\.?[ \\t]+(${WORD}(?:[ \\t]+(?:${INITIAL}|${WORD})){0,2})${END}`,
  'gdu',
);
const RUN = new RegExp(
  `(?<![\\p{L}\\p{N}'’-])${WORD}(?:[ \\t]+(?:${INITIAL}|${WORD}))+${END}`,
  'gu',
);
const PART = new RegExp(`${INITIAL}|${WORD}`, 'gu');
const IS_INITIAL = /^\p{Lu}\.$/u;
const MAX_PARTS_AFTER_GIVEN_NAME = 2;

/**
 * Person names, found two ways: after a title ("Dr. Chen") and as a common
 * given name followed by a capitalised surname ("Sarah Connor").
 *
 * This is a heuristic. It misses names it has no cue for and can flag
 * capitalised phrases, so list known names under `terms` for full recall.
 */
export const name: Detector = {
  name: 'name',
  type: 'PERSON',
  score: 0.6,
  *detect(text: string): Iterable<DetectorMatch> {
    for (const match of text.matchAll(TITLED)) {
      const span = match.indices![1]!;
      const end = trimStopWords(text, span[0], span[1]);
      if (end > span[0]) yield { start: span[0], end, score: 0.75 };
    }

    for (const run of text.matchAll(RUN)) {
      const parts = Array.from(run[0].matchAll(PART), (p) => ({
        text: p[0],
        start: run.index + p.index,
        end: run.index + p.index + p[0].length,
      }));
      for (let i = 0; i < parts.length - 1; i++) {
        if (!GIVEN_NAMES.has(parts[i]!.text)) continue;
        let last = i;
        for (let j = i + 1; j < parts.length && j - i <= MAX_PARTS_AFTER_GIVEN_NAME; j++) {
          const part = parts[j]!.text;
          if (NAME_STOP_WORDS.has(part)) break;
          // An initial only belongs to the name when a surname follows it.
          if (!IS_INITIAL.test(part)) last = j;
        }
        if (last > i) {
          yield { start: parts[i]!.start, end: parts[last]!.end };
          i = last;
        }
      }
    }
  },
};

/** Cuts a titled match back to before the first word that cannot be a name. */
function trimStopWords(text: string, start: number, end: number): number {
  let cut = start;
  for (const part of text.slice(start, end).matchAll(PART)) {
    if (NAME_STOP_WORDS.has(part[0])) break;
    if (!IS_INITIAL.test(part[0])) cut = start + part.index + part[0].length;
  }
  return cut;
}
