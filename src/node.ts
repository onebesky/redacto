import { readFile, writeFile } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { extname } from 'node:path';
import { RedactoError } from './errors.js';
import { createLogRedactor, type LogRedactorOptions } from './log.js';
import { createRedactor } from './redact.js';
import { restore, restoreObject } from './restore.js';
import type {
  RedactCallOptions,
  RedactedEntity,
  RedactionMap,
  RedactOptions,
  RestoreOptions,
} from './types.js';

export * from './index.js';

/**
 * How a file's content is treated.
 *
 * - `text` – redact the content as one string
 * - `json` – parse it and redact only string values, so the result stays valid JSON
 * - `auto` – `json` for `.json` files, otherwise `text`
 */
export type FileFormat = 'auto' | 'text' | 'json';

export interface FileOptions {
  /** @default 'auto' */
  format?: FileFormat;
  /** @default 'utf8' */
  encoding?: BufferEncoding;
  /** Write the result to this path. The map is never written by this option. */
  output?: string;
}

export interface RedactFileResult {
  /** The redacted file content. */
  text: string;
  map: RedactionMap;
  entities: RedactedEntity[];
}

function isJson(path: string, format: FileFormat = 'auto'): boolean {
  return format === 'json' || (format === 'auto' && extname(path).toLowerCase() === '.json');
}

function parseJson(content: string, path: string): unknown {
  try {
    return JSON.parse(content);
  } catch (cause) {
    throw new RedactoError('INVALID_INPUT', `${path} is not valid JSON`, { cause });
  }
}

/** Redacts JSON text value by value, preserving its indentation. */
export function redactJsonText(
  content: string,
  options: RedactOptions & RedactCallOptions = {},
  path = 'input',
): RedactFileResult {
  const { map, ...rest } = options;
  const result = createRedactor(rest).redactObject(parseJson(content, path), { map });
  return { text: stringifyLike(content, result.value), map: result.map, entities: result.entities };
}

/** Restores JSON text value by value, preserving its indentation. */
/** Like {@link redactJsonText}, also running asynchronous detectors. */
export async function redactJsonTextAsync(
  content: string,
  options: RedactOptions & RedactCallOptions = {},
  path = 'input',
): Promise<RedactFileResult> {
  const { map, ...rest } = options;
  const result = await createRedactor(rest).redactObjectAsync(parseJson(content, path), { map });
  return { text: stringifyLike(content, result.value), map: result.map, entities: result.entities };
}

export function restoreJsonText(
  content: string,
  map: RedactionMap,
  options?: RestoreOptions,
  path = 'input',
): string {
  return stringifyLike(content, restoreObject(parseJson(content, path), map, options));
}

/** Serialises `value` with the indentation and trailing newline of `sample`. */
function stringifyLike(sample: string, value: unknown): string {
  const indent = /^[[{]\r?\n([ \t]+)/.exec(sample)?.[1];
  return JSON.stringify(value, null, indent) + (sample.endsWith('\n') ? '\n' : '');
}

/**
 * Reads a text or JSON file and redacts its content.
 *
 * @example
 * const { text, map } = await redactFile('ticket.txt', { strategy: 'fake' });
 */
export async function redactFile(
  path: string,
  options: RedactOptions & RedactCallOptions & FileOptions = {},
): Promise<RedactFileResult> {
  const { format, encoding = 'utf8', output, map, ...rest } = options;
  const content = await readFile(path, encoding);
  // The async path runs every kind of detector, including model-backed ones.
  const result = isJson(path, format)
    ? await redactJsonTextAsync(content, { ...rest, map }, path)
    : await createRedactor(rest).redactAsync(content, { map });
  if (output !== undefined) await writeFile(output, result.text, encoding);
  return result;
}

/** Reads a redacted text or JSON file and returns its content with originals restored. */
export async function restoreFile(
  path: string,
  map: RedactionMap,
  options: RestoreOptions & FileOptions = {},
): Promise<string> {
  const { format, encoding = 'utf8', output, ...rest } = options;
  const content = await readFile(path, encoding);
  const text = isJson(path, format)
    ? restoreJsonText(content, map, rest, path)
    : restore(content, map, rest);
  if (output !== undefined) await writeFile(output, text, encoding);
  return text;
}

/**
 * Creates a Node.js transform stream that redacts logs line by line, for
 * example between an application and its log file. Lines holding JSON are
 * redacted as structured data. Memory use does not grow with the input.
 *
 * @example
 * app.stdout.pipe(createLogTransform()).pipe(fs.createWriteStream('app.log'));
 */
export function createLogTransform(options: LogRedactorOptions = {}): Transform {
  const redactLog = createLogRedactor(options);
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const lines = (text: string, last: boolean): string => {
    pending += text;
    const parts = pending.split('\n');
    pending = last ? '' : parts.pop()!;
    return parts
      .map((part, i) => {
        const isLast = last && i === parts.length - 1;
        if (isLast && part === '') return '';
        const carriage = part.endsWith('\r') ? '\r' : '';
        const line = carriage ? part.slice(0, -1) : part;
        return redactLog.line(line) + carriage + (isLast ? '' : '\n');
      })
      .join('');
  };
  return new Transform({
    transform(chunk: Buffer | string, _encoding, callback) {
      callback(null, lines(typeof chunk === 'string' ? chunk : decoder.write(chunk), false));
    },
    flush(callback) {
      callback(null, lines(decoder.end(), true));
    },
  });
}
