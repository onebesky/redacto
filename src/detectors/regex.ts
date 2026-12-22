import type { Detector, DetectorMatch, EntityType } from '../types.js';
import { withFlags } from '../utils/text.js';

export interface RegexDetectorSpec {
  name: string;
  type: EntityType;
  pattern: RegExp;
  /** Default confidence of the matches. */
  score?: number;
  /**
   * Capture group(s) holding the sensitive part. With several groups the
   * first one that participated in the match is used. Defaults to the whole match.
   */
  group?: number | readonly number[];
  /**
   * Extra check on the matched value. Return `false` to discard the match or
   * a number to override its score.
   */
  validate?: (value: string, match: RegExpExecArray, text: string) => boolean | number;
}

/** Builds a {@link Detector} from a regular expression. */
export function regexDetector(spec: RegexDetectorSpec): Detector {
  const pattern = withFlags(spec.pattern, 'gd', 'y');
  const groups = spec.group === undefined ? [0] : [spec.group].flat();

  return {
    name: spec.name,
    type: spec.type,
    score: spec.score,
    *detect(text: string): Iterable<DetectorMatch> {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        if (match[0].length === 0) {
          pattern.lastIndex++;
          continue;
        }
        const span = groups.map((g) => match!.indices?.[g]).find((s) => s !== undefined);
        if (!span || span[0] === span[1]) continue;
        const [start, end] = span;
        const verdict = spec.validate?.(text.slice(start, end), match, text) ?? true;
        if (verdict === false) continue;
        yield typeof verdict === 'number' ? { start, end, score: verdict } : { start, end };
      }
    },
  };
}
