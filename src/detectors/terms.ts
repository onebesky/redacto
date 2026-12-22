import { RedactoError } from '../errors.js';
import type { Detector, DetectorMatch, EntityType } from '../types.js';
import { boundedLiteral, isWordChar, withFlags } from '../utils/text.js';
import { regexDetector } from './regex.js';

const WORD = /[\p{L}\p{N}_]+/gu;
const LEADING_WORD = /^[\p{L}\p{N}_]+/u;
const WHITESPACE = /\s+/y;

/** A term split at whitespace, so any run of whitespace in the text matches. */
type Term = string[];

/**
 * Detector for a list of known values, matched literally and whole-word.
 *
 * Terms are indexed by their first word, so each word of the text is only
 * compared with the few terms that start with it. That keeps lists of many
 * thousands of names fast.
 */
export function termsDetector(
  type: EntityType,
  values: readonly string[],
  caseSensitive = false,
): Detector | undefined {
  const unique = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
  if (unique.length === 0) return undefined;
  // Longest first, so "Jane Doe-Smith" wins over "Jane Doe".
  unique.sort((a, b) => b.length - a.length);

  const fold = (value: string): string => (caseSensitive ? value : value.toLowerCase());
  const byFirstWord = new Map<string, Term[]>();
  // Terms that do not start with a word, e.g. "(v2.0)"; expected to be rare.
  const irregular: string[] = [];
  for (const value of unique) {
    const first = LEADING_WORD.exec(value)?.[0];
    if (first === undefined) {
      irregular.push(value);
      continue;
    }
    const key = fold(first);
    if (!byFirstWord.has(key)) byFirstWord.set(key, []);
    byFirstWord.get(key)!.push(fold(value).split(/\s+/));
  }

  /** End offset of `term` when it occurs at `start`, else -1. */
  const matchEnd = (text: string, start: number, term: Term): number => {
    let position = start;
    for (const [i, part] of term.entries()) {
      if (i > 0) {
        WHITESPACE.lastIndex = position;
        const gap = WHITESPACE.exec(text);
        if (!gap) return -1;
        position += gap[0].length;
      }
      const end = position + part.length;
      if (fold(text.slice(position, end)) !== part) return -1;
      position = end;
    }
    // Whole words only: "Jane" must not match in "Janet".
    return isWordChar(text, position, true) && isWordChar(text, position) ? -1 : position;
  };

  const name = `terms/${type}`;
  const fallback =
    irregular.length > 0
      ? regexDetector({
          name,
          type,
          pattern: new RegExp(
            irregular.map((value) => boundedLiteral(value, true)).join('|'),
            caseSensitive ? 'gu' : 'giu',
          ),
        })
      : undefined;

  return {
    name,
    type,
    score: 1,
    *detect(text: string): Iterable<DetectorMatch> {
      if (fallback) yield* fallback.detect(text);
      let resumeAt = 0;
      for (const word of text.matchAll(WORD)) {
        if (word.index < resumeAt) continue;
        for (const term of byFirstWord.get(fold(word[0])) ?? []) {
          const end = matchEnd(text, word.index, term);
          if (end === -1) continue;
          yield { start: word.index, end };
          resumeAt = end;
          break;
        }
      }
    },
  };
}

/** Detectors for user-supplied regular expressions. */
export function patternDetectors(
  type: EntityType,
  patterns: RegExp | readonly RegExp[],
): Detector[] {
  return [patterns].flat().map((pattern, i) => {
    if (!(pattern instanceof RegExp)) {
      throw new RedactoError('INVALID_OPTIONS', `patterns.${type} must be a RegExp or RegExp[]`);
    }
    return regexDetector({
      name: `patterns/${type}${i === 0 ? '' : `#${i + 1}`}`,
      type,
      score: 0.95,
      pattern: withFlags(pattern, 'g'),
    });
  });
}
