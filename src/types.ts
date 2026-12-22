/** Entity types produced by the built-in detectors. */
export type BuiltinEntityType =
  | 'EMAIL'
  | 'PHONE'
  | 'CREDIT_CARD'
  | 'IBAN'
  | 'US_SSN'
  | 'IP_ADDRESS'
  | 'MAC_ADDRESS'
  | 'URL'
  | 'SECRET'
  | 'PERSON'
  | 'UUID'
  | 'DATE';

/**
 * An entity type. Built-in types autocomplete; any other `UPPER_SNAKE_CASE`
 * string is accepted for custom detectors, terms and patterns.
 */
export type EntityType = BuiltinEntityType | (string & {});

/** Names of the built-in detectors. */
export type BuiltinDetectorName =
  | 'email'
  | 'phone'
  | 'creditCard'
  | 'iban'
  | 'ssn'
  | 'ip'
  | 'mac'
  | 'url'
  | 'secret'
  | 'name'
  | 'uuid'
  | 'date';

/** A span reported by a detector. Offsets are UTF-16 code unit indices. */
export interface DetectorMatch {
  /** Inclusive start offset. */
  start: number;
  /** Exclusive end offset. */
  end: number;
  /** Overrides the detector's default entity type for this match. */
  type?: EntityType;
  /** Overrides the detector's default confidence (0–1) for this match. */
  score?: number;
  /** Overrides the detector name reported on the entity, e.g. to name a sub-rule. */
  detector?: string;
}

/** A pluggable detector. Implement this to teach redacto about new data. */
export interface Detector {
  /** Unique, human-readable name. Reported on every entity it finds. */
  readonly name: string;
  /** Default entity type of the matches, e.g. `EMPLOYEE_ID`. */
  readonly type: EntityType;
  /** Default confidence between 0 and 1. Defaults to `0.8`. */
  readonly score?: number;
  /** Returns every match in `text`. Matches may overlap; redacto resolves that. */
  detect(text: string): Iterable<DetectorMatch>;
}

/**
 * A detector that needs to wait for something, such as a model. It works
 * with `redactAsync`, `detectAsync` and `redactObjectAsync`; the synchronous
 * functions reject it with an `ASYNC_REQUIRED` error.
 */
export interface AsyncDetector {
  readonly name: string;
  readonly type: EntityType;
  readonly score?: number;
  detect(text: string): Promise<Iterable<DetectorMatch>> | AsyncIterable<DetectorMatch>;
}

/** A piece of sensitive data found in the input. */
export interface DetectedEntity {
  type: EntityType;
  /** The original, sensitive value. */
  value: string;
  /** Inclusive start offset in the input text. */
  start: number;
  /** Exclusive end offset in the input text. */
  end: number;
  /** Detector confidence between 0 and 1. */
  score: number;
  /** Name of the detector that found it. */
  detector: string;
}

/** A detected entity together with what it was replaced by. */
export interface RedactedEntity extends DetectedEntity {
  /** The text that replaced `value` in the output. */
  replacement: string;
  /** Whether the replacement was recorded in the map and can be restored. */
  reversible: boolean;
}

/** One replacement recorded in a {@link RedactionMap}. */
export interface MapEntry {
  /** The placeholder or fake value that appears in the redacted text. */
  replacement: string;
  /** The original, sensitive value. */
  original: string;
  type: EntityType;
}

/**
 * The lookup table needed to restore redacted text. It is plain JSON, so it
 * can be stored with `JSON.stringify`.
 *
 * It contains every original value: protect it like the data itself.
 */
export interface RedactionMap {
  version: 1;
  entries: MapEntry[];
}

/** Source of deterministic randomness handed to replacers. */
export interface Rng {
  /** A float in `[0, 1)`. */
  next(): number;
  /** An integer between `min` and `max`, both inclusive. */
  int(min: number, max: number): number;
  /** A random element of `items`. */
  pick<T>(items: readonly T[]): T;
  /** A string of `length` characters drawn from `alphabet`. */
  string(length: number, alphabet: string): string;
}

/** Everything a replacer knows about the value it has to replace. */
export interface ReplaceContext {
  type: EntityType;
  /** The original value. */
  value: string;
  /** 1-based running number of this value within its type. */
  index: number;
  /**
   * 0 on the first call. Increments when the previous result collided with
   * another replacement or with the source text, so the replacer can vary.
   */
  attempt: number;
  /** Seeded generator. Use it instead of `Math.random` to stay reproducible. */
  rng: Rng;
}

/**
 * Produces a replacement for a value: a non-empty string, or `undefined` to
 * let redacto use a token for this value instead.
 */
export type Replacer = (context: ReplaceContext) => string | undefined;

/**
 * How a value is replaced.
 *
 * - `token` – numbered placeholder such as `[EMAIL_1]` (reversible)
 * - `fake` – realistic, unique fake value (reversible)
 * - `label` – type label such as `[EMAIL]` (not reversible)
 * - `mask` – characters replaced by `*` (not reversible)
 * - `hash` – a keyed fingerprint such as `[EMAIL:3f9a2c1b]`. The same value
 *   always gets the same fingerprint, so occurrences can be correlated, for
 *   example across log lines, without storing anything (not reversible)
 * - a function – your own replacement, e.g. backed by faker (reversible)
 */
export type Strategy = 'token' | 'fake' | 'label' | 'mask' | 'hash' | Replacer;

/** A strategy per entity type. `default` covers the types that are not listed. */
export type StrategyByType = { default?: Strategy } & Record<string, Strategy | undefined>;

export interface MaskOptions {
  /** Character used for masking. Defaults to `*`. */
  char?: string;
  /** Number of leading characters left readable. Defaults to `0`. */
  keepStart?: number;
  /** Number of trailing characters left readable. Defaults to `0`. */
  keepEnd?: number;
}

export interface HashOptions {
  /**
   * Secret key for the fingerprints. With the same key, a value gets the same
   * fingerprint in every process and on every machine, so keep the key as
   * safe as the data: whoever has it can test guesses against your output.
   *
   * Without a key, a random one is created per process: fingerprints are
   * then consistent until the process exits and cannot be recomputed later.
   */
  key?: string;
  /** Hex digits of the fingerprint to keep, 4 to 64. @default 8 */
  length?: number;
  /** Formats the replacement. @default (type, digest) => `[${type}:${digest}]` */
  format?: (type: EntityType, digest: string) => string;
  /**
   * Prepares a value before it is fingerprinted, so that spellings you
   * consider equal get the same fingerprint.
   * @default emails are lowercased; other values are used as written
   */
  normalize?: (value: string, type: EntityType) => string;
}

export interface RedactOptions {
  /**
   * How values are replaced, for all types or per type.
   * @default 'token'
   */
  strategy?: Strategy | StrategyByType;
  /**
   * Detectors to run: built-in names and/or your own {@link Detector}s.
   *
   * Note that the built-in `name` detector is a heuristic and misses many
   * names; list the names you know under `terms`. Dates are only redacted
   * when `'date'` or a `dateDetector(...)` is included.
   *
   * Replaces the default set; spread `defaultDetectors` to extend it.
   */
  detectors?: readonly (BuiltinDetectorName | Detector | AsyncDetector)[];
  /**
   * Known sensitive values by entity type. Matched literally, whole-word,
   * and with the highest confidence.
   * @example { PERSON: ['Jane Doe'], PROJECT: ['Apollo'] }
   */
  terms?: Record<string, readonly string[]>;
  /** Whether `terms` match case-sensitively. @default false */
  caseSensitiveTerms?: boolean;
  /**
   * Custom regular expressions by entity type.
   * @example { EMPLOYEE_ID: /\bEMP-\d{6}\b/ }
   */
  patterns?: Record<string, RegExp | readonly RegExp[]>;
  /** Values that must never be redacted. Strings match the whole value, ignoring case. */
  allow?: readonly (string | RegExp)[];
  /**
   * Once a full person name is known, also redact its parts when they appear
   * on their own: after "Sarah Connor", a later "Sarah" or "Connor" is
   * redacted too. With the `fake` strategy the parts line up, so "Sarah"
   * becomes the first name of Sarah Connor's fake.
   * @default true
   */
  propagateNames?: boolean;
  /** Matches below this confidence are ignored. @default 0.5 */
  minScore?: number;
  /**
   * Seed for the `fake` strategy and custom replacers. The same seed and
   * input produce the same output. Random when omitted.
   */
  seed?: string | number;
  /** Formats tokens. @default (type, index) => `[${type}_${index}]` */
  tokenFormat?: (type: EntityType, index: number) => string;
  /** Text used by the `label` strategy. @default (type) => `[${type}]` */
  label?: string | ((type: EntityType) => string);
  /** Settings for the `mask` strategy. */
  mask?: MaskOptions;
  /** Settings for the `hash` strategy. */
  hash?: HashOptions;
  /**
   * Property names whose values are sensitive whatever they contain, by
   * entity type. Used by `redactObject`: every string or number at or below
   * such a property is redacted whole. Names match without regard to case,
   * `-` and `_`, so `api_key` also covers `apiKey` and `API-KEY`.
   * @example { SECRET: ['password', 'authorization'], EMAIL: ['email'] }
   */
  keys?: Record<string, readonly (string | RegExp)[]>;
  /** Fake-value generators by entity type. Override or extend the built-in ones. */
  fakers?: Record<string, Replacer>;
}

export interface RedactCallOptions {
  /**
   * A map from an earlier call. Values already in it keep their replacement,
   * so a whole conversation stays consistent. It is not mutated.
   */
  map?: RedactionMap;
}

export interface RedactResult {
  /** The input with sensitive values replaced. */
  text: string;
  /** Lookup table for {@link restore}. Includes the entries of the map passed in. */
  map: RedactionMap;
  /** What was found, in order of appearance, with offsets into the input. */
  entities: RedactedEntity[];
}

/** An entity found inside a nested value, with the path that leads to it. */
export interface PathEntity extends RedactedEntity {
  /** Keys and array indices from the root to the string containing the entity. */
  path: (string | number)[];
}

export interface RedactObjectResult<T> {
  /** A deep copy of the input with every string redacted. */
  value: T;
  map: RedactionMap;
  entities: PathEntity[];
}

export interface RestoreOptions {
  /**
   * Also restore tokens the model reformatted, such as `[email_1]`,
   * `[EMAIL 1]` or the Markdown-escaped `\[EMAIL\_1\]`.
   * @default true
   */
  lenient?: boolean;
  /**
   * Also restore parts of fake person names used on their own, so a fake
   * "Olivia Bennett" is still restored when the model writes just "Olivia".
   * @default true
   */
  partialNames?: boolean;
}

/** Restores text that arrives in chunks, e.g. a streamed LLM response. */
export interface RestoreStream {
  /** Feeds a chunk and returns the text that is safe to emit so far. */
  write(chunk: string): string;
  /** Returns whatever is still buffered. Call once after the last chunk. */
  end(): string;
}

/** A reusable, immutable redaction configuration. */
export interface Redactor {
  /** Finds sensitive values without replacing them. */
  detect(text: string): DetectedEntity[];
  /** Like `detect`, also running asynchronous detectors. */
  detectAsync(text: string): Promise<DetectedEntity[]>;
  /** Redacts a string. */
  redact(text: string, options?: RedactCallOptions): RedactResult;
  /** Like `redact`, also running asynchronous detectors. */
  redactAsync(text: string, options?: RedactCallOptions): Promise<RedactResult>;
  /** Redacts every string inside a JSON-like value, sharing one map. */
  redactObject<T>(value: T, options?: RedactCallOptions): RedactObjectResult<T>;
  /** Like `redactObject`, also running asynchronous detectors. */
  redactObjectAsync<T>(value: T, options?: RedactCallOptions): Promise<RedactObjectResult<T>>;
  /** Starts a stateful session that accumulates a single map across calls. */
  session(map?: RedactionMap): Session;
}

/** A redaction context that remembers its map, e.g. for one conversation. */
export interface Session {
  /** A snapshot of everything redacted in this session so far. */
  readonly map: RedactionMap;
  redact(text: string): RedactResult;
  redactAsync(text: string): Promise<RedactResult>;
  redactObject<T>(value: T): RedactObjectResult<T>;
  redactObjectAsync<T>(value: T): Promise<RedactObjectResult<T>>;
  restore(text: string, options?: RestoreOptions): string;
  restoreObject<T>(value: T, options?: RestoreOptions): T;
  restoreStream(options?: RestoreOptions): RestoreStream;
}
