import type { EntityType, MaskOptions } from '../types.js';

export const defaultTokenFormat = (type: EntityType, index: number): string => `[${type}_${index}]`;

export const defaultLabel = (type: EntityType): string => `[${type}]`;

/** Replaces the characters of `value` with a mask character, keeping whitespace. */
export function maskValue(value: string, options: MaskOptions = {}): string {
  const { char = '*', keepStart = 0, keepEnd = 0 } = options;
  const chars = Array.from(value);
  // Never reveal the whole value, however the options are set.
  const reveal = keepStart + keepEnd < chars.length;
  return chars
    .map((c, i) => {
      if (/\s/.test(c)) return c;
      if (reveal && (i < keepStart || i >= chars.length - keepEnd)) return c;
      return char;
    })
    .join('');
}
