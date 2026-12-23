import {
  createRedactor,
  defaultDetectors,
  detectAsync,
  redact,
  redactAsync,
  restore,
} from '@skybearlabs/redacto';
import type { AsyncDetector } from '@skybearlabs/redacto';
import { describe, expect, it, vi } from 'vitest';
import {
  alignTokens,
  chunkText,
  DEFAULT_MODEL,
  nerDetector,
  type ClassifiedToken,
  type TokenClassifier,
} from '../src/index.js';

/**
 * A stand-in for a BERT-style model. It splits text into word pieces of at
 * most four characters, labels the words listed in `people`, and reads at
 * most `limit` tokens, like a model with a fixed input size.
 */
function fakeModel(people: Record<string, string>, limit = 512, lowercase = false) {
  const calls: string[] = [];
  const classifier: TokenClassifier = async (text, options) => {
    calls.push(text);
    expect(options).toEqual({ ignore_labels: [] });
    const tokens: ClassifiedToken[] = [];
    for (const [word] of text.matchAll(/[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu)) {
      const entity = people[word] ?? 'O';
      for (let at = 0; at < word.length; at += 4) {
        const piece = word.slice(at, at + 4);
        tokens.push({
          word: (at > 0 ? '##' : '') + (lowercase ? piece.toLowerCase() : piece),
          entity: at > 0 && entity.startsWith('B-') ? `I-${entity.slice(2)}` : entity,
          score: 0.99,
        });
      }
    }
    return tokens.slice(0, limit);
  };
  return { classifier, calls };
}

const PEOPLE = { Priyanka: 'B-PER', Raman: 'I-PER', Tom: 'B-PER', Berlin: 'B-LOC', Acme: 'B-ORG' };
const found = async (text: string, options = {}): Promise<string[]> =>
  (await detectAsync(text, { detectors: [nerDetector({ ...fakeModel(PEOPLE), ...options })] })).map(
    (entity) => `${entity.type}:${entity.value}`,
  );

describe('nerDetector', () => {
  it('finds the names that rules miss', async () => {
    const text = 'Thanks, Priyanka. Regards, Tom';
    expect(redact(text).text).toBe(text);
    const ner = nerDetector(fakeModel(PEOPLE));
    const result = await redactAsync(text, { detectors: [...defaultDetectors, ner] });
    expect(result.text).toBe('Thanks, [PERSON_1]. Regards, [PERSON_2]');
    expect(result.entities[0]).toMatchObject({ detector: 'ner', score: 0.99 });
    expect(restore(result.text, result.map)).toBe(text);
  });

  it('is a redacto AsyncDetector', () => {
    const detector: AsyncDetector = nerDetector(fakeModel(PEOPLE));
    expect(detector).toMatchObject({ name: 'ner', type: 'PERSON' });
    expect(() => redact('Tom', { detectors: [detector] })).toThrow(/asynchronous/);
  });

  it('joins the words of one name and separate names stay apart', async () => {
    expect(await found('Priyanka Raman met Tom, Priyanka\nTom')).toEqual([
      'PERSON:Priyanka Raman',
      'PERSON:Tom',
      'PERSON:Priyanka',
      'PERSON:Tom',
    ]);
  });

  it('reports only the mapped labels', async () => {
    const text = 'Tom of Acme in Berlin';
    expect(await found(text)).toEqual(['PERSON:Tom']);
    const labels = { PER: 'PERSON', LOC: 'LOCATION', ORG: 'ORGANIZATION' };
    expect(await found(text, { labels })).toEqual([
      'PERSON:Tom',
      'ORGANIZATION:Acme',
      'LOCATION:Berlin',
    ]);
    expect(await found(text, { labels: { LOC: 'PLACE' } })).toEqual(['PLACE:Berlin']);
  });

  it('applies the minimum score', async () => {
    expect(await found('Tom', { minScore: 0.995 })).toEqual([]);
    expect(await found('Tom', { minScore: 0.99 })).toEqual(['PERSON:Tom']);
  });

  it('never reports part of a word', async () => {
    // The model labels only the first piece of the word as a name.
    const classifier: TokenClassifier = async () => [
      { word: 'Hi', entity: 'O', score: 1 },
      { word: 'Priy', entity: 'B-PER', score: 0.9 },
      { word: '##anka', entity: 'O', score: 0.9 },
      { word: '!', entity: 'O', score: 1 },
    ];
    expect(await found('Hi Priyanka!', { classifier })).toEqual(['PERSON:Priyanka']);
    // ...or only a later piece.
    const tail: TokenClassifier = async () => [
      { word: 'Priy', entity: 'O', score: 0.9 },
      { word: '##anka', entity: 'B-PER', score: 0.9 },
    ];
    expect(await found('Priyanka', { classifier: tail })).toEqual(['PERSON:Priyanka']);
  });

  it('handles lowercased, accent-stripped and sentence-piece tokens', async () => {
    const classifier: TokenClassifier = async () => [
      { word: '▁dear', entity: 'O', score: 1 },
      { word: '▁zoe', entity: 'B-PER', score: 0.9 },
      { word: '▁muller', entity: 'I-PER', score: 0.8 },
      { word: '[UNK]', entity: 'O', score: 1 },
      { word: 'Ġhello', entity: 'O', score: 1 },
    ];
    const entities = await detectAsync('Dear Zoë Müller ☃ hello', {
      detectors: [nerDetector({ classifier })],
    });
    expect(entities).toMatchObject([{ value: 'Zoë Müller', start: 5, end: 15 }]);
    expect(entities[0]!.score).toBeCloseTo(0.85);
  });

  it('keeps hyphenated and apostrophe names whole', async () => {
    // Labels as the default model gives them.
    const classifier: TokenClassifier = async () => [
      { word: 'Z', entity: 'B-PER', score: 1 },
      { word: '##o', entity: 'B-PER', score: 1 },
      { word: '##ë', entity: 'B-PER', score: 1 },
      { word: 'Müller', entity: 'I-PER', score: 1 },
      { word: '-', entity: 'O', score: 1 },
      { word: 'Schmidt', entity: 'B-PER', score: 1 },
      { word: 'and', entity: 'O', score: 1 },
      { word: 'O', entity: 'B-PER', score: 1 },
      { word: "'", entity: 'O', score: 1 },
      { word: 'Brien', entity: 'I-PER', score: 1 },
      { word: '-', entity: 'O', score: 1 },
      { word: 'Berlin', entity: 'B-LOC', score: 1 },
    ];
    const labels = { PER: 'PERSON', LOC: 'LOCATION' };
    expect(await found("Zoë Müller-Schmidt and O'Brien - Berlin", { classifier, labels })).toEqual([
      'PERSON:Zoë Müller-Schmidt',
      "PERSON:O'Brien",
      'LOCATION:Berlin',
    ]);
  });

  it('understands begin, inside, end and single labels', async () => {
    const classifier: TokenClassifier = async () => [
      { word: 'Ann', entity: 'S-PER', score: 1 },
      { word: 'Bob', entity: 'B-PER', score: 1 },
      { word: 'Lee', entity: 'E-PER', score: 1 },
      { word: 'Cy', entity: 'I-PER', score: 1 },
      { word: 'Di', entity: 'PER', score: 1 },
    ];
    expect(await found('Ann Bob Lee Cy Di', { classifier })).toEqual([
      'PERSON:Ann',
      'PERSON:Bob Lee',
      'PERSON:Cy Di',
    ]);
  });

  it('reads on where the model stopped', async () => {
    const filler = 'lorem ipsum dolor sit amet '.repeat(30);
    const text = `Tom ${filler}Priyanka Raman ${filler}Tom`;
    const model = fakeModel(PEOPLE, 40);
    const entities = await detectAsync(text, {
      detectors: [nerDetector({ ...model, maxChunkLength: 5000 })],
    });
    expect(entities.map((entity) => entity.value)).toEqual(['Tom', 'Priyanka Raman', 'Tom']);
    expect(model.calls.length).toBeGreaterThan(5);
    for (const entity of entities) expect(text.slice(entity.start, entity.end)).toBe(entity.value);
  });

  it('splits long texts and keeps positions right', async () => {
    const text = Array.from(
      { length: 60 },
      (_, i) => `Line ${i}: Priyanka Raman wrote to Tom.`,
    ).join('\n\n');
    const model = fakeModel(PEOPLE);
    const entities = await detectAsync(text, {
      detectors: [nerDetector({ ...model, maxChunkLength: 200 })],
    });
    expect(entities).toHaveLength(120);
    expect(model.calls.length).toBeGreaterThan(10);
    for (const call of model.calls) expect(call.length).toBeLessThanOrEqual(200);
    expect(model.calls.join('')).toBe(text);
    for (const entity of entities) expect(text.slice(entity.start, entity.end)).toBe(entity.value);
  });

  it('skips empty text and survives tokens it cannot place', async () => {
    const model = fakeModel(PEOPLE);
    expect(await found('  \n ', model)).toEqual([]);
    expect(model.calls).toEqual([]);
    const lost: TokenClassifier = async () => [
      { word: 'zzz', entity: 'B-PER', score: 1 },
      { word: '', entity: 'B-PER', score: 1 },
    ];
    expect(await found('Tom', { classifier: lost })).toEqual([]);
  });

  it('runs one text at a time', async () => {
    let running = 0;
    let most = 0;
    const classifier: TokenClassifier = async (text) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 3));
      running--;
      return [{ word: text, entity: 'B-PER', score: 1 }];
    };
    const session = createRedactor({ detectors: [nerDetector({ classifier })] }).session();
    await Promise.all(['Ann', 'Bob', 'Cy'].map((text) => session.redactAsync(text)));
    expect(most).toBe(1);
    expect(session.map.entries).toHaveLength(3);
  });

  it('recovers after a failed call', async () => {
    let fail = true;
    const classifier: TokenClassifier = async (text) => {
      if (fail) throw new Error('boom');
      return [{ word: text, entity: 'B-PER', score: 1 }];
    };
    const options = { detectors: [nerDetector({ classifier })] };
    await expect(detectAsync('Tom', options)).rejects.toMatchObject({ code: 'DETECTOR_FAILED' });
    fail = false;
    expect(await detectAsync('Tom', options)).toHaveLength(1);
    const bad = nerDetector({ classifier: (async () => 'nope') as never });
    await expect(detectAsync('Tom', { detectors: [bad] })).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringContaining('list of tokens') }),
    });
  });

  it('rejects bad options', () => {
    expect(() => nerDetector({ labels: { PER: 'person' } })).toThrow(/UPPER_SNAKE_CASE/);
    expect(() => nerDetector({ labels: null as never })).toThrow(/labels/);
    expect(() => nerDetector({ minScore: 2 })).toThrow(/minScore/);
    expect(() => nerDetector({ maxChunkLength: 3 })).toThrow(/maxChunkLength/);
    expect(() => nerDetector({ classifier: 'x' as never })).toThrow(/classifier/);
    expect(() => nerDetector({ model: '' })).toThrow(/model/);
  });
});

describe('loading the model', () => {
  it('loads the pipeline once, on first use, with the given options', async () => {
    const model = fakeModel(PEOPLE);
    const pipeline = vi.fn(async () => model.classifier);
    vi.doMock('@huggingface/transformers', () => ({ pipeline }));
    const ner = nerDetector({ pipelineOptions: { local_files_only: true }, name: 'model' });
    expect(pipeline).not.toHaveBeenCalled();
    await ner.load();
    await Promise.all([ner.detect('Tom'), ner.detect('Priyanka'), ner.load()]);
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(pipeline).toHaveBeenCalledWith('token-classification', DEFAULT_MODEL, {
      dtype: 'q8',
      local_files_only: true,
    });
    expect(await ner.detect('Hi Tom')).toEqual([{ start: 3, end: 6, type: 'PERSON', score: 0.99 }]);

    await nerDetector({ model: './local', pipelineOptions: { dtype: 'fp32' } }).load();
    expect(pipeline).toHaveBeenLastCalledWith('token-classification', './local', { dtype: 'fp32' });
    vi.doUnmock('@huggingface/transformers');
  });

  it('retries after a failed load', async () => {
    const model = fakeModel(PEOPLE);
    const pipeline = vi
      .fn<() => Promise<TokenClassifier>>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue(model.classifier);
    vi.doMock('@huggingface/transformers', () => ({ pipeline }));
    const ner = nerDetector();
    await expect(ner.load()).rejects.toThrow('network down');
    await expect(ner.detect('Tom')).resolves.toHaveLength(1);
    expect(pipeline).toHaveBeenCalledTimes(2);
    vi.doUnmock('@huggingface/transformers');
  });

  it('says what to install when Transformers.js is missing', async () => {
    await expect(nerDetector().load()).rejects.toThrow(/npm install @huggingface\/transformers/);
  });
});

describe('helpers', () => {
  it('chunkText prefers paragraph, then sentence, then word boundaries', () => {
    const pieces = (text: string, size: number): string[] =>
      chunkText(text, size).map(({ start, end }) => text.slice(start, end));
    expect(pieces('', 20)).toEqual([]);
    expect(pieces('short', 20)).toEqual(['short']);
    expect(pieces('aaaa bbbb cc.\n\ndddd eeee ffff', 20)).toEqual([
      'aaaa bbbb cc.\n\n',
      'dddd eeee ffff',
    ]);
    expect(pieces('aaaa bbbb cc. dddd eeee ffff', 20)).toEqual([
      'aaaa bbbb cc. ',
      'dddd eeee ffff',
    ]);
    expect(pieces('aaaa bbbb cccc dddd eeee ffff', 20)).toEqual([
      'aaaa bbbb cccc dddd ',
      'eeee ffff',
    ]);
    expect(pieces('x'.repeat(45), 20).map((piece) => piece.length)).toEqual([20, 20, 5]);
    const emoji = '😀'.repeat(25);
    expect(pieces(emoji, 21).join('')).toBe(emoji);
    for (const piece of pieces(emoji, 21)) expect(piece.length % 2).toBe(0);
  });

  it('alignTokens reports how far the tokens reached', () => {
    const { spans, covered } = alignTokens('Tom went home', [
      { word: 'Tom', entity: 'B-PER', score: 1 },
      { word: 'went', entity: 'O', score: 1 },
    ]);
    expect(spans).toMatchObject([{ start: 0, end: 3, tag: 'PER' }]);
    expect(covered).toBe(8);
  });
});
