const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Whether the character starting at `index` is a letter, digit or underscore.
 * With `before`, tests the character that ends just before `index` instead.
 * Positions outside the text count as non-word.
 */
export function isWordChar(text: string, index: number, before = false): boolean {
  let at = before ? index - 1 : index;
  if (at < 0 || at >= text.length) return false;
  // Step back onto the high surrogate of an astral character.
  if (before && at > 0 && /[\uDC00-\uDFFF]/.test(text[at]!)) at--;
  return WORD_CHAR.test(String.fromCodePoint(text.codePointAt(at)!));
}

/** Escapes a string for literal use inside a regular expression. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Regex source matching `value` literally, anchored so it cannot match in the
 * middle of a longer word or number.
 */
export function boundedLiteral(value: string, flexibleWhitespace = false): string {
  let body = escapeRegExp(value);
  if (flexibleWhitespace) body = body.replace(/\s+/g, '\\s+');
  const first = String.fromCodePoint(value.codePointAt(0)!);
  const last = Array.from(value).at(-1)!;
  const before = WORD_CHAR.test(first) ? '(?<![\\p{L}\\p{N}_])' : '';
  const after = WORD_CHAR.test(last) ? '(?![\\p{L}\\p{N}_])' : '';
  return `${before}${body}${after}`;
}

/** Copies a regex, adding and removing flags. */
export function withFlags(pattern: RegExp, add: string, remove = ''): RegExp {
  const flags = new Set(pattern.flags);
  for (const flag of remove) flags.delete(flag);
  for (const flag of add) flags.add(flag);
  return new RegExp(pattern.source, [...flags].join(''));
}
