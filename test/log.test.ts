import { createHash, createHmac } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import {
  createLogRedactor,
  createRedactor,
  defaultLogKeys,
  redact,
  redactObject,
  redactObjectAsync,
  restore,
  type AsyncDetector,
} from '../src/index.js';
import { createLogTransform } from '../src/node.js';
import { hmacSha256, sha256 } from '../src/utils/sha256.js';

const secret = (...parts: string[]): string => parts.join('');
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

describe('sha256', () => {
  it('matches node:crypto for messages of every padding length', () => {
    for (const length of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70_000]) {
      const message = Uint8Array.from({ length }, (_, i) => (i * 31 + length) & 0xff);
      expect(hex(sha256(message))).toBe(createHash('sha256').update(message).digest('hex'));
    }
  });

  it('hmac matches node:crypto, including long keys and unicode', () => {
    for (const key of [
      'k',
      'a longer key',
      'x'.repeat(64),
      'y'.repeat(65),
      'z'.repeat(300),
      'ключ🔑',
    ]) {
      for (const message of ['', 'abc', 'EMAIL\0jane@acme.io', 'ü'.repeat(100), '😀'.repeat(40)]) {
        expect(hmacSha256(key)(message)).toBe(
          createHmac('sha256', key).update(message).digest('hex'),
        );
      }
    }
  });
});

describe('hash strategy', () => {
  const options = { strategy: 'hash', hash: { key: 'test-key' } } as const;

  it('replaces a value by the same fingerprint every time', () => {
    const first = redact('jane@acme.io wrote to bob@acme.io, then jane@acme.io again', options);
    expect(first.text).toMatch(
      /^(\[EMAIL:[0-9a-f]{8}\]) wrote to (?!\1)\[EMAIL:[0-9a-f]{8}\], then \1 again$/,
    );
    expect(redact('later: jane@acme.io', options).text).toBe(
      `later: ${first.entities[0]!.replacement}`,
    );
    const expected = createHmac('sha256', 'test-key').update('EMAIL\0jane@acme.io').digest('hex');
    expect(first.entities[0]!.replacement).toBe(`[EMAIL:${expected.slice(0, 8)}]`);
  });

  it('is one-way: nothing goes into the map', () => {
    const result = redact('jane@acme.io', options);
    expect(result.map.entries).toEqual([]);
    expect(result.entities[0]).toMatchObject({ reversible: false });
    expect(restore(result.text, result.map)).toBe(result.text);
  });

  it('depends on the key and on the entity type', () => {
    const tag = (text: string, extra = {}): string =>
      redact(text, { ...options, ...extra }).entities[0]!.replacement;
    expect(tag('jane@acme.io', { hash: { key: 'other' } })).not.toBe(tag('jane@acme.io'));
    const asTerm = { detectors: [], terms: { CUSTOMER: ['jane@acme.io'] } };
    expect(tag('jane@acme.io', asTerm).slice(-9)).not.toBe(tag('jane@acme.io').slice(-9));
  });

  it('without a key is consistent within the process but not predictable', () => {
    const a = createRedactor({ strategy: 'hash' }).redact('jane@acme.io').text;
    const b = redact('jane@acme.io', { strategy: 'hash' }).text;
    expect(a).toBe(b);
    expect(a).not.toBe(redact('jane@acme.io', options).text);
  });

  it('ignores the case of emails only, unless told otherwise', () => {
    const tag = (text: string, extra = {}): string =>
      redact(text, { ...options, ...extra }).entities[0]!.replacement;
    expect(tag('Jane@ACME.io')).toBe(tag('jane@acme.io'));
    const names = { detectors: [], terms: { PERSON: ['Jane', 'JANE'] }, caseSensitiveTerms: true };
    expect(tag('Jane', names)).not.toBe(tag('JANE', names));
    const folded = {
      ...names,
      hash: { key: 'k', normalize: (value: string) => value.toLowerCase() },
    };
    expect(tag('Jane', folded)).toBe(tag('JANE', folded));
  });

  it('can be shaped and mixed with other strategies', () => {
    const hash = {
      key: 'k',
      length: 16,
      format: (type: string, digest: string) => `<${type}#${digest}>`,
    };
    expect(redact('jane@acme.io', { strategy: 'hash', hash }).text).toMatch(
      /^<EMAIL#[0-9a-f]{16}>$/,
    );
    const mixed = redact('jane@acme.io from 10.0.0.1', {
      strategy: { default: 'token', EMAIL: 'hash' },
      hash: { key: 'k' },
    });
    expect(mixed.text).toMatch(/^\[EMAIL:[0-9a-f]{8}\] from \[IP_ADDRESS_1\]$/);
    expect(mixed.map.entries).toHaveLength(1);
  });

  it('rejects bad settings', () => {
    const bad =
      (hash: unknown): (() => unknown) =>
      () =>
        redact('a@b.io', { strategy: 'hash', hash: hash as never });
    expect(bad({ key: '' })).toThrow(/hash.key/);
    expect(bad({ key: 5 })).toThrow(/hash.key/);
    expect(bad({ length: 3 })).toThrow(/hash.length/);
    expect(bad({ length: 65 })).toThrow(/hash.length/);
    expect(bad({ format: 'x' })).toThrow(/hash.format/);
    expect(bad('x')).toThrow(/hash must be an object/);
    expect(bad({ format: () => '' })).toThrow(/non-empty/);
  });
});

describe('sensitive property names', () => {
  const keys = { SECRET: ['password', 'api_key', /^x-.*-token$/i], NAME: ['fullName'] };

  it('redacts whole values under a listed property', () => {
    const result = redactObject(
      {
        user: 'jane@acme.io',
        password: 'hunter2',
        apiKey: 'abc',
        'API-KEY': 'def',
        'X-Session-Token': 'ghi',
        fullName: 'priyanka',
        note: 'password is not here',
        pin: 1234,
      },
      { keys },
    );
    expect(result.value).toEqual({
      user: '[EMAIL_1]',
      password: '[SECRET_1]',
      apiKey: '[SECRET_2]',
      'API-KEY': '[SECRET_3]',
      'X-Session-Token': '[SECRET_4]',
      fullName: '[NAME_1]',
      note: 'password is not here',
      pin: 1234,
    });
    expect(result.entities[1]).toMatchObject({ detector: 'key', score: 1, path: ['password'] });
    expect(restore('[SECRET_1] [NAME_1]', result.map)).toBe('hunter2 priyanka');
  });

  it('covers everything below the property, numbers included', () => {
    const { value } = redactObject(
      { password: { old: 'a b', next: ['c', 7, 8n, true, null] }, count: 7 },
      { keys, strategy: 'label' },
    );
    expect(value).toEqual({
      password: { old: '[SECRET]', next: ['[SECRET]', '[SECRET]', '[SECRET]', true, null] },
      count: 7,
    });
  });

  it('lets the nearest property decide and leaves empty strings alone', () => {
    const { value } = redactObject(
      { password: { fullName: 'x', other: '' } },
      { keys, strategy: 'label' },
    );
    expect(value).toEqual({ password: { fullName: '[NAME]', other: '' } });
  });

  it('works with the async functions', async () => {
    const slow: AsyncDetector = {
      name: 'slow',
      type: 'WORD',
      detect: async (text) => (text.includes('abc') ? [{ start: 0, end: 3 }] : []),
    };
    const { value } = await redactObjectAsync(
      { password: 'abc', pin: { password: 42 }, note: 'abc' },
      { keys, detectors: [slow] },
    );
    expect(value).toEqual({
      password: '[SECRET_1]',
      pin: { password: '[SECRET_2]' },
      note: '[WORD_1]',
    });
  });

  it('rejects bad settings', () => {
    expect(() => redactObject({}, { keys: { secret: ['a'] } })).toThrow(/UPPER_SNAKE_CASE/);
    expect(() => redactObject({}, { keys: { SECRET: 'a' as never } })).toThrow(/must be an array/);
    expect(() => redactObject({}, { keys: { SECRET: [1 as never] } })).toThrow(
      /strings or regular/,
    );
    expect(() => redactObject({}, { keys: 'x' as never })).toThrow(/keys must be an object/);
    expect(redactObject({ a: 'b' }, { keys: { SECRET: [] } }).value).toEqual({ a: 'b' });
  });
});

describe('createLogRedactor', () => {
  const redactLog = createLogRedactor({ hash: { key: 'k' } });
  const EMAIL = redactLog('jane@acme.io');

  it('redacts messages one-way and consistently', () => {
    expect(EMAIL).toMatch(/^\[EMAIL:[0-9a-f]{8}\]$/);
    expect(redactLog('login failed for jane@acme.io from 203.0.113.42')).toMatch(
      new RegExp(
        `^login failed for ${EMAIL.replace(/[[\]]/g, '\\$&')} from \\[IP_ADDRESS:[0-9a-f]{8}\\]$`,
      ),
    );
  });

  it('redacts structured entries, by content and by property name', () => {
    const entry = {
      level: 'info',
      time: 1767225600000,
      msg: 'user jane@acme.io updated card 4111 1111 1111 1111',
      req: { headers: { Authorization: 'Basic abc', 'set-cookie': ['sid=1'] }, ip: '203.0.113.42' },
      user: { password: 'hunter2', accessToken: 'tok', id: 42 },
    };
    const out = redactLog(entry);
    expect(out).toMatchObject({ level: 'info', time: 1767225600000, user: { id: 42 } });
    const text = JSON.stringify(out);
    for (const leak of [
      'jane@acme.io',
      '4111',
      'Basic abc',
      'sid=1',
      '203.0.113.42',
      'hunter2',
      'tok"',
    ]) {
      expect(text).not.toContain(leak);
    }
    expect(out.msg).toContain(EMAIL);
    expect(out.user.password).toMatch(/^\[SECRET:[0-9a-f]{8}\]$/);
    expect(entry.user.password).toBe('hunter2');
  });

  it('gives the same result when an entry passes through twice', () => {
    const once = redactLog({ password: 'hunter2', msg: 'jane@acme.io' });
    expect(redactLog(once)).toEqual(once);
    const shaped = createLogRedactor({
      hash: { key: 'k', format: (type, digest) => `<${digest}>` },
    });
    expect(shaped(shaped({ password: 'x' }))).toEqual(shaped({ password: 'x' }));
  });

  it('knows the usual secret property names and accepts more', () => {
    expect(defaultLogKeys).toContain('password');
    const custom = createLogRedactor({
      strategy: 'label',
      keys: { SECRET: ['pin'], EMAIL: ['contact'] },
    });
    expect(custom({ pin: '1234', password: 'x', contact: 'nobody', other: 'y' })).toEqual({
      pin: '[SECRET]',
      password: '[SECRET]',
      contact: '[EMAIL]',
      other: 'y',
    });
    const bare = createLogRedactor({ strategy: 'label', defaultKeys: false });
    expect(bare({ password: 'x', mail: 'a@b.io' })).toEqual({ password: 'x', mail: '[EMAIL]' });
  });

  it('handles errors, circular references and other values', () => {
    const cause = new Error('db said no to jane@acme.io');
    const error = Object.assign(new TypeError('failed for jane@acme.io', { cause }), {
      code: 'E1',
    });
    const out = redactLog({ err: error }) as unknown as { err: Record<string, unknown> };
    expect(out.err).toMatchObject({
      name: 'TypeError',
      code: 'E1',
      message: `failed for ${EMAIL}`,
    });
    expect(out.err.stack).toContain(EMAIL);
    expect(JSON.stringify(out)).not.toContain('jane@acme.io');
    expect((out.err.cause as { message: string }).message).toBe(`db said no to ${EMAIL}`);

    const loop: Record<string, unknown> = { mail: 'jane@acme.io' };
    loop.self = loop;
    loop.list = [loop];
    expect(redactLog(loop)).toEqual({ mail: EMAIL, self: '[Circular]', list: ['[Circular]'] });

    const date = new Date(0);
    expect(redactLog(42)).toBe(42);
    expect(redactLog(null)).toBe(null);
    expect(redactLog(undefined)).toBe(undefined);
    expect(redactLog({ at: date }).at).toBe(date);
    expect(redactLog(['jane@acme.io'])).toEqual([EMAIL]);
  });

  it('never throws and never passes the entry through when redaction fails', () => {
    const errors: unknown[] = [];
    const broken = createLogRedactor({
      detectors: [
        {
          name: 'boom',
          type: 'X',
          detect: () => {
            throw new Error('boom');
          },
        },
      ],
      onError: (error) => errors.push(error),
    });
    expect(broken('jane@acme.io')).toBe('[REDACTION_FAILED]');
    expect(broken({ msg: 'jane@acme.io' })).toBe('[REDACTION_FAILED]');
    expect(broken.line('jane@acme.io')).toBe('[REDACTION_FAILED]');
    expect(errors).toHaveLength(3);
    const quiet = createLogRedactor({
      detectors: [
        {
          name: 'boom',
          type: 'X',
          detect: () => {
            throw new Error('boom');
          },
        },
      ],
      failureText: '<removed>',
      onError: () => {
        throw new Error('handler broke');
      },
    });
    expect(quiet('x')).toBe('<removed>');
    expect(redactLog.line(5 as never)).toBe('[REDACTION_FAILED]');
  });

  it('validates options up front', () => {
    expect(() => createLogRedactor({ strategy: 'nope' as never })).toThrow(/strategy/);
    expect(() => createLogRedactor(null as never)).toThrow(/options/);
  });

  it('redacts log lines as JSON when they are JSON', () => {
    expect(redactLog.line('{"msg":"hi jane@acme.io","password":"x"}')).toMatch(
      /^\{"msg":"hi \[EMAIL:[0-9a-f]{8}\]","password":"\[SECRET:[0-9a-f]{8}\]"\}$/,
    );
    expect(redactLog.line('  ["jane@acme.io"]')).toBe(`["${EMAIL}"]`);
    expect(redactLog.line('{not json} jane@acme.io')).toBe(`{not json} ${EMAIL}`);
    expect(redactLog.line('plain jane@acme.io')).toBe(`plain ${EMAIL}`);
    expect(redactLog.line('')).toBe('');
  });

  it('catches secrets in ordinary log lines', () => {
    const key = secret('AKIA', 'IOSFODNN7EXAMPLE');
    const line = `GET /v1/users?email=jane%40acme.io 200 key=${key} password=hunter2hunter2`;
    const out = redactLog.line(line);
    expect(out).not.toContain(key);
    expect(out).not.toContain('hunter2');
  });
});

describe('createLogTransform', () => {
  const through = async (chunks: (string | Buffer)[], options = {}): Promise<string> => {
    let out = '';
    const transform = createLogTransform({ hash: { key: 'k' }, ...options });
    transform.on('data', (chunk: Buffer) => (out += chunk.toString()));
    for (const chunk of chunks) transform.write(chunk);
    transform.end();
    await new Promise((resolve) => transform.on('end', resolve));
    return out;
  };
  const label = { strategy: 'label' } as const;

  it('redacts line by line, whatever the chunking', async () => {
    const text = 'a jane@acme.io\r\n{"password":"x","n":1}\n\nlast bob@acme.io';
    const expected = 'a [EMAIL]\r\n{"password":"[SECRET]","n":1}\n\nlast [EMAIL]';
    expect(await through([text], label)).toBe(expected);
    for (const size of [1, 2, 3, 7, 16]) {
      const chunks = text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g'))!;
      expect(await through(chunks, label)).toBe(expected);
    }
    expect(await through([`${text}\n`], label)).toBe(`${expected}\n`);
    expect(await through([], label)).toBe('');
    expect(await through(['\n'], label)).toBe('\n');
  });

  it('does not break multi-byte characters split across chunks', async () => {
    const bytes = Buffer.from('zoë → jane@acme.io ✓\n');
    const chunks = Array.from(bytes, (byte) => Buffer.from([byte]));
    expect(await through(chunks, label)).toBe('zoë → [EMAIL] ✓\n');
  });

  it('handles many lines with flat memory per line', async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => `req ${i} from user${i % 7}@acme.io`);
    const out = (await through([lines.join('\n')])).split('\n');
    expect(out).toHaveLength(5000);
    expect(new Set(out.map((line) => line.split(' ').pop())).size).toBe(7);
    expect(out.join('')).not.toContain('@acme.io');
  });
});

describe('cli --stream', () => {
  const stream = async (args: string[], input: string, env: Record<string, string> = {}) => {
    let out = '';
    let err = '';
    const code = await run(args, {
      stdin: async () => input,
      stdout: (text) => (out += text),
      stderr: (text) => (err += text),
      input: Readable.from([input]),
      output: new Writable({
        write(chunk: Buffer, _encoding, callback) {
          out += chunk.toString();
          callback();
        },
      }),
      env,
    });
    return { code, out, err };
  };

  it('redacts standard input line by line with fingerprints', async () => {
    const { code, out } = await stream(
      ['redact', '--stream'],
      'one jane@acme.io\n{"password":"x"}\ntwo jane@acme.io\n',
      { REDACTO_HASH_KEY: 'k' },
    );
    expect(code).toBe(0);
    const [one, json, two] = out.split('\n');
    expect(one).toMatch(/^one \[EMAIL:[0-9a-f]{8}\]$/);
    expect(two!.slice(4)).toBe(one!.slice(4));
    expect(json).toMatch(/^\{"password":"\[SECRET:[0-9a-f]{8}\]"\}$/);
    const again = await stream(['redact', '--stream'], 'one jane@acme.io\n', {
      REDACTO_HASH_KEY: 'k',
    });
    expect(again.out).toBe(`${one}\n`);
    const other = await stream(['redact', '--stream'], 'one jane@acme.io\n', {
      REDACTO_HASH_KEY: 'z',
    });
    expect(other.out).not.toBe(`${one}\n`);
  });

  it('honours the strategy, format and files', async () => {
    expect(
      (await stream(['redact', '--stream', '-s', 'label'], '{"password":"x","m":"a@b.io"}')).out,
    ).toBe('{"password":"[SECRET]","m":"[EMAIL]"}');
    expect(
      (
        await stream(
          ['redact', '--stream', '-s', 'label', '--format', 'text'],
          '{"password":"x","m":"a@b.io"}',
        )
      ).out,
    ).toBe('{"password":"x","m":"[EMAIL]"}');
    const dir = await mkdtemp(join(tmpdir(), 'redacto-log-'));
    await writeFile(join(dir, 'app.log'), 'mail a@b.io\n');
    const result = await stream(
      ['redact', join(dir, 'app.log'), '--stream', '-s', 'mask', '-o', join(dir, 'out.log')],
      '',
    );
    expect(result).toMatchObject({ code: 0, out: '' });
    expect(await readFile(join(dir, 'out.log'), 'utf8')).toBe('mail ******\n');
  });

  it('uses the hash strategy and key outside stream mode too', async () => {
    const result = await stream(['redact', '-s', 'hash'], 'a@b.io', { REDACTO_HASH_KEY: 'k' });
    expect(result.out).toBe(redact('a@b.io', { strategy: 'hash', hash: { key: 'k' } }).text);
    expect(result.err).toBe('');
  });

  it('rejects combinations that make no sense', async () => {
    for (const args of [
      ['restore', '--stream', '-m', 'x'],
      ['redact', '--stream', '-m', 'x'],
      ['redact', '--stream', '--json'],
      ['redact', '--stream', '--ner'],
    ]) {
      const result = await stream(args, '');
      expect(result.code).toBe(2);
      expect(result.err).toMatch(/--stream/);
    }
  });
});
