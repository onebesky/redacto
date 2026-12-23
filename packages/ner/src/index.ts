// The few redacto types used here are repeated so that this package builds on
// its own. The tests check them against the real ones.
type EntityType = string;
interface DetectorMatch {
  start: number;
  end: number;
  type?: EntityType;
  score?: number;
}
interface AsyncDetector {
  readonly name: string;
  readonly type: EntityType;
  detect(text: string): Promise<DetectorMatch[]>;
}

/** One token as a token-classification model labels it. */
export interface ClassifiedToken {
  /** The text of the token, e.g. `Sarah`, `##son` or `▁Connor`. */
  word: string;
  /** The label, e.g. `B-PER`, `I-PER` or `O`. */
  entity: string;
  /** Confidence between 0 and 1. */
  score: number;
}

/**
 * Labels every token of a text, in reading order. A Transformers.js
 * `token-classification` pipeline has this shape.
 */
export type TokenClassifier = (
  text: string,
  options: { ignore_labels: string[] },
) => Promise<ClassifiedToken[]>;

export interface NerDetectorOptions {
  /**
   * The model: an id on the Hugging Face hub or the path of a local folder.
   * It must be a token-classification model with ONNX weights.
   * @default 'Xenova/bert-base-NER'
   */
  model?: string;
  /**
   * Which model labels to report, and as what entity type. Labels are given
   * without their `B-`/`I-` prefix. Labels that are not listed are ignored.
   * @default { PER: 'PERSON' }
   */
  labels?: Readonly<Record<string, EntityType>>;
  /** Ignore entities the model is less sure about than this (0–1). @default 0.5 */
  minScore?: number;
  /**
   * Options passed to the Transformers.js `pipeline()` call, for example
   * `{ local_files_only: true }`. The 8-bit quantized weights (`dtype: 'q8'`)
   * are used unless you set `dtype`; `'fp32'` loads the full-size ones.
   */
  pipelineOptions?: Readonly<Record<string, unknown>>;
  /**
   * Bring your own classifier in place of loading `model` with
   * Transformers.js. It must return every token, including those labelled `O`.
   */
  classifier?: TokenClassifier;
  /**
   * Longest piece of text, in characters, handed to the model at once. Longer
   * texts are split at paragraph, sentence or word boundaries.
   * @default 1000
   */
  maxChunkLength?: number;
  /** Detector name reported on entities. @default 'ner' */
  name?: string;
}

export interface NerDetector extends AsyncDetector {
  /**
   * Loads the model now and not on first use. The first load downloads the
   * model unless it is already cached or `model` is a local folder.
   */
  load(): Promise<void>;
}

export const DEFAULT_MODEL = 'Xenova/bert-base-NER';

const TRANSFORMERS = '@huggingface/transformers';
/** How far ahead of the reading position a token is searched for. */
const LOOKAHEAD = 48;
const TYPE_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

const isWordChar = (char: string | undefined): boolean =>
  char !== undefined && /[\p{L}\p{N}\p{M}]/u.test(char);

/** Case and accents removed, one character in and one out, so positions stay aligned. */
const fold = (text: string): string =>
  Array.from(text, (char) =>
    char.length === 1 ? (char.normalize('NFD')[0] ?? char).toLowerCase().charAt(0) || char : char,
  ).join('');

/** The token as it appears in the text: word-piece and sentence-piece markers removed. */
function surface(word: string): { text: string; continuesWord: boolean } {
  const continuesWord = word.startsWith('##');
  const text = (continuesWord ? word.slice(2) : word).replace(/^[\u2581\u0120]+/, '').trim();
  return { text, continuesWord };
}

function splitLabel(entity: string): { prefix: string; tag: string } {
  const prefix = entity[0]!;
  return entity[1] === '-' && 'BIES'.includes(prefix)
    ? { prefix, tag: entity.slice(2) }
    : { prefix: 'I', tag: entity };
}

interface Span {
  start: number;
  end: number;
  tag: string;
  scores: number[];
  closed: boolean;
}

/**
 * Finds the labelled tokens in `text` and joins neighbouring ones into
 * spans. Returns the spans and how much of the text the tokens covered; a
 * model that truncates long input covers only the beginning.
 */
export function alignTokens(
  text: string,
  tokens: readonly ClassifiedToken[],
): { spans: Span[]; covered: number } {
  const folded = fold(text);
  const spans: Span[] = [];
  let cursor = 0;
  let open: Span | undefined;

  for (const token of tokens) {
    const { text: word, continuesWord } = surface(token.word);
    if (word === '') continue;
    const limit = cursor + LOOKAHEAD + word.length;
    let at = text.slice(0, limit).indexOf(word, cursor);
    if (at < 0) at = folded.slice(0, limit).indexOf(fold(word), cursor);
    if (at < 0) {
      // Not in the text as written, e.g. an unknown-token placeholder.
      open = undefined;
      continue;
    }
    const start = at;
    const end = at + word.length;
    cursor = end;

    const { prefix, tag } = splitLabel(token.entity);
    if (tag === 'O') {
      // The rest of a word that started as a name still belongs to it.
      if (open && !open.closed && (continuesWord || start === open.end) && isWordChar(word[0])) {
        open.end = end;
      } else {
        open = undefined;
      }
      continue;
    }
    const gap = open ? text.slice(open.end, start) : '';
    const joins =
      open !== undefined &&
      !open.closed &&
      open.tag === tag &&
      prefix !== 'B' &&
      prefix !== 'S' &&
      /^[ \t\u00a0]*$/.test(gap);
    const sameWord = open !== undefined && open.tag === tag && start === open.end;
    if (open && (joins || sameWord)) {
      open.end = end;
      open.scores.push(token.score);
      if (prefix === 'E') open.closed = true;
    } else {
      open = { start, end, tag, scores: [token.score], closed: prefix === 'S' };
      spans.push(open);
    }
  }

  // "Müller-Schmidt" and "O'Brien" are one name, however the model labels the mark.
  const joined: Span[] = [];
  for (const span of spans) {
    const previous = joined.at(-1);
    if (previous?.tag === span.tag && /^['\u2019-]$/.test(text.slice(previous.end, span.start))) {
      previous.end = span.end;
      previous.scores.push(...span.scores);
    } else {
      joined.push(span);
    }
  }

  // Never report half a word: "Priy" alone would leave "anka" in the text.
  for (const span of joined) {
    while (isWordChar(text[span.start - 1]) && isWordChar(text[span.start])) span.start--;
    while (isWordChar(text[span.end]) && isWordChar(text[span.end - 1])) span.end++;
  }
  return { spans: joined, covered: cursor };
}

/** Splits `text` into pieces of at most `size` characters, at the best boundary available. */
export function chunkText(text: string, size: number): { start: number; end: number }[] {
  const chunks: { start: number; end: number }[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const piece = text.slice(start, end);
      const half = Math.floor(size / 2);
      const boundary = [/\n\s*\n/g, /[.!?]\s+/g, /\s+/g]
        .map((pattern) => {
          let last = -1;
          for (const match of piece.matchAll(pattern)) last = match.index + match[0].length;
          return last;
        })
        .find((position) => position > half);
      if (boundary !== undefined) end = start + boundary;
      // Do not cut a surrogate pair in two.
      else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    }
    chunks.push({ start, end });
    start = end;
  }
  return chunks;
}

function validate(options: NerDetectorOptions): void {
  const fail = (message: string): never => {
    throw new TypeError(`redacto-ner: ${message}`);
  };
  const { labels, minScore, maxChunkLength, classifier, model } = options;
  if (labels !== undefined) {
    if (typeof labels !== 'object' || labels === null) fail('labels must be an object');
    for (const [label, type] of Object.entries(labels)) {
      if (typeof type !== 'string' || !TYPE_NAME.test(type)) {
        fail(`labels.${label} must be an entity type in UPPER_SNAKE_CASE`);
      }
    }
  }
  if (minScore !== undefined && !(minScore >= 0 && minScore <= 1)) {
    fail('minScore must be between 0 and 1');
  }
  if (maxChunkLength !== undefined && !(Number.isInteger(maxChunkLength) && maxChunkLength >= 16)) {
    fail('maxChunkLength must be an integer of at least 16');
  }
  if (classifier !== undefined && typeof classifier !== 'function') {
    fail('classifier must be a function');
  }
  if (model !== undefined && (typeof model !== 'string' || model === '')) {
    fail('model must be a non-empty string');
  }
}

/**
 * Creates a detector that finds names with a local named-entity model. The
 * model runs on this machine; the text is not sent anywhere.
 *
 * The detector is asynchronous, so use it with `redactAsync`, `detectAsync`,
 * `redactObjectAsync` or the same methods of a redactor or session.
 *
 * @example
 * import { defaultDetectors, redactAsync } from '@skybearlabs/redacto';
 * import { nerDetector } from '@skybearlabs/redacto-ner';
 *
 * const ner = nerDetector();
 * const { text, map } = await redactAsync('Thanks, Priyanka!', {
 *   detectors: [...defaultDetectors, ner],
 * });
 */
export function nerDetector(options: NerDetectorOptions = {}): NerDetector {
  validate(options);
  const {
    model = DEFAULT_MODEL,
    labels = { PER: 'PERSON' },
    minScore = 0.5,
    maxChunkLength = 1000,
    name = 'ner',
  } = options;
  const types = new Map(Object.entries(labels));

  let loading: Promise<TokenClassifier> | undefined;
  const load = (): Promise<TokenClassifier> => {
    if (options.classifier) return Promise.resolve(options.classifier);
    loading ??= (async () => {
      let transformers: { pipeline: (...args: unknown[]) => Promise<unknown> };
      try {
        transformers = (await import(TRANSFORMERS)) as typeof transformers;
      } catch (cause) {
        throw new Error(
          `redacto-ner needs the ${TRANSFORMERS} package to load a model: npm install ${TRANSFORMERS}`,
          { cause },
        );
      }
      const pipe = await transformers.pipeline('token-classification', model, {
        dtype: 'q8',
        ...options.pipelineOptions,
      });
      return pipe as TokenClassifier;
    })();
    // A failed load, such as a download that was interrupted, can be retried.
    loading.catch(() => (loading = undefined));
    return loading;
  };

  // One text at a time: the model is not asked to run concurrent requests.
  let queue: Promise<unknown> = Promise.resolve();
  const classify = (text: string): Promise<ClassifiedToken[]> => {
    const run = queue.then(async () => (await load())(text, { ignore_labels: [] }));
    queue = run.catch(() => undefined);
    return run;
  };

  async function detect(text: string): Promise<DetectorMatch[]> {
    const matches: DetectorMatch[] = [];
    for (const chunk of chunkText(text, maxChunkLength)) {
      let from = chunk.start;
      while (from < chunk.end) {
        const piece = text.slice(from, chunk.end);
        if (piece.trim() === '') break;
        const tokens = await classify(piece);
        if (!Array.isArray(tokens)) {
          throw new TypeError('redacto-ner: the classifier did not return a list of tokens');
        }
        const { spans, covered } = alignTokens(piece, tokens);
        for (const span of spans) {
          const type = types.get(span.tag);
          const score = span.scores.reduce((sum, value) => sum + value, 0) / span.scores.length;
          if (type === undefined || !(score >= minScore)) continue;
          matches.push({ start: from + span.start, end: from + span.end, type, score });
        }
        // A model reads a limited number of tokens. If it stopped early, go on
        // from the last word boundary it reached.
        const rest = piece.slice(covered);
        if (covered === 0 || rest.trim() === '') break;
        const boundary = piece.slice(0, covered).search(/\s\S*$/);
        from += boundary > 0 ? boundary + 1 : covered;
      }
    }
    return matches;
  }

  return {
    name,
    type: 'PERSON',
    detect,
    load: async () => {
      await load();
    },
  };
}
