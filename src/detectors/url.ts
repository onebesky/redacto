import type { Detector, DetectorMatch } from '../types.js';

const CANDIDATE = /(?<![\w@.])(?:https?:\/\/|www\.)[^\s<>"'`{}|\\^[\]]+/gi;

/** Drops punctuation that belongs to the sentence rather than to the URL. */
function trimUrl(url: string): string {
  let end = url.length;
  for (;;) {
    const last = url[end - 1]!;
    if (/[.,;:!?*_~]/.test(last)) {
      end--;
    } else if (last === ')') {
      const body = url.slice(0, end);
      if (body.split('(').length >= body.split(')').length) break;
      end--;
    } else {
      break;
    }
  }
  return url.slice(0, end);
}

export const url: Detector = {
  name: 'url',
  type: 'URL',
  score: 0.85,
  *detect(text: string): Iterable<DetectorMatch> {
    for (const match of text.matchAll(CANDIDATE)) {
      const value = trimUrl(match[0]);
      // Require a host with a dot or a port, so "http://" alone is not a hit.
      if (!/^(?:https?:\/\/|www\.)[^/?#]*[\p{L}\p{N}]/iu.test(value)) continue;
      yield { start: match.index, end: match.index + value.length };
    }
  },
};
