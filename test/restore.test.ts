import { describe, expect, it } from 'vitest';
import {
  createRestoreStream,
  createRestoreTransform,
  redact,
  restore,
  restoreIterable,
  type RedactionMap,
} from '../src/index.js';

const map: RedactionMap = {
  version: 1,
  entries: [
    { replacement: '[EMAIL_1]', original: 'jane@acme.io', type: 'EMAIL' },
    { replacement: '[EMAIL_10]', original: 'ten@acme.io', type: 'EMAIL' },
    { replacement: '[US_SSN_1]', original: '123-45-6789', type: 'US_SSN' },
    { replacement: 'Olivia Bennett', original: 'Sarah Connor', type: 'PERSON' },
    { replacement: 'Liam K. Hayes', original: 'John F. Kennedy', type: 'PERSON' },
    { replacement: '192.0.2.1', original: '10.0.0.1', type: 'IP_ADDRESS' },
    { replacement: '192.0.2.10', original: '10.0.0.2', type: 'IP_ADDRESS' },
  ],
};

describe('restore', () => {
  it('puts originals back wherever the replacement appears', () => {
    expect(restore('Dear [EMAIL_1], cc [EMAIL_10] and [EMAIL_1].', map)).toBe(
      'Dear jane@acme.io, cc ten@acme.io and jane@acme.io.',
    );
  });

  it('does not confuse a replacement with a longer one', () => {
    expect(restore('[EMAIL_10] 192.0.2.10 192.0.2.1', map)).toBe('ten@acme.io 10.0.0.2 10.0.0.1');
  });

  it('does not match inside longer words or numbers', () => {
    expect(restore('192.0.2.100 and 1192.0.2.1 and Bennetts', map)).toBe(
      '192.0.2.100 and 1192.0.2.1 and Bennetts',
    );
  });

  it('leaves unknown tokens and plain brackets alone', () => {
    expect(restore('[EMAIL_2] [Figure 2] [x] []', map)).toBe('[EMAIL_2] [Figure 2] [x] []');
  });

  it('never re-scans restored text', () => {
    const tricky: RedactionMap = {
      version: 1,
      entries: [
        { replacement: '[A_1]', original: '[A_2]', type: 'A' },
        { replacement: '[A_2]', original: 'second', type: 'A' },
      ],
    };
    expect(restore('[A_1] [A_2]', tricky)).toBe('[A_2] second');
  });

  it('handles originals containing replacement-pattern characters', () => {
    const special: RedactionMap = {
      version: 1,
      entries: [{ replacement: '[SECRET_1]', original: '$& $1 \\n', type: 'SECRET' }],
    };
    expect(restore('pw: [SECRET_1]', special)).toBe('pw: $& $1 \\n');
  });

  it('works with an empty map and empty text', () => {
    expect(restore('hello', { version: 1, entries: [] })).toBe('hello');
    expect(restore('', map)).toBe('');
  });

  it('rejects bad input', () => {
    expect(() => restore(1 as never, map)).toThrow(/Expected a string/);
    expect(() => restore('x', {} as never)).toThrow(/Invalid redaction map/);
  });
});

describe('lenient tokens', () => {
  it.each([
    '[email_1]',
    '[Email_1]',
    '[EMAIL 1]',
    '[EMAIL-1]',
    '[EMAIL1]',
    '[ EMAIL_1 ]',
    '\\[EMAIL\\_1\\]',
    '[EMAIL\\_1]',
  ])('restores %s', (variant) => {
    expect(restore(`To ${variant}.`, map)).toBe('To jane@acme.io.');
  });

  it('restores reformatted multi-word types', () => {
    expect(restore('[us_ssn_1] [US SSN 1] \\[US\\_SSN\\_1\\]', map)).toBe(
      '123-45-6789 123-45-6789 123-45-6789',
    );
  });

  it('can be turned off', () => {
    expect(restore('[email_1] [EMAIL_1]', map, { lenient: false })).toBe('[email_1] jane@acme.io');
  });

  it('finds a real token inside token-shaped text that is not ours', () => {
    expect(restore('[see [EMAIL_1] 2]', map)).toBe('[see jane@acme.io 2]');
  });

  it('skips variants that would be ambiguous', () => {
    const clash: RedactionMap = {
      version: 1,
      entries: [
        { replacement: '[A_11]', original: 'one', type: 'A' },
        { replacement: '[A1_1]', original: 'two', type: 'A1' },
      ],
    };
    expect(restore('[a 11] [A_11] [A1_1]', clash)).toBe('[a 11] one two');
  });

  it('does not apply to custom token formats', () => {
    const { text, map: custom } = redact('a@b.io', { tokenFormat: (t, n) => `<${t}:${n}>` });
    expect(restore(text.toLowerCase(), custom)).toBe('<email:1>');
  });
});

describe('partial names', () => {
  it('restores a first or last name used on its own', () => {
    expect(restore('Olivia said hi. Ms. Bennett agreed. Olivia Bennett left.', map)).toBe(
      'Sarah said hi. Ms. Connor agreed. Sarah Connor left.',
    );
  });

  it('handles possessives', () => {
    expect(restore("Olivia's car, Bennett's house", map)).toBe("Sarah's car, Connor's house");
  });

  it('skips initials', () => {
    expect(restore('Liam and K. and Hayes', map)).toBe('John and K. and Kennedy');
  });

  it('skips parts shared by two people', () => {
    const shared: RedactionMap = {
      version: 1,
      entries: [
        { replacement: 'Olivia Bennett', original: 'Sarah Connor', type: 'PERSON' },
        { replacement: 'Olivia Hayes', original: 'Ellen Ripley', type: 'PERSON' },
      ],
    };
    expect(restore('Olivia, Bennett, Hayes, Olivia Hayes', shared)).toBe(
      'Olivia, Connor, Ripley, Ellen Ripley',
    );
  });

  it('skips names whose shape differs from the original', () => {
    const uneven: RedactionMap = {
      version: 1,
      entries: [{ replacement: 'Olivia Bennett', original: 'Cher', type: 'PERSON' }],
    };
    expect(restore('Olivia / Olivia Bennett', uneven)).toBe('Olivia / Cher');
  });

  it('can be turned off', () => {
    expect(restore('Olivia / Olivia Bennett', map, { partialNames: false })).toBe(
      'Olivia / Sarah Connor',
    );
  });

  it('avoids reusing name parts when generating fakes', () => {
    const people = ['Sarah Connor', 'John Smith', 'Maria Garcia', 'Peter Novak', 'Anna Petrova'];
    const { map: generated } = redact(people.join(', '), { strategy: 'fake', seed: 9 });
    const parts = generated.entries.flatMap((entry) => entry.replacement.split(' '));
    expect(new Set(parts).size).toBe(parts.length);
  });
});

describe('createRestoreStream', () => {
  const text =
    'Dear [EMAIL_1], Olivia Bennett (192.0.2.10) wrote to \\[EMAIL\\_10\\] and [us ssn 1]; ' +
    'Olivia agreed. See [Figure 2] and [EMAIL_1';
  const expected = restore(text, map);

  /** Feeds `input` in chunks whose sizes come from `sizes`, cycling. */
  function streamed(input: string, sizes: number[]): string {
    const stream = createRestoreStream(map);
    let out = '';
    for (let i = 0, n = 0; i < input.length; n++) {
      const size = sizes[n % sizes.length]!;
      out += stream.write(input.slice(i, i + size));
      i += size;
    }
    return out + stream.end();
  }

  it.each([[[1]], [[2]], [[3]], [[5, 1]], [[7, 2, 11]], [[1000]]])(
    'matches restore() with chunk sizes %j',
    (sizes) => {
      expect(streamed(text, sizes)).toBe(expected);
    },
  );

  it('matches restore() for random chunkings', () => {
    let state = 12345;
    const random = (): number => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
    for (let run = 0; run < 200; run++) {
      const sizes = Array.from({ length: 12 }, () => 1 + Math.floor(random() * 9));
      expect(streamed(text, sizes)).toBe(expected);
    }
  });

  it('emits text as soon as it cannot be part of a replacement', () => {
    const stream = createRestoreStream(map);
    expect(stream.write('Hello wor')).toBe('Hello wor');
    expect(stream.write('ld [EMA')).toBe('ld ');
    expect(stream.write('IL_1] done')).toBe('jane@acme.io done');
    expect(stream.end()).toBe('');
  });

  it('waits to see what follows a complete replacement', () => {
    const stream = createRestoreStream(map);
    expect(stream.write('ip 192.0.2.1')).toBe('ip ');
    expect(stream.write('0 ok')).toBe('10.0.0.2 ok');
  });

  it('respects word boundaries across chunks', () => {
    const stream = createRestoreStream(map);
    expect(stream.write('xx') + stream.write('Olivia') + stream.end()).toBe('xxOlivia');
  });

  it('flushes an unfinished replacement unchanged', () => {
    const stream = createRestoreStream(map);
    expect(stream.write('[EMAIL_')).toBe('');
    expect(stream.end()).toBe('[EMAIL_');
  });

  it('can be reused after end()', () => {
    const stream = createRestoreStream(map);
    stream.write('[EMAIL_1]');
    stream.end();
    expect(stream.write('[EMAIL_10] ') + stream.end()).toBe('ten@acme.io ');
  });

  it('passes text through with an empty map', () => {
    const stream = createRestoreStream({ version: 1, entries: [] });
    expect(stream.write('[EMAIL_1] \\') + stream.end()).toBe('[EMAIL_1] \\');
  });

  it('rejects non-string chunks', () => {
    expect(() => createRestoreStream(map).write(1 as never)).toThrow(/string chunk/);
  });
});

describe('restoreIterable', () => {
  it('restores async and sync iterables', async () => {
    async function* chunks(): AsyncGenerator<string> {
      yield 'To [EM';
      yield 'AIL_1]';
      yield '!';
    }
    const collect = async (source: AsyncIterable<string> | Iterable<string>): Promise<string> => {
      let out = '';
      for await (const piece of restoreIterable(source, map)) out += piece;
      return out;
    };
    expect(await collect(chunks())).toBe('To jane@acme.io!');
    expect(await collect(['[EMAIL', '_10]'])).toBe('ten@acme.io');
  });

  it('never yields empty strings', async () => {
    const pieces: string[] = [];
    for await (const piece of restoreIterable(['[', 'EMAIL_1', ']'], map)) pieces.push(piece);
    expect(pieces).toEqual(['jane@acme.io']);
  });
});

describe('createRestoreTransform', () => {
  it('restores text piped through it', async () => {
    const source = new ReadableStream<string>({
      start(controller) {
        for (const chunk of ['To [EM', 'AIL_1] and Oliv', 'ia']) controller.enqueue(chunk);
        controller.close();
      },
    });
    let out = '';
    const reader = source.pipeThrough(createRestoreTransform(map)).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out += value;
    }
    expect(out).toBe('To jane@acme.io and Sarah');
  });
});
