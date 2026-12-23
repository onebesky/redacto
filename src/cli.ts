import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import type { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { extname } from 'node:path';
import { parseArgs } from 'node:util';
import { RedactoError } from './errors.js';
import { assertValidMap } from './map.js';
import {
  createLogTransform,
  redactJsonTextAsync,
  restoreJsonText,
  type FileFormat,
} from './node.js';
import { createRedactor } from './redact.js';
import { restore } from './restore.js';
import { defaultDetectors } from './detectors/index.js';
import type {
  AsyncDetector,
  BuiltinDetectorName,
  RedactionMap,
  RedactOptions,
  Strategy,
} from './types.js';

declare const __REDACTO_VERSION__: string;

const HELP = `redacto – offline, reversible redaction of sensitive data

Usage
  redacto redact  [file] [options]   Replace sensitive values
  redacto restore [file] --map <f>   Put the original values back
  redacto detect  [file] [options]   List what would be redacted, as JSON

  Reads standard input when no file is given.

Options
  -o, --output <file>      Write the result to a file instead of standard output
  -m, --map <file>         Map file. redact creates or extends it; restore reads it
  -s, --strategy <name>    token (default), fake, label, mask or hash
      --seed <value>       Make fake values reproducible
  -d, --detectors <list>   Comma-separated detectors to run instead of the defaults
  -t, --term <TYPE=value>  A known sensitive value, e.g. PERSON="Jane Doe". Repeatable
  -a, --allow <value>      A value that must never be redacted. Repeatable
      --min-score <n>      Ignore matches below this confidence (0–1, default 0.5)
      --ner                Also find names with a local model (needs @skybearlabs/redacto-ner)
      --ner-model <id>     Model for --ner: a Hugging Face id or a local folder
      --format <name>      auto (default), text or json
      --json               redact: print { text, map, entities } as JSON
      --stream             redact: work line by line, for logs of any size. One-way:
                           uses the hash strategy unless -s is given, and no map
  -h, --help               Show this help
  -v, --version            Show the version

Notes
  Person names are found by simple rules and many are missed. Pass the names
  you know with --term PERSON="Jane Doe", or add --ner to find names with a
  local model (npm install @skybearlabs/redacto-ner @huggingface/transformers).
  Dates are only redacted with --detectors that include "date".

  The hash strategy replaces a value by a fingerprint such as [EMAIL:3f9a2c1b],
  the same for every occurrence. Set REDACTO_HASH_KEY to a secret to get the
  same fingerprints on every run; without it they change from run to run.

Examples
  redacto redact notes.txt -m notes.map.json -o notes.redacted.txt
  cat prompt.txt | redacto redact -s fake -m map.json | my-llm | redacto restore -m map.json
  my-app 2>&1 | redacto redact --stream >> app.log
`;

/** The parts of the environment the CLI touches, injectable for tests. */
export interface CliIo {
  stdin: () => Promise<string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Streams for --stream. Default to the process's standard input and output. */
  input?: Readable;
  output?: Writable;
  /** Environment variables. Defaults to those of the process. */
  env?: Record<string, string | undefined>;
  /** Loads the optional redacto-ner package. Defaults to importing it. */
  loadNer?: () => Promise<NerModule>;
}

/** The part of redacto-ner that the CLI uses. */
export interface NerModule {
  nerDetector: (options?: { model?: string }) => AsyncDetector;
}

class UsageError extends Error {}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: 'string', short: 'o' },
        map: { type: 'string', short: 'm' },
        strategy: { type: 'string', short: 's' },
        seed: { type: 'string' },
        detectors: { type: 'string', short: 'd' },
        term: { type: 'string', short: 't', multiple: true },
        allow: { type: 'string', short: 'a', multiple: true },
        'min-score': { type: 'string' },
        ner: { type: 'boolean' },
        'ner-model': { type: 'string' },
        format: { type: 'string' },
        json: { type: 'boolean' },
        stream: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
}

type Flags = ReturnType<typeof parse>['values'];

function redactOptions(flags: Flags, io: CliIo): RedactOptions {
  const options: RedactOptions = {};
  const hashKey = (io.env ?? process.env).REDACTO_HASH_KEY;
  if (hashKey) options.hash = { key: hashKey };
  if (flags.strategy !== undefined) options.strategy = flags.strategy as Strategy;
  if (flags.seed !== undefined) options.seed = flags.seed;
  if (flags.detectors !== undefined) {
    options.detectors = flags.detectors
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean) as BuiltinDetectorName[];
  }
  if (flags['min-score'] !== undefined) options.minScore = Number(flags['min-score']);
  if (flags.allow) options.allow = flags.allow;
  if (flags.term) {
    const terms: Record<string, string[]> = {};
    for (const term of flags.term) {
      const separator = term.indexOf('=');
      if (separator < 1) throw new UsageError(`--term expects TYPE=value, got "${term}"`);
      (terms[term.slice(0, separator)] ??= []).push(term.slice(separator + 1));
    }
    options.terms = terms;
  }
  return options;
}

const NER_PACKAGE = '@skybearlabs/redacto-ner';

async function withNer(options: RedactOptions, flags: Flags, io: CliIo): Promise<RedactOptions> {
  if (!flags.ner && flags['ner-model'] === undefined) return options;
  let ner: NerModule;
  try {
    ner = await (io.loadNer ?? (() => import(NER_PACKAGE) as Promise<NerModule>))();
  } catch (cause) {
    throw new RedactoError(
      'INVALID_OPTIONS',
      '--ner needs the @skybearlabs/redacto-ner package: npm install @skybearlabs/redacto-ner @huggingface/transformers',
      { cause },
    );
  }
  const model = flags['ner-model'];
  const detector = ner.nerDetector(model === undefined ? {} : { model });
  return { ...options, detectors: [...(options.detectors ?? defaultDetectors), detector] };
}

function useJson(flags: Flags, file: string | undefined): boolean {
  const format = (flags.format ?? 'auto') as FileFormat;
  if (!['auto', 'text', 'json'].includes(format)) {
    throw new UsageError(`--format must be auto, text or json, got "${format}"`);
  }
  if (format !== 'auto') return format === 'json';
  return file !== undefined && extname(file).toLowerCase() === '.json';
}

async function readMap(path: string, optional: boolean): Promise<RedactionMap | undefined> {
  let content: string;
  try {
    content = await readFile(path, 'utf8');
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  let map: unknown;
  try {
    map = JSON.parse(content);
  } catch {
    throw new RedactoError('INVALID_MAP', `${path} is not valid JSON`);
  }
  assertValidMap(map);
  return map;
}

/** Runs the CLI and resolves to the process exit code. */
export async function run(argv: string[], io: CliIo): Promise<number> {
  try {
    const { values: flags, positionals } = parse(argv);
    const [command, file, ...extra] = positionals;

    if (flags.version) {
      io.stdout(`${__REDACTO_VERSION__}\n`);
      return 0;
    }
    if (flags.help || command === undefined || command === 'help') {
      io.stdout(HELP);
      return 0;
    }
    if (extra.length > 0) throw new UsageError('Expected at most one input file');

    if (flags.stream) {
      if (command !== 'redact') throw new UsageError('--stream works with redact only');
      if (flags.map !== undefined || flags.json || flags.ner || flags['ner-model'] !== undefined) {
        throw new UsageError('--stream cannot be combined with --map, --json or --ner');
      }
      const options = redactOptions(flags, io);
      const transform = createLogTransform(
        // Field names are only used for lines that hold JSON.
        flags.format === 'text' ? { ...options, defaultKeys: false } : options,
      );
      await pipeline(
        file === undefined ? (io.input ?? process.stdin) : createReadStream(file),
        transform,
        flags.output === undefined
          ? (io.output ?? process.stdout)
          : createWriteStream(flags.output),
        { end: flags.output !== undefined || io.output !== undefined },
      );
      return 0;
    }

    const input = file === undefined ? await io.stdin() : await readFile(file, 'utf8');
    const emit = async (text: string): Promise<void> => {
      if (flags.output !== undefined) await writeFile(flags.output, text, 'utf8');
      else io.stdout(text);
    };
    const json = useJson(flags, file);

    switch (command) {
      case 'redact': {
        const options = await withNer(redactOptions(flags, io), flags, io);
        const map = flags.map === undefined ? undefined : await readMap(flags.map, true);
        const result = json
          ? await redactJsonTextAsync(input, { ...options, map }, file)
          : await createRedactor(options).redactAsync(input, { map });
        if (flags.map !== undefined) {
          // The map holds the original values: keep it readable by the owner only.
          await writeFile(flags.map, `${JSON.stringify(result.map, null, 2)}\n`, { mode: 0o600 });
        } else if (!flags.json && result.entities.some((entity) => entity.reversible)) {
          io.stderr('redacto: no --map given, so this output cannot be restored later\n');
        }
        await emit(flags.json ? `${JSON.stringify(result, null, 2)}\n` : result.text);
        return 0;
      }
      case 'restore': {
        if (flags.map === undefined) throw new UsageError('restore needs --map <file>');
        const map = (await readMap(flags.map, false))!;
        await emit(json ? restoreJsonText(input, map, undefined, file) : restore(input, map));
        return 0;
      }
      case 'detect': {
        const options = await withNer(redactOptions(flags, io), flags, io);
        const entities = await createRedactor(options).detectAsync(input);
        await emit(`${JSON.stringify(entities, null, 2)}\n`);
        return 0;
      }
      default:
        throw new UsageError(`Unknown command "${command}"`);
    }
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`redacto: ${error.message}\nRun "redacto --help" for usage.\n`);
      return 2;
    }
    io.stderr(`redacto: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
