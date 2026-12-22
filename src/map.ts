import { RedactoError } from './errors.js';
import { isNamePart } from './data/names.js';
import type { EntityType, MapEntry, RedactionMap } from './types.js';

export const MAP_VERSION = 1;

/** Creates an empty map. */
export function createMap(): RedactionMap {
  return { version: MAP_VERSION, entries: [] };
}

/** Throws a {@link RedactoError} unless `value` is a well-formed map. */
export function assertValidMap(value: unknown): asserts value is RedactionMap {
  const fail = (reason: string): never => {
    throw new RedactoError('INVALID_MAP', `Invalid redaction map: ${reason}`);
  };
  if (typeof value !== 'object' || value === null) fail('expected an object');
  const map = value as Partial<RedactionMap>;
  if (map.version !== MAP_VERSION) {
    fail(`unsupported version ${JSON.stringify(map.version)}, expected ${MAP_VERSION}`);
  }
  if (!Array.isArray(map.entries)) fail('"entries" must be an array');
  map.entries!.forEach((entry: unknown, i) => {
    const e = entry as Partial<MapEntry> | null;
    const ok =
      typeof e === 'object' &&
      e !== null &&
      typeof e.replacement === 'string' &&
      e.replacement !== '' &&
      typeof e.original === 'string' &&
      typeof e.type === 'string';
    if (!ok) fail(`entries[${i}] must have string "replacement", "original" and "type"`);
  });
}

/**
 * Combines maps, e.g. from documents redacted separately. Throws when the
 * same replacement stands for different originals, because such a text could
 * not be restored unambiguously.
 */
export function mergeMaps(...maps: RedactionMap[]): RedactionMap {
  const merged = new Map<string, MapEntry>();
  for (const map of maps) {
    assertValidMap(map);
    for (const entry of map.entries) {
      const existing = merged.get(entry.replacement);
      if (existing && existing.original !== entry.original) {
        throw new RedactoError(
          'INVALID_MAP',
          `Cannot merge maps: "${entry.replacement}" stands for two different values`,
        );
      }
      merged.set(entry.replacement, { ...entry });
    }
  }
  return { version: MAP_VERSION, entries: [...merged.values()] };
}

const key = (type: EntityType, original: string): string => `${type}\u0000${original}`;

/** Mutable, indexed view of a map used while redacting. */
export class MapIndex {
  private readonly entries: MapEntry[] = [];
  /** Every replacement of a value, the preferred one first. */
  private readonly byOriginal = new Map<string, string[]>();
  private readonly replacements = new Set<string>();
  private readonly counts = new Map<string, number>();
  private readonly personParts = new Set<string>();
  private readonly fullFakeNames = new Set<string>();
  private readonly seenWords = new Set<string>();
  /** Parts of known full names, with the matching part of the fake when they line up. */
  private readonly nameParts = new Map<string, string | undefined>();

  constructor(map?: RedactionMap) {
    if (map === undefined) return;
    assertValidMap(map);
    for (const entry of map.entries) this.add(entry);
  }

  /**
   * The replacements already assigned to this value, the preferred one first.
   * A value normally has one; it gets another when the preferred one cannot
   * be used at a particular position.
   */
  lookup(type: EntityType, original: string): readonly string[] {
    return this.byOriginal.get(key(type, original)) ?? [];
  }

  hasReplacement(replacement: string): boolean {
    return this.replacements.has(replacement);
  }

  /** Whether a word is already part of a fake person name in this map. */
  hasPersonPart(part: string): boolean {
    return this.personParts.has(part);
  }

  /**
   * Remembers the capitalised words of a text, so that later fake names can
   * steer clear of words that already mean something in the conversation.
   */
  noteText(text: string): void {
    // An uppercase letter and the lowercase run after it: the shape of every fake name
    // word, found even when glued to other text ("OliviaXYZ").
    for (const [word] of text.matchAll(/\p{Lu}\p{Ll}+/gu)) this.seenWords.add(word);
  }

  /** Whether a capitalised word occurred in any text noted so far. */
  hasSeenWord(word: string): boolean {
    return this.seenWords.has(word);
  }

  /** The words fake person names are made of, e.g. "Olivia" and "Bennett". */
  fakeNameWords(): string[] {
    return [...this.personParts].filter((part) => /^\p{L}/u.test(part));
  }

  /** Fake person names of more than one word, e.g. "Olivia Bennett". */
  fakeFullNames(): string[] {
    return [...this.fullFakeNames];
  }

  /** Words of the person names seen so far, e.g. "Sarah" and "Connor". */
  knownNameParts(): Iterable<string> {
    return this.nameParts.keys();
  }

  /** For "Sarah" of "Sarah Connor" → "Olivia Bennett", returns "Olivia". */
  alignedNamePart(part: string): string | undefined {
    return this.nameParts.get(part);
  }

  /** Number of distinct values of this type recorded so far. */
  count(type: EntityType): number {
    return this.counts.get(type) ?? 0;
  }

  add(entry: MapEntry): void {
    this.entries.push({ ...entry });
    const id = key(entry.type, entry.original);
    if (!this.byOriginal.has(id)) this.byOriginal.set(id, []);
    this.byOriginal.get(id)!.push(entry.replacement);
    this.replacements.add(entry.replacement);
    this.counts.set(entry.type, this.count(entry.type) + 1);
    if (entry.type !== 'PERSON') return;
    const fake = entry.replacement.split(/\s+/);
    const real = entry.original.split(/\s+/);
    for (const part of fake) this.personParts.add(part);
    if (fake.length > 1) this.fullFakeNames.add(entry.replacement);
    const aligned = real.length > 1 && fake.length === real.length;
    real.forEach((part, i) => {
      if (isNamePart(part) && !this.nameParts.has(part)) {
        this.nameParts.set(part, aligned ? fake[i] : undefined);
      }
    });
  }

  toMap(): RedactionMap {
    return { version: MAP_VERSION, entries: this.entries.map((entry) => ({ ...entry })) };
  }
}
