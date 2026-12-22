import { RedactoError } from './errors.js';
import { assertValidMap } from './map.js';
import { mapStrings } from './object.js';
import type { RedactionMap, RestoreOptions, RestoreStream } from './types.js';
import { isWordChar } from './utils/text.js';

/** A default-format token, e.g. `[US_SSN_2]`. */
const DEFAULT_TOKEN = /^\[([A-Z][A-Z0-9_]*_\d+)\]$/;
/** A token as a model may rewrite it: `[email_1]`, `[ EMAIL 1 ]`, `\[EMAIL\_1\]`. */
const LENIENT_TOKEN = /\\?\[[ \t]*[A-Za-z][A-Za-z0-9_\\ \t-]*?\d+[ \t]*\\?\]/y;
/** The start of a possible lenient token, cut off by the end of a chunk. */
const OPEN_TOKEN = /^\[[A-Za-z0-9_\\ \t-]*$/;
const MAX_OPEN_TOKEN_LENGTH = 80;
const IS_INITIAL = /^\p{Lu}\.$/u;

/** Reduces a token to letters and digits, so reformatted variants compare equal. */
const canonical = (token: string): string => token.replace(/[^A-Za-z0-9]/g, '').toUpperCase();

/**
 * The canonical forms of everything in `text` that `restore` could take for a
 * default-format token. Used to keep new tokens from colliding with literal
 * text such as "[Person 2]".
 */
export function tokenLookalikes(text: string): Set<string> {
  const found = new Set<string>();
  for (let at = text.indexOf('['); at !== -1; at = text.indexOf('[', at + 1)) {
    LENIENT_TOKEN.lastIndex = at;
    const match = LENIENT_TOKEN.exec(text);
    if (match) found.add(canonical(match[0]));
  }
  return found;
}

/** The canonical form of a default-format token, or `undefined` for any other string. */
export function canonicalToken(token: string): string | undefined {
  const match = DEFAULT_TOKEN.exec(token);
  return match ? canonical(match[1]!) : undefined;
}

/** A map compiled for restoring. */
interface Lookup {
  exact: Map<string, string>;
  lenient: Map<string, string>;
  /** Key lengths, longest first, by the first UTF-16 unit of the key. */
  lengthsByFirstUnit: Map<string, number[]>;
  maxKeyLength: number;
}

function compile(map: RedactionMap, options: RestoreOptions = {}): Lookup {
  assertValidMap(map);
  const { lenient = true, partialNames = true } = options;
  const exact = new Map<string, string>();
  for (const entry of map.entries) {
    if (!exact.has(entry.replacement)) exact.set(entry.replacement, entry.original);
  }

  if (partialNames) {
    // "Olivia Bennett" → "Sarah Connor" also teaches "Olivia" → "Sarah" and
    // "Bennett" → "Connor", unless a part would be ambiguous.
    const aliases = new Map<string, string | undefined>();
    for (const entry of map.entries) {
      if (entry.type !== 'PERSON') continue;
      const fake = entry.replacement.split(/\s+/);
      const real = entry.original.split(/\s+/);
      if (fake.length < 2 || fake.length !== real.length) continue;
      fake.forEach((part, i) => {
        if (part.length < 2 || IS_INITIAL.test(part) || part.startsWith('[')) return;
        const known = aliases.has(part) && aliases.get(part) !== real[i];
        aliases.set(part, known ? undefined : real[i]);
      });
    }
    for (const [part, original] of aliases) {
      if (original !== undefined && !exact.has(part)) exact.set(part, original);
    }
  }

  const lenientTokens = new Map<string, string | undefined>();
  if (lenient) {
    for (const entry of map.entries) {
      const token = DEFAULT_TOKEN.exec(entry.replacement);
      if (!token) continue;
      const key = canonical(token[1]!);
      const clash = lenientTokens.has(key) && lenientTokens.get(key) !== entry.original;
      lenientTokens.set(key, clash ? undefined : entry.original);
    }
  }
  const lenientMap = new Map<string, string>();
  for (const [key, original] of lenientTokens) {
    if (original !== undefined) lenientMap.set(key, original);
  }

  const lengths = new Map<string, Set<number>>();
  let maxKeyLength = 0;
  for (const key of exact.keys()) {
    const first = key[0]!;
    if (!lengths.has(first)) lengths.set(first, new Set());
    lengths.get(first)!.add(key.length);
    maxKeyLength = Math.max(maxKeyLength, key.length);
  }
  const lengthsByFirstUnit = new Map<string, number[]>();
  // Longest first, so "[EMAIL_10]" and "Olivia Bennett" win over their prefixes.
  for (const [first, set] of lengths)
    lengthsByFirstUnit.set(
      first,
      [...set].sort((a, b) => b - a),
    );

  return { exact, lenient: lenientMap, lengthsByFirstUnit, maxKeyLength };
}

/**
 * The replacement starting exactly at `index`, if any, as `[length, original]`.
 *
 * Keys are looked up by hashing substrings of each known key length, which
 * keeps restoring fast with maps of many thousands of entries.
 */
function matchAt(text: string, index: number, lookup: Lookup): [number, string] | undefined {
  const lengths = lookup.lengthsByFirstUnit.get(text[index]!);
  // A key that starts with a word character must not start in the middle of a word.
  if (lengths && !(isWordChar(text, index) && isWordChar(text, index, true))) {
    for (const length of lengths) {
      const end = index + length;
      if (end > text.length) continue;
      const original = lookup.exact.get(text.slice(index, end));
      if (original === undefined) continue;
      // …and one that ends with a word character must not end in the middle of one.
      if (isWordChar(text, end, true) && isWordChar(text, end)) continue;
      return [length, original];
    }
  }
  const unit = text[index];
  if (lookup.lenient.size > 0 && (unit === '[' || unit === '\\')) {
    LENIENT_TOKEN.lastIndex = index;
    const token = LENIENT_TOKEN.exec(text);
    const original = token && lookup.lenient.get(canonical(token[0]));
    if (original !== undefined && original !== null) return [token![0].length, original];
  }
  return undefined;
}

/**
 * Restores every replacement that starts in `text[from, limit)`. Returns the
 * restored output and the position in `text` it reaches.
 */
function scan(text: string, lookup: Lookup, from: number, limit: number): [string, number] {
  let out = '';
  let position = from;
  const end = Math.min(limit, text.length);
  for (let index = from; index < end;) {
    const match = matchAt(text, index, lookup);
    if (!match) {
      index++;
      continue;
    }
    out += text.slice(position, index) + match[1];
    position = index + match[0];
    index = position;
  }
  return [out, position];
}

/** Every prefix of every key; tells a stream what it must hold back. */
function keyPrefixes(lookup: Lookup): Set<string> {
  const prefixes = new Set<string>();
  for (const key of lookup.exact.keys()) {
    for (let length = 1; length <= key.length; length++) prefixes.add(key.slice(0, length));
  }
  return prefixes;
}

/** Index in `tail` from which text could still become a replacement. */
function holdFrom(tail: string, lookup: Lookup, prefixes: Set<string>): number {
  let hold = tail.length;
  for (let length = Math.min(tail.length, lookup.maxKeyLength); length >= 1; length--) {
    if (prefixes.has(tail.slice(tail.length - length))) {
      hold = tail.length - length;
      break;
    }
  }
  if (lookup.lenient.size > 0) {
    const open = tail.lastIndexOf('[');
    const isOpenToken =
      open !== -1 &&
      tail.length - open <= MAX_OPEN_TOKEN_LENGTH &&
      OPEN_TOKEN.test(tail.slice(open));
    if (isOpenToken) hold = Math.min(hold, tail[open - 1] === '\\' ? open - 1 : open);
    else if (tail.endsWith('\\')) hold = Math.min(hold, tail.length - 1);
  }
  return hold;
}

/**
 * Puts the original values back into `text`.
 *
 * Works on any text containing the replacements, typically the response of a
 * model that was given the redacted text. Replacements that no longer appear
 * are simply skipped.
 *
 * @example
 * const { text, map } = redact('Mail jane@acme.io');
 * restore(`Sure, I wrote to ${'[EMAIL_1]'}.`, map); // 'Sure, I wrote to jane@acme.io.'
 */
export function restore(text: string, map: RedactionMap, options?: RestoreOptions): string {
  if (typeof text !== 'string') {
    throw new RedactoError('INVALID_INPUT', `Expected a string to restore, got ${typeof text}`);
  }
  return restoreWith(text, compile(map, options));
}

function restoreWith(text: string, lookup: Lookup): string {
  const [out, position] = scan(text, lookup, 0, Infinity);
  return out + text.slice(position);
}

/** Restores every string inside a JSON-like value. Returns a deep copy. */
export function restoreObject<T>(value: T, map: RedactionMap, options?: RestoreOptions): T {
  const lookup = compile(map, options);
  return mapStrings(value, (text) => restoreWith(text, lookup));
}

/**
 * Restores text that arrives in chunks. A replacement split across chunks is
 * held back until it is complete, so the concatenated output is identical to
 * calling {@link restore} on the whole text.
 *
 * @example
 * const stream = createRestoreStream(map);
 * for await (const chunk of llmStream) process.stdout.write(stream.write(chunk));
 * process.stdout.write(stream.end());
 */
export function createRestoreStream(map: RedactionMap, options?: RestoreOptions): RestoreStream {
  const lookup = compile(map, options);
  const prefixes = keyPrefixes(lookup);
  /** Text received but not emitted yet. */
  let buffer = '';
  /** The last emitted characters, kept so word-boundary checks still see them. */
  let context = '';

  return {
    write(chunk: string): string {
      if (typeof chunk !== 'string') {
        throw new RedactoError('INVALID_INPUT', `Expected a string chunk, got ${typeof chunk}`);
      }
      const text = context + buffer + chunk;
      const from = context.length;
      let hold = from + holdFrom(text.slice(from), lookup, prefixes);
      const [out, position] = scan(text, lookup, from, hold);
      // A replacement that started before the held tail may have consumed part of it.
      if (position > hold) hold = position + holdFrom(text.slice(position), lookup, prefixes);
      buffer = text.slice(hold);
      context = text.slice(Math.max(0, hold - 2), hold);
      return out + text.slice(position, hold);
    },
    end(): string {
      const text = context + buffer;
      const [out, position] = scan(text, lookup, context.length, Infinity);
      buffer = '';
      context = '';
      return out + text.slice(position);
    },
  };
}

/**
 * Wraps a stream of text chunks, yielding restored text.
 *
 * @example
 * for await (const text of restoreIterable(llmTextStream, map)) process.stdout.write(text);
 */
export async function* restoreIterable(
  chunks: AsyncIterable<string> | Iterable<string>,
  map: RedactionMap,
  options?: RestoreOptions,
): AsyncGenerator<string, void, undefined> {
  const stream = createRestoreStream(map, options);
  for await (const chunk of chunks) {
    const out = stream.write(chunk);
    if (out) yield out;
  }
  const rest = stream.end();
  if (rest) yield rest;
}

/**
 * A web `TransformStream` that restores text flowing through it, for use with
 * `ReadableStream.pipeThrough`.
 */
export function createRestoreTransform(
  map: RedactionMap,
  options?: RestoreOptions,
): TransformStream<string, string> {
  const stream = createRestoreStream(map, options);
  return new TransformStream<string, string>({
    transform(chunk, controller) {
      const out = stream.write(chunk);
      if (out) controller.enqueue(out);
    },
    flush(controller) {
      const rest = stream.end();
      if (rest) controller.enqueue(rest);
    },
  });
}
