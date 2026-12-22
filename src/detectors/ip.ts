import type { Detector, DetectorMatch } from '../types.js';

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\w.])(?:${OCTET}\\.){3}${OCTET}(?!\\w|\\.\\d)`, 'g');
const IPV6_CANDIDATE = /(?<![\w:.])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])/g;
const HEXTET = /^[0-9A-Fa-f]{1,4}$/;

/** Whether `value` is a well-formed IPv6 address (without embedded IPv4). */
export function isIpv6(value: string): boolean {
  const halves = value.split('::');
  if (halves.length > 2) return false;
  const groups = halves.map((half) => (half === '' ? [] : half.split(':')));
  if (!groups.flat().every((group) => HEXTET.test(group))) return false;
  const count = groups.flat().length;
  if (halves.length === 1) return count === 8;
  // "::" must stand for at least one group; tiny forms like "a::b" are too ambiguous.
  return count <= 7 && (count >= 2 || value === '::1');
}

export const ip: Detector = {
  name: 'ip',
  type: 'IP_ADDRESS',
  score: 0.8,
  *detect(text: string): Iterable<DetectorMatch> {
    for (const match of text.matchAll(IPV4)) {
      yield { start: match.index, end: match.index + match[0].length };
    }
    for (const match of text.matchAll(IPV6_CANDIDATE)) {
      if (isIpv6(match[0])) yield { start: match.index, end: match.index + match[0].length };
    }
  },
};
