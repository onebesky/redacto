import { describe, expect, it } from 'vitest';
import { createRedactor, createRestoreStream, restore, type RedactOptions } from '../src/index.js';
import { createRng } from '../src/rng.js';

/** Building blocks for random documents: sensitive values, prose and awkward punctuation. */
const PIECES = [
  'Sarah Connor',
  'Sarah',
  'Connor',
  'Dr. Miles Dyson',
  'John F. Kennedy',
  "Patrick O'Brien",
  'jane@acme.io',
  'joe.bloggs+test@mail.example.co.uk',
  '+1 (415) 555-2671',
  '020 7946 0958',
  '4111 1111 1111 1111',
  'GB82 WEST 1234 5698 7654 32',
  '123-45-6789',
  '10.0.0.12',
  'fe80::1ff:fe23:4567:890a',
  '00:1A:2B:3C:4D:5E',
  'https://acme.io/reset?email=jane@acme.io',
  'AKIAIOSFODNN7EXAMPLE',
  'password = "hunter2hunter"',
  'Apollo',
  'the quick brown fox',
  'Meeting on 2024-01-15 at 10:30',
  '[EMAIL_1]',
  '[PERSON 2]',
  '\\[x\\]',
  'Olivia',
  'Bennett',
  '$& $1',
  'naïve café 😀',
  '',
];
const SEPARATORS = [' ', ', ', '. ', '\n', ' (', ') ', ': ', '; ', ' - ', "'s ", '"', ''];

function randomDocument(seed: string): string {
  const rng = createRng(seed);
  let text = '';
  for (let i = rng.int(1, 25); i > 0; i--) text += rng.pick(PIECES) + rng.pick(SEPARATORS);
  return text;
}

function streamed(text: string, map: Parameters<typeof restore>[1], seed: string): string {
  const rng = createRng(seed);
  const stream = createRestoreStream(map);
  let out = '';
  for (let i = 0; i < text.length;) {
    const size = rng.int(1, 12);
    out += stream.write(text.slice(i, i + size));
    i += size;
  }
  return out + stream.end();
}

const CONFIGS: [string, RedactOptions][] = [
  ['token', {}],
  ['fake', { strategy: 'fake' }],
  ['fake with terms', { strategy: 'fake', terms: { PROJECT: ['Apollo'], PERSON: ['Jane Roe'] } }],
  ['custom replacer', { strategy: ({ rng }) => `«${rng.int(0, 1e9).toString(36)}»` }],
  ['mixed', { strategy: { default: 'token', PERSON: 'fake', EMAIL: 'fake' } }],
];

describe.each(CONFIGS)('round trip: %s', (_, options) => {
  it('restores random documents exactly, whole and streamed', () => {
    for (let n = 0; n < 150; n++) {
      const text = randomDocument(`doc-${n}`);
      const result = createRedactor({ ...options, seed: n }).redact(text);
      expect(restore(result.text, result.map), text).toBe(text);
      expect(streamed(result.text, result.map, `chunks-${n}`), text).toBe(text);
    }
  });

  it('restores a conversation redacted turn by turn', () => {
    for (let n = 0; n < 40; n++) {
      const session = createRedactor({ ...options, seed: n }).session();
      // Text that looks like a token from an earlier turn is taken for redacted
      // history by design, so literal tokens are left out of this scenario.
      const turns = Array.from({ length: 5 }, (_, turn) =>
        randomDocument(`chat-${n}-${turn}`).replace(/\[(EMAIL_1|PERSON 2)\]/g, '(token)'),
      );
      const redacted = turns.map((turn) => session.redact(turn).text);
      redacted.forEach((text, turn) =>
        expect(session.restore(text), turns[turn]).toBe(turns[turn]),
      );
    }
  });
});
