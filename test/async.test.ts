import { describe, expect, it } from 'vitest';
import { run, type CliIo, type NerModule } from '../src/cli.js';
import {
  createRedactor,
  defaultDetectors,
  detect,
  detectAsync,
  redact,
  redactAsync,
  redactObject,
  redactObjectAsync,
  RedactoError,
  restore,
  type AsyncDetector,
  type DetectorMatch,
} from '../src/index.js';

const tick = (ms = 1): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Stands in for a model: finds the given words, after a delay. */
function slowWords(words: string[], delay = 1): AsyncDetector {
  return {
    name: 'slow',
    type: 'PERSON',
    async detect(text) {
      await tick(delay);
      const matches: DetectorMatch[] = [];
      for (const word of words) {
        for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
          matches.push({ start: at, end: at + word.length, score: 0.9 });
        }
      }
      return matches;
    },
  };
}

const streaming: AsyncDetector = {
  name: 'streaming',
  type: 'CODE',
  async *detect(text) {
    for (const match of text.matchAll(/\bX-\d+\b/g)) {
      await tick();
      yield { start: match.index, end: match.index + match[0].length };
    }
  },
};

describe('async detectors', () => {
  const detectors = [...defaultDetectors, slowWords(['Priyanka', 'Tom'])];

  it('are awaited by redactAsync', async () => {
    const input = 'Thanks, Priyanka. Mail tom@acme.io or ask Tom.';
    const result = await redactAsync(input, { detectors });
    expect(result.text).toBe('Thanks, [PERSON_1]. Mail [EMAIL_1] or ask [PERSON_2].');
    expect(result.entities.map((entity) => entity.detector)).toEqual(['slow', 'email', 'slow']);
    expect(restore(result.text, result.map)).toBe(input);
  });

  it('may yield matches one by one', async () => {
    expect((await redactAsync('Order X-1 and X-22', { detectors: [streaming] })).text).toBe(
      'Order [CODE_1] and [CODE_2]',
    );
  });

  it('are rejected by the synchronous functions', () => {
    for (const detector of [slowWords(['Tom']), streaming]) {
      const options = { detectors: [detector] };
      for (const call of [
        () => redact('Tom X-1', options),
        () => detect('Tom X-1', options),
        () => redactObject({ a: 'Tom X-1' }, options),
        () => createRedactor(options).session().redact('Tom X-1'),
      ]) {
        expect(call).toThrow(RedactoError);
        expect(call).toThrow(/asynchronous. Use redactAsync/);
        expect(call).toThrow(expect.objectContaining({ code: 'ASYNC_REQUIRED' }));
      }
    }
  });

  it('give the same result as the synchronous path for synchronous detectors', async () => {
    const input = 'Dr. Chen (chen@acme.io, +1 415 555 2671) met Sarah Connor. Sarah left.';
    for (const strategy of ['token', 'fake', 'label', 'mask'] as const) {
      const options = { strategy, seed: 7 };
      expect(await redactAsync(input, options)).toEqual(redact(input, options));
      expect(await detectAsync(input)).toEqual(detect(input));
      expect(await redactObjectAsync({ a: [input], b: input }, options)).toEqual(
        redactObject({ a: [input], b: input }, options),
      );
    }
  });

  it('feed name propagation and fakes like any other detector', async () => {
    const options = { detectors: [slowWords(['Priyanka Raman'])], strategy: 'fake', seed: 1 };
    const input = 'Priyanka Raman called. Priyanka will call again.';
    const result = await redactAsync(input, options as never);
    expect(result.entities.map((entity) => entity.detector)).toEqual(['slow', 'name/known-part']);
    const [full, first] = result.entities.map((entity) => entity.replacement);
    expect(full!.split(' ')[0]).toBe(first);
    expect(result.text).not.toMatch(/Priyanka|Raman/);
    expect(restore(result.text, result.map)).toBe(input);
  });

  it('detectAsync lists entities', async () => {
    expect(await detectAsync('Ask Tom', { detectors })).toMatchObject([
      { type: 'PERSON', value: 'Tom', start: 4, end: 7, score: 0.9, detector: 'slow' },
    ]);
    expect(await detectAsync('Ask Tom', { detectors, minScore: 0.95 })).toEqual([]);
    expect(await detectAsync('Ask Tom', { detectors, allow: ['Tom'] })).toEqual([]);
  });

  it('redact objects with one shared map', async () => {
    const messages = [
      { role: 'user', content: 'I am Priyanka, tom@acme.io' },
      { role: 'assistant', content: 'Hello Priyanka' },
    ];
    const result = await redactObjectAsync(messages, { detectors });
    expect(result.value).toEqual([
      { role: 'user', content: 'I am [PERSON_1], [EMAIL_1]' },
      { role: 'assistant', content: 'Hello [PERSON_1]' },
    ]);
    expect(result.entities.map((entity) => entity.path)).toEqual([
      [0, 'content'],
      [0, 'content'],
      [1, 'content'],
    ]);
    expect(messages[0]!.content).toBe('I am Priyanka, tom@acme.io');
  });

  it('extend a given map', async () => {
    const first = await redactAsync('Ask Tom', { detectors });
    const second = await redactAsync('Tom and Priyanka', { detectors, map: first.map });
    expect(second.text).toBe('[PERSON_1] and [PERSON_2]');
    expect(first.map.entries).toHaveLength(1);
  });

  it('keep a session consistent when calls overlap', async () => {
    const session = createRedactor({
      detectors: [slowWords(['Tom'], 15), slowWords(['Priyanka'], 1)],
    }).session();
    const results = await Promise.all([
      session.redactAsync('Tom wrote'),
      session.redactAsync('Priyanka wrote'),
      session.redactAsync('Tom and Priyanka'),
      session.redactObjectAsync({ note: 'Priyanka, Tom' }),
    ]);
    const tokens = new Set(session.map.entries.map((entry) => entry.replacement));
    expect(tokens).toEqual(new Set(['[PERSON_1]', '[PERSON_2]']));
    for (const result of results) {
      const text = 'text' in result ? result.text : result.value.note;
      expect(text).not.toMatch(/Tom|Priyanka/);
    }
    expect(session.restore(results[2]!.text)).toBe('Tom and Priyanka');
    // Synchronous use of the same session is still refused.
    expect(() => session.redact('Tom')).toThrow(/asynchronous/);
  });

  it('run concurrently', async () => {
    const started = Date.now();
    await detectAsync('Tom', { detectors: [1, 2, 3, 4].map(() => slowWords(['Tom'], 60)) });
    expect(Date.now() - started).toBeLessThan(200);
  });

  it('report failures with the cause', async () => {
    const cause = new Error('model crashed');
    const broken: AsyncDetector = {
      name: 'broken',
      type: 'X',
      detect: () => Promise.reject(cause),
    };
    const brokenStream: AsyncDetector = {
      name: 'broken-stream',
      type: 'X',
      // eslint-disable-next-line require-yield
      async *detect() {
        throw cause;
      },
    };
    for (const detector of [broken, brokenStream]) {
      const error = await redactAsync('x', { detectors: [detector] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RedactoError);
      expect(error).toMatchObject({ code: 'DETECTOR_FAILED', cause });
      expect((error as Error).message).toContain(detector.name);
    }
    // The synchronous path must not leave the rejection unhandled.
    expect(() => redact('x', { detectors: [broken] })).toThrow(/asynchronous/);
    await tick(5);
  });

  it('reject bad input and options', async () => {
    await expect(redactAsync(42 as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(detectAsync(null as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(redactAsync('x', { strategy: 'nope' as never })).rejects.toMatchObject({
      code: 'INVALID_OPTIONS',
    });
    await expect(redactObjectAsync({ a: 'x' }, { map: {} as never })).rejects.toMatchObject({
      code: 'INVALID_MAP',
    });
  });

  it('ignore unusable matches', async () => {
    const sloppy: AsyncDetector = {
      name: 'sloppy',
      type: 'X',
      detect: async () => [
        { start: -1, end: 2 },
        { start: 2, end: 99 },
        { start: 3, end: 3 },
        { start: 0.5, end: 2 },
        { start: 0, end: 1 },
      ],
    };
    expect((await redactAsync('abc', { detectors: [sloppy] })).text).toBe('[X_1]bc');
  });
});

describe('cli --ner', () => {
  const cli = async (args: string[], stdin: string, loadNer?: CliIo['loadNer']) => {
    let out = '';
    let err = '';
    const code = await run(args, {
      stdin: async () => stdin,
      stdout: (text) => (out += text),
      stderr: (text) => (err += text),
      loadNer,
    });
    return { code, out, err };
  };
  const models: (string | undefined)[] = [];
  const fake: NerModule = {
    nerDetector: (options) => {
      models.push(options?.model);
      return slowWords(['Priyanka']);
    },
  };

  it('adds the model detector to the defaults', async () => {
    const result = await cli(
      ['redact', '--ner', '-s', 'label'],
      'Priyanka, a@b.io',
      async () => fake,
    );
    expect(result).toMatchObject({ code: 0, out: '[PERSON], [EMAIL]' });
    expect(models).toEqual([undefined]);
  });

  it('passes the model and keeps chosen detectors', async () => {
    const args = ['detect', '--ner-model', './models/ner', '-d', 'email'];
    const result = await cli(args, 'Priyanka, a@b.io, 10.0.0.1', async () => fake);
    expect(JSON.parse(result.out).map((entity: { type: string }) => entity.type)).toEqual([
      'PERSON',
      'EMAIL',
    ]);
    expect(models.at(-1)).toBe('./models/ner');
  });

  it('works on JSON input', async () => {
    const args = ['redact', '--ner', '--format', 'json', '-s', 'label'];
    const result = await cli(args, '{"a":"Priyanka"}', async () => fake);
    expect(result.out).toBe('{"a":"[PERSON]"}');
  });

  it('explains how to install the package when it is missing', async () => {
    const result = await cli(['redact', '--ner'], 'x');
    expect(result.code).toBe(1);
    expect(result.err).toContain('npm install @skybearlabs/redacto-ner @huggingface/transformers');
  });
});
