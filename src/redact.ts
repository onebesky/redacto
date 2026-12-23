import { builtinDetectors, defaultDetectors } from './detectors/index.js';
import { isNamePart } from './data/names.js';
import { patternDetectors, termsDetector } from './detectors/terms.js';
import { RedactoError } from './errors.js';
import { MapIndex } from './map.js';
import { mapStrings, redactObjectWith } from './object.js';
import { resolveOverlaps } from './overlap.js';
import {
  canonicalToken,
  createRestoreStream,
  restore,
  restoreObject,
  tokenLookalikes,
} from './restore.js';
import { createRng, randomSeed } from './rng.js';
import { builtinFakers } from './strategies/fake.js';
import { defaultLabel, defaultTokenFormat, maskValue } from './strategies/simple.js';
import type {
  AsyncDetector,
  DetectedEntity,
  Detector,
  DetectorMatch,
  EntityType,
  RedactCallOptions,
  RedactedEntity,
  RedactionMap,
  RedactObjectResult,
  RedactOptions,
  Redactor,
  RedactResult,
  Replacer,
  Session,
  Strategy,
} from './types.js';
import { hmacSha256 } from './utils/sha256.js';
import { escapeRegExp, isWordChar, withFlags } from './utils/text.js';

const TYPE_NAME = /^[A-Z][A-Z0-9_]*$/;
const STRATEGY_NAMES = ['token', 'fake', 'label', 'mask', 'hash'];
const KEY_DETECTOR = 'key';
const DEFAULT_SCORE = 0.8;
const MAX_ATTEMPTS = 50;
/** For this many attempts, fake people also avoid sharing a first or last name. */
const DISTINCT_NAME_PART_ATTEMPTS = 6;
/** For this many attempts, fake people avoid words that occur in the texts seen so far. */
const UNSEEN_NAME_ATTEMPTS = 30;
/** Confidence of a known name part found on its own, e.g. a bare first name. */
const KNOWN_NAME_PART_SCORE = 0.8;
const FAKE_NAME_COLLISION = 'name/fake-collision';

/** Options after validation, with defaults applied. */
interface Config {
  detectors: (Detector | AsyncDetector)[];
  strategyFor: (type: EntityType) => Strategy;
  isAllowed: (value: string) => boolean;
  minScore: number;
  propagateNames: boolean;
  seed: string;
  tokenFormat: (type: EntityType, index: number) => string;
  label: (type: EntityType) => string;
  mask: RedactOptions['mask'];
  fakers: Record<string, Replacer>;
  /** The `hash` strategy's replacement for a value. */
  hash: (type: EntityType, value: string) => string;
  /** Whether `value` already is a fingerprint of this type, e.g. from an earlier pass. */
  isHash: (type: EntityType, value: string) => boolean;
  /** The entity type that a sensitive property name gives the values below it. */
  keyType: ((path: (string | number)[]) => EntityType | undefined) | undefined;
  /** Used in place of a circular reference; unset, one is an error. */
  circular: string | undefined;
}

function invalid(message: string): never {
  throw new RedactoError('INVALID_OPTIONS', message);
}

function assertType(type: string, where: string): void {
  if (!TYPE_NAME.test(type)) {
    invalid(`${where}: entity type "${type}" must be UPPER_SNAKE_CASE, e.g. "EMPLOYEE_ID"`);
  }
}

function assertStrategy(strategy: unknown, where: string): asserts strategy is Strategy {
  if (typeof strategy === 'function' || STRATEGY_NAMES.includes(strategy as string)) return;
  invalid(`${where} must be one of ${STRATEGY_NAMES.join(', ')} or a function`);
}

function resolveDetectors(options: RedactOptions): (Detector | AsyncDetector)[] {
  const detectors: (Detector | AsyncDetector)[] = [];
  for (const entry of options.detectors ?? defaultDetectors) {
    if (typeof entry === 'string') {
      if (!Object.hasOwn(builtinDetectors, entry)) {
        const known = Object.keys(builtinDetectors).join(', ');
        invalid(`Unknown detector "${entry}". Built-in detectors: ${known}`);
      }
      detectors.push(builtinDetectors[entry]);
    } else if (typeof entry?.detect === 'function' && typeof entry.type === 'string') {
      assertType(entry.type, `detector "${entry.name}"`);
      detectors.push(entry);
    } else {
      invalid('detectors must contain built-in detector names or Detector objects');
    }
  }
  for (const [type, values] of Object.entries(options.terms ?? {})) {
    assertType(type, 'terms');
    if (!Array.isArray(values)) invalid(`terms.${type} must be an array of strings`);
    const detector = termsDetector(type, values as string[], options.caseSensitiveTerms);
    if (detector) detectors.push(detector);
  }
  for (const [type, patterns] of Object.entries(options.patterns ?? {})) {
    assertType(type, 'patterns');
    detectors.push(...patternDetectors(type, patterns));
  }
  return detectors;
}

function resolveStrategy(option: RedactOptions['strategy']): Config['strategyFor'] {
  if (option === undefined) return () => 'token';
  if (typeof option === 'string' || typeof option === 'function') {
    assertStrategy(option, 'strategy');
    return () => option;
  }
  if (typeof option !== 'object' || option === null) assertStrategy(option, 'strategy');
  const byType = new Map<string, Strategy>();
  for (const [type, strategy] of Object.entries(option)) {
    if (strategy === undefined) continue;
    if (type !== 'default') assertType(type, 'strategy');
    assertStrategy(strategy, `strategy.${type}`);
    byType.set(type, strategy);
  }
  const fallback = byType.get('default') ?? 'token';
  return (type) => byType.get(type) ?? fallback;
}

function resolveAllow(allow: RedactOptions['allow'] = []): Config['isAllowed'] {
  const literals = new Set<string>();
  const patterns: RegExp[] = [];
  for (const entry of allow) {
    if (typeof entry === 'string') literals.add(entry.toLowerCase());
    else if (entry instanceof RegExp) patterns.push(withFlags(entry, '', 'gy'));
    else invalid('allow must contain strings or regular expressions');
  }
  return (value) => literals.has(value.toLowerCase()) || patterns.some((p) => p.test(value));
}

/** One key per process, so that fingerprints agree between redactors unless a key is given. */
let processKey: string | undefined;

function resolveHash(options: RedactOptions['hash'] = {}): Pick<Config, 'hash' | 'isHash'> {
  if (typeof options !== 'object' || options === null) invalid('hash must be an object');
  const { key, length = 8, format = (type, digest) => `[${type}:${digest}]`, normalize } = options;
  if (key !== undefined && (typeof key !== 'string' || key === '')) {
    invalid('hash.key must be a non-empty string');
  }
  if (!Number.isInteger(length) || length < 4 || length > 64) {
    invalid('hash.length must be an integer from 4 to 64');
  }
  if (typeof format !== 'function') invalid('hash.format must be a function');
  const prepare =
    normalize ??
    ((value: string, type: EntityType) => (type === 'EMAIL' ? value.toLowerCase() : value));
  let hmac: ((message: string) => string) | undefined;
  const shapes = new Map<EntityType, RegExp | null>();
  const isHash = (type: EntityType, value: string): boolean => {
    let shape = shapes.get(type);
    if (shape === undefined) {
      const marker = '\u0000'.repeat(length);
      const sample = String(format(type, marker));
      shape = sample.includes(marker)
        ? new RegExp(`^${sample.split(marker).map(escapeRegExp).join(`[0-9a-f]{${length}}`)}$`)
        : null;
      shapes.set(type, shape);
    }
    return shape?.test(value) ?? false;
  };
  const hash = (type: EntityType, value: string): string => {
    hmac ??= hmacSha256(key ?? (processKey ??= `${randomSeed()}${randomSeed()}`));
    // The type is part of the message, so equal strings of different types differ.
    const replacement = format(type, hmac(`${type}\0${prepare(value, type)}`).slice(0, length));
    if (typeof replacement !== 'string' || replacement === '') {
      throw new RedactoError('REPLACEMENT_FAILED', 'hash.format must return a non-empty string');
    }
    return replacement;
  };
  return { hash, isHash };
}

const keyName = (key: string): string => key.toLowerCase().replace(/[-_\s]/g, '');

function resolveKeys(keys: RedactOptions['keys']): Config['keyType'] {
  if (keys === undefined) return undefined;
  if (typeof keys !== 'object' || keys === null) invalid('keys must be an object');
  const names = new Map<string, EntityType>();
  const patterns: [RegExp, EntityType][] = [];
  for (const [type, entries] of Object.entries(keys)) {
    assertType(type, 'keys');
    if (!Array.isArray(entries)) invalid(`keys.${type} must be an array`);
    for (const entry of entries as unknown[]) {
      if (typeof entry === 'string') names.set(keyName(entry), type);
      else if (entry instanceof RegExp) patterns.push([withFlags(entry, '', 'gy'), type]);
      else invalid(`keys.${type} must contain strings or regular expressions`);
    }
  }
  if (names.size === 0 && patterns.length === 0) return undefined;
  return (path) => {
    // The property nearest to the value decides, then the ones above it.
    for (let i = path.length - 1; i >= 0; i--) {
      const key = path[i];
      if (typeof key !== 'string') continue;
      const type = names.get(keyName(key)) ?? patterns.find(([pattern]) => pattern.test(key))?.[1];
      if (type !== undefined) return type;
    }
    return undefined;
  };
}

function resolveConfig(options: RedactOptions): Config {
  if (typeof options !== 'object' || options === null) invalid('options must be an object');
  const { minScore = 0.5, label = defaultLabel, mask, fakers = {} } = options;
  if (typeof minScore !== 'number' || !(minScore >= 0 && minScore <= 1)) {
    invalid('minScore must be a number between 0 and 1');
  }
  if (mask?.char !== undefined && mask.char.length === 0) invalid('mask.char must not be empty');
  for (const type of Object.keys(fakers)) assertType(type, 'fakers');
  return {
    detectors: resolveDetectors(options),
    strategyFor: resolveStrategy(options.strategy),
    isAllowed: resolveAllow(options.allow),
    minScore,
    propagateNames: options.propagateNames ?? true,
    seed: options.seed === undefined ? randomSeed() : String(options.seed),
    tokenFormat: options.tokenFormat ?? defaultTokenFormat,
    label: typeof label === 'function' ? label : () => label,
    mask,
    fakers,
    ...resolveHash(options.hash),
    keyType: resolveKeys(options.keys),
    circular: (options as { circular?: string }).circular,
  };
}

/** Turns the raw matches of one detector into entities, dropping unusable ones. */
function collect(
  config: Config,
  detector: Detector | AsyncDetector,
  matches: Iterable<DetectorMatch>,
  text: string,
  found: DetectedEntity[],
): void {
  for (const match of matches) {
    const { start, end } = match;
    const inBounds =
      Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end <= text.length;
    if (!inBounds || start >= end) continue;
    const score = match.score ?? detector.score ?? DEFAULT_SCORE;
    if (score < config.minScore) continue;
    const value = text.slice(start, end);
    if (config.isAllowed(value)) continue;
    const type = match.type ?? detector.type;
    found.push({ type, value, start, end, score, detector: match.detector ?? detector.name });
  }
}

function detectorFailed(detector: { name: string }, cause: unknown): RedactoError {
  if (cause instanceof RedactoError) return cause;
  return new RedactoError('DETECTOR_FAILED', `Detector "${detector.name}" threw an error`, {
    cause,
  });
}

function assertText(text: unknown): asserts text is string {
  if (typeof text !== 'string') {
    throw new RedactoError('INVALID_INPUT', `Expected a string, got ${typeof text}`);
  }
}

function runDetectors(config: Config, text: string): DetectedEntity[] {
  assertText(text);
  const found: DetectedEntity[] = [];
  for (const detector of config.detectors) {
    let matches: DetectorMatch[];
    try {
      const result: unknown = detector.detect(text);
      if (isAsyncResult(result)) {
        // Nobody will await it; make sure a rejection does not go unhandled.
        if (result instanceof Promise) result.catch(() => undefined);
        throw new RedactoError(
          'ASYNC_REQUIRED',
          `Detector "${detector.name}" is asynchronous. Use redactAsync, detectAsync or redactObjectAsync.`,
        );
      }
      // Materialise inside the try block so errors from generators are caught too.
      matches = [...(result as Iterable<DetectorMatch>)];
    } catch (cause) {
      throw detectorFailed(detector, cause);
    }
    collect(config, detector, matches, text, found);
  }
  return resolveOverlaps(found);
}

function isAsyncResult(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return (
    typeof (value as PromiseLike<unknown>).then === 'function' ||
    Symbol.asyncIterator in (value as object)
  );
}

/** Like {@link runDetectors}, but also awaits asynchronous detectors. They run concurrently. */
async function runDetectorsAsync(config: Config, text: string): Promise<DetectedEntity[]> {
  assertText(text);
  const results = await Promise.all(
    config.detectors.map(async (detector) => {
      try {
        const result = await detector.detect(text);
        const matches: DetectorMatch[] = [];
        for await (const match of result) matches.push(match);
        return matches;
      } catch (cause) {
        throw detectorFailed(detector, cause);
      }
    }),
  );
  const found: DetectedEntity[] = [];
  results.forEach((matches, i) => collect(config, config.detectors[i]!, matches, text, found));
  return resolveOverlaps(found);
}

const nameParts = (name: string): string[] => name.split(/\s+/);

/**
 * Runs the detectors, then adds what only the known person names can tell:
 *
 * - Parts of a known name standing on their own. Once "Sarah Connor" is
 *   known, a bare "Sarah" is sensitive too.
 * - Words that coincide with a fake name in use. If "Olivia Bennett" stands
 *   for someone and a real Olivia shows up later, she needs a replacement of
 *   her own, or restoring would turn her into the wrong person.
 */
function findEntities(
  config: Config,
  text: string,
  index?: MapIndex,
  found: DetectedEntity[] = runDetectors(config, text),
): DetectedEntity[] {
  const extra: DetectedEntity[] = [];
  const person = (start: number, end: number, score: number, detector: string): void => {
    extra.push({ type: 'PERSON', value: text.slice(start, end), start, end, score, detector });
  };

  if (config.propagateNames && KNOWN_NAME_PART_SCORE >= config.minScore) {
    const parts = new Set(index?.knownNameParts());
    for (const entity of found) {
      if (entity.type === 'PERSON') {
        nameParts(entity.value)
          .filter(isNamePart)
          .forEach((word) => parts.add(word));
      }
    }
    for (const { start, end } of termsDetector('PERSON', [...parts], true)?.detect(text) ?? []) {
      if (!config.isAllowed(text.slice(start, end))) {
        person(start, end, KNOWN_NAME_PART_SCORE, 'name/known-part');
      }
    }
  }

  const fakeWords = index?.fakeNameWords() ?? [];
  if (index && fakeWords.length > 0) {
    // Full fake names are listed too, so that their own words are not flagged.
    const guard = termsDetector('PERSON', [...index.fakeFullNames(), ...fakeWords], true)!;
    for (const { start, end } of guard.detect(text)) {
      if (!/\s/.test(text.slice(start, end))) person(start, end, 1, FAKE_NAME_COLLISION);
    }
    // A fake word glued to a detected value ("Olivia" in "Oliviajane@acme.io")
    // becomes a word of its own once that value is replaced, so it counts too.
    const fake = new Set(fakeWords);
    for (const { start, end } of found) {
      const before = /\p{Lu}\p{Ll}+$/u.exec(text.slice(Math.max(0, start - 64), start))?.[0];
      if (before && fake.has(before) && !isWordChar(text, start - before.length, true)) {
        person(start - before.length, start, 1, FAKE_NAME_COLLISION);
      }
      const after = /^\p{Lu}\p{Ll}+/u.exec(text.slice(end, end + 64))?.[0];
      if (after && fake.has(after) && !isWordChar(text, end + after.length)) {
        person(end, end + after.length, 1, FAKE_NAME_COLLISION);
      }
    }
  }

  return extra.length > 0 ? resolveOverlaps([...found, ...extra]) : found;
}

/** Finds a replacement that collides with nothing, or gives up loudly. */
function uniqueReplacement(
  generate: (attempt: number) => string | undefined,
  isTaken: (candidate: string, attempt: number) => boolean,
  type: EntityType,
): string | undefined {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const candidate = generate(attempt);
    if (candidate === undefined) return undefined;
    if (typeof candidate !== 'string' || candidate === '') {
      throw new RedactoError(
        'REPLACEMENT_FAILED',
        `The replacer for ${type} must return a non-empty string`,
      );
    }
    if (!isTaken(candidate, attempt)) return candidate;
  }
  throw new RedactoError(
    'REPLACEMENT_FAILED',
    `Could not produce a unique replacement for a ${type} value after ${MAX_ATTEMPTS} attempts`,
  );
}

/**
 * Redacts `text`, recording replacements in `index`. `detected` is the raw
 * detector output when it was obtained beforehand, as the async path does.
 */
function redactText(
  config: Config,
  text: string,
  index: MapIndex,
  detected?: DetectedEntity[],
): { text: string; entities: RedactedEntity[] } {
  assertText(text);
  index.noteText(text);
  const entities: RedactedEntity[] = [];
  const pieces: string[] = [];
  let cursor = 0;

  const isTaken = (candidate: string): boolean =>
    index.hasReplacement(candidate) || text.includes(candidate);

  let lookalikes: Set<string> | undefined;
  const token = (type: EntityType): string => {
    // A token must not already occur in the text, not even in a form that
    // lenient restoring would accept, or restoring would corrupt that text.
    for (let n = index.count(type) + 1; ; n++) {
      const candidate = config.tokenFormat(type, n);
      if (isTaken(candidate)) continue;
      const canonical = canonicalToken(candidate);
      if (canonical === undefined) return candidate;
      lookalikes ??= tokenLookalikes(text);
      if (!lookalikes.has(canonical)) return candidate;
    }
  };

  const generated = (type: EntityType, value: string, replacer: Replacer | undefined): string => {
    if (!replacer) return token(type);
    const number = index.count(type) + 1;
    const replacement = uniqueReplacement(
      (attempt) => {
        const rng = createRng(`${config.seed}|${type}|${number}|${attempt}`);
        return replacer({ type, value, index: number, attempt, rng });
      },
      (candidate, attempt) => {
        if (candidate === value || isTaken(candidate)) return true;
        if (type !== 'PERSON') return false;
        // A fake name should not reuse a word that means something else in this
        // conversation, and ideally shares no word with another fake name.
        return nameParts(candidate).some(
          (part) =>
            (attempt < UNSEEN_NAME_ATTEMPTS && (index.hasSeenWord(part) || text.includes(part))) ||
            (attempt < DISTINCT_NAME_PART_ATTEMPTS && index.hasPersonPart(part)),
        );
      },
      type,
    );
    return replacement ?? token(type);
  };

  /**
   * The replacement recorded for a value, creating and recording one if needed.
   *
   * `fits` tells whether a replacement can be restored at the position in
   * question. A replacement made of letters or digits cannot when the value
   * is glued to more letters or digits ("…Kennedy123"), because restoring
   * matches whole words. Such an occurrence gets a token instead.
   */
  const reversible = (
    type: EntityType,
    value: string,
    strategy: Strategy,
    fits: (replacement: string) => boolean = () => true,
  ): string => {
    const known = index.lookup(type, value);
    const usable = known.find(fits);
    if (usable !== undefined) return usable;

    let replacement: string | undefined;
    if (known.length === 0 && strategy === 'fake') {
      // A bare "Sarah" becomes the first name of the fake that stands for Sarah Connor.
      const aligned = type === 'PERSON' ? index.alignedNamePart(value) : undefined;
      if (aligned !== undefined && !isTaken(aligned)) replacement = aligned;
      else {
        const faker = config.fakers[type] ?? builtinFakers[type];
        replacement = generated(type, value, faker);
      }
    } else if (known.length === 0 && typeof strategy === 'function') {
      replacement = generated(type, value, strategy);
    }
    if (replacement === undefined || !fits(replacement)) replacement = token(type);
    index.add({ replacement, original: value, type });
    return replacement;
  };

  /** Whether `replacement` stays a whole word when put in place of `text[start, end)`. */
  const fitsAt =
    (start: number, end: number) =>
    (replacement: string): boolean =>
      !(isWordChar(text, start, true) && isWordChar(replacement, 0)) &&
      !(isWordChar(text, end) && isWordChar(replacement, replacement.length, true));

  const found = findEntities(config, text, index, detected).filter(
    // Text that was redacted before (e.g. chat history) is left alone, unless it
    // is a lone word that is more likely a real name than an earlier fake.
    (entity) => entity.detector === FAKE_NAME_COLLISION || !index.hasReplacement(entity.value),
  );

  // Full names get their fakes first, so that a bare "Sarah" appearing before
  // "Sarah Connor" in the same text can still line up with it.
  const personStrategy = config.strategyFor('PERSON');
  if (personStrategy === 'fake' && config.propagateNames) {
    for (const entity of found) {
      if (entity.type === 'PERSON' && nameParts(entity.value).length >= 2) {
        reversible(entity.type, entity.value, personStrategy);
      }
    }
  }

  for (const entity of found) {
    const strategy = config.strategyFor(entity.type);
    let replacement: string;
    if (strategy === 'label') replacement = config.label(entity.type);
    else if (strategy === 'mask') replacement = maskValue(entity.value, config.mask);
    else if (strategy === 'hash') replacement = config.hash(entity.type, entity.value);
    else {
      replacement = reversible(
        entity.type,
        entity.value,
        strategy,
        fitsAt(entity.start, entity.end),
      );
    }

    pieces.push(text.slice(cursor, entity.start), replacement);
    cursor = entity.end;
    const isReversible = strategy !== 'label' && strategy !== 'mask' && strategy !== 'hash';
    entities.push({ ...entity, replacement, reversible: isReversible });
  }

  pieces.push(text.slice(cursor));
  return { text: pieces.join(''), entities };
}

/**
 * Creates a reusable redactor. Options are validated and compiled once, so
 * prefer this over {@link redact} when processing many texts.
 */
export function createRedactor(options: RedactOptions = {}): Redactor {
  const config = resolveConfig(options);

  const run = (text: string, index: MapIndex, detected?: DetectedEntity[]): RedactResult => {
    const result = redactText(config, text, index, detected);
    return { ...result, map: index.toMap() };
  };
  const walk = {
    numbers: config.keyType && ((path: (string | number)[]) => config.keyType!(path) !== undefined),
    circular: config.circular,
  };
  /** A value under a sensitive property name is one entity, whatever it contains. */
  const keyed = (text: string, path: (string | number)[]): DetectedEntity[] | undefined => {
    const type = config.keyType?.(path);
    if (type === undefined) return undefined;
    // Nothing to hide, or hidden already by an earlier pass over the same entry.
    if (text === '' || (config.strategyFor(type) === 'hash' && config.isHash(type, text)))
      return [];
    return [{ type, value: text, start: 0, end: text.length, score: 1, detector: KEY_DETECTOR }];
  };
  const runObject = <T>(value: T, index: MapIndex): RedactObjectResult<T> => {
    const result = redactObjectWith(
      value,
      (text, path) => redactText(config, text, index, keyed(text, path)),
      walk,
    );
    return { ...result, map: index.toMap() };
  };
  // Detection is awaited first, for every string. Replacing then happens in
  // one synchronous step, so concurrent calls cannot interleave in the map.
  const runAsync = async (text: string, index: () => MapIndex): Promise<RedactResult> =>
    run(text, index(), await runDetectorsAsync(config, text));
  const runObjectAsync = async <T>(
    value: T,
    index: () => MapIndex,
  ): Promise<RedactObjectResult<T>> => {
    const texts: [string, (string | number)[]][] = [];
    mapStrings(
      value,
      (text, path) => {
        texts.push([text, path]);
        return text;
      },
      walk,
    );
    const detected: DetectedEntity[][] = [];
    for (const [text, path] of texts) {
      detected.push(keyed(text, path) ?? (await runDetectorsAsync(config, text)));
    }
    const target = index();
    let next = 0;
    const result = redactObjectWith(
      value,
      (text) => redactText(config, text, target, detected[next++]),
      walk,
    );
    return { ...result, map: target.toMap() };
  };

  const redactor: Redactor = {
    detect: (text) => findEntities(config, text),
    detectAsync: async (text) =>
      findEntities(config, text, undefined, await runDetectorsAsync(config, text)),
    redact: (text, call: RedactCallOptions = {}) => run(text, new MapIndex(call.map)),
    redactAsync: (text, call: RedactCallOptions = {}) =>
      runAsync(text, () => new MapIndex(call.map)),
    redactObject: (value, call: RedactCallOptions = {}) => runObject(value, new MapIndex(call.map)),
    redactObjectAsync: (value, call: RedactCallOptions = {}) =>
      runObjectAsync(value, () => new MapIndex(call.map)),
    session: (initial?: RedactionMap): Session => {
      const index = new MapIndex(initial);
      return {
        get map() {
          return index.toMap();
        },
        redact: (text) => run(text, index),
        redactAsync: (text) => runAsync(text, () => index),
        redactObject: (value) => runObject(value, index),
        redactObjectAsync: (value) => runObjectAsync(value, () => index),
        restore: (text, restoreOptions) => restore(text, index.toMap(), restoreOptions),
        restoreObject: (value, restoreOptions) =>
          restoreObject(value, index.toMap(), restoreOptions),
        restoreStream: (restoreOptions) => createRestoreStream(index.toMap(), restoreOptions),
      };
    },
  };
  return redactor;
}

/**
 * Replaces sensitive values in `text` and returns the redacted text together
 * with the map needed to restore it.
 *
 * @example
 * const { text, map } = redact('Mail jane@acme.io');
 * // text === 'Mail [EMAIL_1]'
 * restore(text, map); // 'Mail jane@acme.io'
 */
export function redact(
  text: string,
  options: RedactOptions & RedactCallOptions = {},
): RedactResult {
  const { map, ...rest } = options;
  return createRedactor(rest).redact(text, { map });
}

/** Finds sensitive values in `text` without changing it. */
export function detect(text: string, options: RedactOptions = {}): DetectedEntity[] {
  return createRedactor(options).detect(text);
}

/** Redacts every string inside a JSON-like value, e.g. a list of chat messages. */
export function redactObject<T>(
  value: T,
  options: RedactOptions & RedactCallOptions = {},
): RedactObjectResult<T> {
  const { map, ...rest } = options;
  return createRedactor(rest).redactObject(value, { map });
}

/**
 * Like {@link redact}, for configurations with asynchronous detectors, such
 * as one backed by a local model. Synchronous detectors work here too.
 *
 * @example
 * const { text, map } = await redactAsync(input, { detectors: [...defaultDetectors, ner] });
 */
export async function redactAsync(
  text: string,
  options: RedactOptions & RedactCallOptions = {},
): Promise<RedactResult> {
  const { map, ...rest } = options;
  return createRedactor(rest).redactAsync(text, { map });
}

/** Like {@link detect}, for configurations with asynchronous detectors. */
export async function detectAsync(
  text: string,
  options: RedactOptions = {},
): Promise<DetectedEntity[]> {
  return createRedactor(options).detectAsync(text);
}

/** Like {@link redactObject}, for configurations with asynchronous detectors. */
export async function redactObjectAsync<T>(
  value: T,
  options: RedactOptions & RedactCallOptions = {},
): Promise<RedactObjectResult<T>> {
  const { map, ...rest } = options;
  return createRedactor(rest).redactObjectAsync(value, { map });
}
