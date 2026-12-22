import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { run, type CliIo } from '../src/cli.js';
import { redactFile, redactJsonText, restoreFile, restoreJsonText } from '../src/node.js';

let dir: string;
const file = (name: string): string => join(dir, name);

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'redacto-'));
  await writeFile(file('note.txt'), 'Mail jane@acme.io from 10.0.0.1\n');
  await writeFile(
    file('data.json'),
    '{\n    "user": "jane@acme.io",\n    "note": "said \\"hi\\" to joe@acme.io",\n    "n": 1\n}\n',
  );
  await writeFile(file('broken.json'), '{ nope');
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('redactFile / restoreFile', () => {
  it('round-trips a text file', async () => {
    const result = await redactFile(file('note.txt'), { output: file('note.out.txt') });
    expect(result.text).toBe('Mail [EMAIL_1] from [IP_ADDRESS_1]\n');
    expect(await readFile(file('note.out.txt'), 'utf8')).toBe(result.text);
    const restored = await restoreFile(file('note.out.txt'), result.map, {
      output: file('note.back.txt'),
    });
    expect(restored).toBe('Mail jane@acme.io from 10.0.0.1\n');
    expect(await readFile(file('note.back.txt'), 'utf8')).toBe(restored);
  });

  it('redacts JSON by value and keeps it valid and formatted', async () => {
    const original = await readFile(file('data.json'), 'utf8');
    const result = await redactFile(file('data.json'), { output: file('data.out.json') });
    expect(result.text).toBe(
      '{\n    "user": "[EMAIL_1]",\n    "note": "said \\"hi\\" to [EMAIL_2]",\n    "n": 1\n}\n',
    );
    expect(result.entities[0]!).toMatchObject({ path: ['user'] });
    expect(await restoreFile(file('data.out.json'), result.map)).toBe(original);
  });

  it('can treat any file as text or JSON', async () => {
    const asText = await redactFile(file('data.json'), { format: 'text' });
    expect(asText.text).toContain('"user": "[EMAIL_1]"');
    await writeFile(file('data.txt'), '["a@b.io"]');
    expect((await redactFile(file('data.txt'), { format: 'json' })).text).toBe('["[EMAIL_1]"]');
  });

  it('reports invalid JSON and missing files', async () => {
    await expect(redactFile(file('broken.json'))).rejects.toThrow(/broken\.json is not valid JSON/);
    await expect(redactFile(file('missing.txt'))).rejects.toThrow(/ENOENT/);
  });

  it('exposes the JSON helpers for in-memory content', () => {
    const { text, map } = redactJsonText('{"a":"a@b.io"}', { strategy: 'fake', seed: 1 });
    expect(restoreJsonText(text, map)).toBe('{"a":"a@b.io"}');
    expect(() => redactJsonText('nope')).toThrow(/input is not valid JSON/);
  });
});

describe('cli', () => {
  async function cli(
    args: string[],
    stdin = '',
  ): Promise<{ code: number; out: string; err: string }> {
    let out = '';
    let err = '';
    const io: CliIo = {
      stdin: () => Promise.resolve(stdin),
      stdout: (text) => void (out += text),
      stderr: (text) => void (err += text),
    };
    const code = await run(args, io);
    return { code, out, err };
  }

  it('prints help and version', async () => {
    expect((await cli(['--help'])).out).toContain('Usage');
    expect((await cli([])).out).toContain('Usage');
    expect((await cli(['help'])).code).toBe(0);
    expect((await cli(['--version'])).out).toBe('0.0.0-test\n');
  });

  it('redacts standard input and warns when the map is not kept', async () => {
    const result = await cli(['redact'], 'Mail jane@acme.io');
    expect(result).toEqual({
      code: 0,
      out: 'Mail [EMAIL_1]',
      err: 'redacto: no --map given, so this output cannot be restored later\n',
    });
  });

  it('does not warn when nothing reversible happened', async () => {
    expect((await cli(['redact', '-s', 'label'], 'Mail jane@acme.io')).err).toBe('');
    expect((await cli(['redact'], 'nothing')).err).toBe('');
  });

  it('round-trips through files and a private map file', async () => {
    const map = file('cli.map.json');
    const redacted = file('cli.redacted.txt');
    const first = await cli(['redact', file('note.txt'), '-m', map, '-o', redacted]);
    expect(first).toEqual({ code: 0, out: '', err: '' });
    expect(await readFile(redacted, 'utf8')).toBe('Mail [EMAIL_1] from [IP_ADDRESS_1]\n');
    if (process.platform !== 'win32') expect((await stat(map)).mode & 0o777).toBe(0o600);

    const restored = await cli(['restore', redacted, '--map', map]);
    expect(restored.out).toBe('Mail jane@acme.io from 10.0.0.1\n');
  });

  it('extends an existing map file', async () => {
    const map = file('grow.map.json');
    await cli(['redact', '-m', map], 'jane@acme.io');
    const second = await cli(['redact', '-m', map], 'joe@acme.io jane@acme.io');
    expect(second.out).toBe('[EMAIL_2] [EMAIL_1]');
    expect((await cli(['restore', '-m', map], 'Hi [email 2]')).out).toBe('Hi joe@acme.io');
  });

  it('applies options', async () => {
    const args = ['redact', '-s', 'fake', '--seed', '1', '-d', 'email, ip', '-a', 'keep@acme.io'];
    const args2 = [...args, '-t', 'PERSON=Jane Doe', '-t', 'PERSON=Joe', '--min-score', '0.9'];
    const input = 'Jane Doe, Joe, keep@acme.io, jane@acme.io, 10.0.0.1';
    const a = await cli(args2, input);
    const b = await cli(args2, input);
    expect(a.out).toBe(b.out);
    expect(a.out).toMatch(/^\w+ \w+, \w+, keep@acme\.io, \S+@example\.\w+, 10\.0\.0\.1$/);
  });

  it('prints the full result as JSON', async () => {
    const { out, err } = await cli(['redact', '--json'], 'jane@acme.io');
    const parsed = JSON.parse(out) as { text: string; map: unknown; entities: unknown[] };
    expect(parsed.text).toBe('[EMAIL_1]');
    expect(parsed.entities).toHaveLength(1);
    expect(err).toBe('');
  });

  it('handles JSON files by value', async () => {
    const map = file('json.map.json');
    const out = file('json.redacted.json');
    await cli(['redact', file('data.json'), '-m', map, '-o', out]);
    expect(JSON.parse(await readFile(out, 'utf8'))).toMatchObject({ user: '[EMAIL_1]' });
    const restored = await cli(['restore', out, '-m', map]);
    expect(restored.out).toBe(await readFile(file('data.json'), 'utf8'));
    expect((await cli(['redact', '--format', 'json'], '["a@b.io"]')).out).toBe('["[EMAIL_1]"]');
    expect((await cli(['redact', file('data.json'), '--format', 'text'])).out).toContain('    "n"');
  });

  it('lists detections', async () => {
    const { out } = await cli(['detect'], 'jane@acme.io');
    expect(JSON.parse(out)).toMatchObject([{ type: 'EMAIL', value: 'jane@acme.io', start: 0 }]);
  });

  it.each([
    [['nope'], /Unknown command "nope"/],
    [['redact', '--bogus'], /Unknown option/],
    [['redact', 'a', 'b'], /at most one input file/],
    [['restore'], /restore needs --map/],
    [['redact', '-t', 'novalue'], /--term expects TYPE=value/],
    [['redact', '--format', 'xml'], /--format must be/],
  ])('rejects bad usage: %j', async (args, message) => {
    const result = await cli(args, 'x');
    expect(result.code).toBe(2);
    expect(result.err).toMatch(message);
    expect(result.err).toContain('--help');
  });

  it.each([
    [['redact', '/nonexistent/input.txt'], /ENOENT/],
    [['restore', '-m', '/nonexistent/map.json'], /ENOENT/],
    [['redact', '-s', 'nope'], /strategy must be one of/],
    [['redact', 'BROKEN'], /not valid JSON/],
    [['restore', '-m', 'BROKEN'], /not valid JSON/],
    [['restore', '-m', 'NOTE'], /not valid JSON/],
  ])('reports failures: %j', async (args, message) => {
    const resolved = args.map((arg) =>
      arg === 'BROKEN' ? file('broken.json') : arg === 'NOTE' ? file('note.txt') : arg,
    );
    const result = await cli(resolved, 'x');
    expect(result.code).toBe(1);
    expect(result.err).toMatch(message);
  });

  it('rejects a map file with the wrong shape', async () => {
    await writeFile(file('bad.map.json'), '{"version": 9, "entries": []}');
    const result = await cli(['restore', '-m', file('bad.map.json')], 'x');
    expect(result).toMatchObject({ code: 1, err: expect.stringMatching(/unsupported version 9/) });
  });
});
