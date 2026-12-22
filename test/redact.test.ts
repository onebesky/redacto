import { describe, expect, it } from 'vitest';
import {
  createRedactor,
  defaultDetectors,
  detect,
  redact,
  RedactoError,
  regexDetector,
  restore,
  type Detector,
} from '../src/index.js';

const SAMPLE = 'Mail jane@acme.io or joe@acme.io, then jane@acme.io again. Call +1 415 555 2671.';

describe('token strategy', () => {
  it('replaces values with numbered tokens', () => {
    const { text } = redact(SAMPLE);
    expect(text).toBe('Mail [EMAIL_1] or [EMAIL_2], then [EMAIL_1] again. Call [PHONE_1].');
  });

  it('records one map entry per distinct value', () => {
    const { map } = redact(SAMPLE);
    expect(map).toEqual({
      version: 1,
      entries: [
        { replacement: '[EMAIL_1]', original: 'jane@acme.io', type: 'EMAIL' },
        { replacement: '[EMAIL_2]', original: 'joe@acme.io', type: 'EMAIL' },
        { replacement: '[PHONE_1]', original: '+1 415 555 2671', type: 'PHONE' },
      ],
    });
  });

  it('reports entities with offsets into the input', () => {
    const { entities } = redact(SAMPLE);
    expect(entities).toHaveLength(4);
    for (const entity of entities) {
      expect(SAMPLE.slice(entity.start, entity.end)).toBe(entity.value);
      expect(entity.reversible).toBe(true);
    }
    expect(entities[0]).toMatchObject({ type: 'EMAIL', replacement: '[EMAIL_1]', start: 5 });
  });

  it('skips token numbers that already occur in the text', () => {
    const { text, map } = redact('Literal [EMAIL_1] and jane@acme.io');
    expect(text).toBe('Literal [EMAIL_1] and [EMAIL_2]');
    expect(restore(text, map)).toBe('Literal [EMAIL_1] and jane@acme.io');
  });

  it('supports a custom token format', () => {
    const { text, map } = redact(SAMPLE, { tokenFormat: (type, n) => `<<${type}:${n}>>` });
    expect(text).toContain('<<EMAIL:1>>');
    expect(restore(text, map)).toBe(SAMPLE);
  });

  it('returns text without sensitive data untouched', () => {
    expect(redact('Nothing to see here.')).toEqual({
      text: 'Nothing to see here.',
      map: { version: 1, entries: [] },
      entities: [],
    });
    expect(redact('').text).toBe('');
  });
});

describe('fake strategy', () => {
  const text =
    'Sarah Connor <sarah@skynet.io>, +44 20 7946 0958, card 4111 1111 1111 1111, ' +
    'IBAN DE89 3704 0044 0532 0130 00, SSN 123-45-6789, 10.1.2.3, fe80::1ff:fe23:4567:890a, ' +
    '00:1A:2B:3C:4D:5E, https://skynet.io/x, AKIAIOSFODNN7EXAMPLE, ' +
    '123e4567-e89b-12d3-a456-426614174000';
  const options = { strategy: 'fake', seed: 42, detectors: [...defaultDetectors, 'uuid'] } as const;

  it('produces fakes that are detected as the same type', () => {
    const result = redact(text, options);
    // Fake SSNs use a never-issued range on purpose, so they are not detected.
    const types = (input: string): string[] =>
      detect(input, options)
        .map((entity) => entity.type)
        .filter((type) => type !== 'US_SSN');
    expect(types(result.text)).toEqual(types(text));
    expect(result.entities).toHaveLength(12);
  });

  it('leaves none of the originals in the output', () => {
    const result = redact(text, options);
    for (const entity of result.entities) expect(result.text).not.toContain(entity.value);
  });

  it('round-trips', () => {
    const result = redact(text, options);
    expect(restore(result.text, result.map)).toBe(text);
  });

  it('is reproducible with a seed and random without', () => {
    expect(redact(text, options).text).toBe(redact(text, options).text);
    expect(redact(text, { ...options, seed: 43 }).text).not.toBe(redact(text, options).text);
    expect(redact(text, { strategy: 'fake' }).text).not.toBe(
      redact(text, { strategy: 'fake' }).text,
    );
  });

  it('keeps the format of the original', () => {
    const { entities } = redact(text, options);
    const fake = (type: string, n = 0): string =>
      entities.filter((entity) => entity.type === type)[n]!.replacement;
    expect(fake('PHONE')).toMatch(/^\+44 \d{2} \d{4} \d{4}$/);
    expect(fake('CREDIT_CARD')).toMatch(/^4\d{3} \d{4} \d{4} \d{4}$/);
    expect(fake('IBAN')).toMatch(/^DE\d{2} \d{4} \d{4} \d{4} \d{4} \d{2}$/);
    expect(fake('US_SSN')).toMatch(/^9\d{2}-\d{2}-\d{4}$/);
    expect(fake('IP_ADDRESS', 0)).toMatch(/^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/);
    expect(fake('IP_ADDRESS', 1)).toMatch(/^2001:db8:/);
    expect(fake('MAC_ADDRESS')).toMatch(/^02(:[0-9A-F]{2}){5}$/);
    expect(fake('URL')).toMatch(/^https:\/\/example\.(com|org|net)\//);
    expect(fake('SECRET')).toMatch(/^AKIA[A-Z0-9]{16}$/);
    expect(fake('EMAIL')).toMatch(/@example\.(com|org|net)$/);
    expect(fake('PERSON').split(' ')).toHaveLength(2);
    expect(fake('UUID')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-/);
  });

  it('gives every distinct value a distinct fake', () => {
    const emails = Array.from({ length: 300 }, (_, i) => `user${i}@acme.io`);
    const { map } = redact(emails.join(' '), { strategy: 'fake', seed: 1 });
    expect(new Set(map.entries.map((entry) => entry.replacement)).size).toBe(300);
  });

  it('does not derive the fake from the original value', () => {
    const a = redact('jane@acme.io', { strategy: 'fake', seed: 7 });
    const b = redact('someone.else@other.org', { strategy: 'fake', seed: 7 });
    expect(a.text).toBe(b.text);
  });

  it('falls back to a token when a value has no sensible fake', () => {
    const { text: out, map } = redact('Project Apollo ships', {
      strategy: 'fake',
      terms: { PROJECT: ['Apollo'] },
    });
    expect(out).toBe('Project [PROJECT_1] ships');
    expect(restore(out, map)).toBe('Project Apollo ships');
  });

  it('accepts custom fakers per type', () => {
    const { text: out } = redact('Project Apollo ships', {
      strategy: 'fake',
      terms: { PROJECT: ['Apollo'] },
      fakers: { PROJECT: ({ index }) => `Codename-${index}` },
    });
    expect(out).toBe('Project Codename-1 ships');
  });
});

describe('irreversible strategies', () => {
  it('label replaces values with their type', () => {
    const result = redact(SAMPLE, { strategy: 'label' });
    expect(result.text).toBe('Mail [EMAIL] or [EMAIL], then [EMAIL] again. Call [PHONE].');
    expect(result.map.entries).toEqual([]);
    expect(result.entities.every((entity) => !entity.reversible)).toBe(true);
  });

  it('label accepts a fixed string or a function', () => {
    expect(redact('a@b.io', { strategy: 'label', label: '[REDACTED]' }).text).toBe('[REDACTED]');
    expect(redact('a@b.io', { strategy: 'label', label: (t) => `<${t}>` }).text).toBe('<EMAIL>');
  });

  it('mask hides characters and keeps whitespace', () => {
    expect(redact('card 4111 1111 1111 1111', { strategy: 'mask' }).text).toBe(
      'card **** **** **** ****',
    );
  });

  it('mask can keep the ends readable', () => {
    const mask = { char: '#', keepEnd: 4 };
    expect(redact('4111111111111111', { strategy: 'mask', mask }).text).toBe('############1111');
    expect(redact('a@b.io', { strategy: 'mask', mask: { keepStart: 1, keepEnd: 3 } }).text).toBe(
      'a**.io',
    );
  });

  it('mask never reveals the whole value', () => {
    expect(redact('a@b.io', { strategy: 'mask', mask: { keepStart: 10 } }).text).toBe('******');
  });
});

describe('custom replacer', () => {
  it('is reversible and receives context', () => {
    const { text, map } = redact(SAMPLE, {
      strategy: ({ type, index }) => `{{${type.toLowerCase()}-${index}}}`,
    });
    expect(text).toBe('Mail {{email-1}} or {{email-2}}, then {{email-1}} again. Call {{phone-1}}.');
    expect(restore(text, map)).toBe(SAMPLE);
  });

  it('is asked again when its result collides', () => {
    const attempts: number[] = [];
    const { text } = redact('a@x.io b@x.io', {
      strategy: ({ attempt }) => {
        attempts.push(attempt);
        return attempt === 0 ? 'SAME' : `OTHER${attempts.length}`;
      },
    });
    expect(text).toBe('SAME OTHER3');
    expect(attempts).toEqual([0, 0, 1]);
  });

  it('fails loudly when it cannot produce a unique value', () => {
    expect(() => redact('a@x.io b@x.io', { strategy: () => 'SAME' })).toThrow(/unique replacement/);
  });

  it('fails loudly when it returns something unusable', () => {
    expect(() => redact('a@x.io', { strategy: () => '' })).toThrow(RedactoError);
    expect(() => redact('a@x.io', { strategy: (() => 42) as never })).toThrow(/non-empty string/);
  });

  it('gets a seeded rng', () => {
    const run = (): string =>
      redact('a@x.io', { seed: 'k', strategy: ({ rng }) => `id-${rng.int(0, 1e9)}` }).text;
    expect(run()).toBe(run());
  });
});

describe('strategy per type', () => {
  it('mixes strategies and falls back to the default', () => {
    const result = redact('jane@acme.io 10.0.0.1 password=hunter2hunter', {
      strategy: { default: 'token', SECRET: 'label', IP_ADDRESS: 'mask' },
    });
    expect(result.text).toBe('[EMAIL_1] ******** password=[SECRET]');
    expect(result.map.entries).toHaveLength(1);
  });

  it('defaults to token for unlisted types', () => {
    expect(redact('jane@acme.io', { strategy: { PHONE: 'fake' } }).text).toBe('[EMAIL_1]');
  });
});

describe('sharing a map across calls', () => {
  it('keeps replacements stable and continues numbering', () => {
    const first = redact('jane@acme.io');
    const second = redact('joe@acme.io and jane@acme.io', { map: first.map });
    expect(second.text).toBe('[EMAIL_2] and [EMAIL_1]');
    expect(second.map.entries).toHaveLength(2);
    expect(first.map.entries).toHaveLength(1);
  });

  it('leaves earlier replacements in the text alone', () => {
    const options = { strategy: 'fake', seed: 3 } as const;
    const first = redact('Write to jane@acme.io', options);
    const again = redact(`${first.text} and joe@acme.io`, { ...options, map: first.map });
    expect(again.entities).toHaveLength(1);
    expect(restore(again.text, again.map)).toBe('Write to jane@acme.io and joe@acme.io');
  });

  it('rejects a malformed map', () => {
    expect(() => redact('x', { map: { version: 2, entries: [] } as never })).toThrow(
      /unsupported version/,
    );
  });
});

describe('session', () => {
  it('accumulates one map', () => {
    const session = createRedactor().session();
    expect(session.redact('jane@acme.io').text).toBe('[EMAIL_1]');
    expect(session.redact('joe@acme.io, jane@acme.io').text).toBe('[EMAIL_2], [EMAIL_1]');
    expect(session.map.entries).toHaveLength(2);
    expect(session.restore('To [EMAIL_2]')).toBe('To joe@acme.io');
  });

  it('can resume from a stored map', () => {
    const stored = JSON.parse(JSON.stringify(redact('jane@acme.io').map));
    const session = createRedactor().session(stored);
    expect(session.redact('joe@acme.io').text).toBe('[EMAIL_2]');
  });

  it('redacts and restores objects and streams', () => {
    const session = createRedactor().session();
    const { value } = session.redactObject({ to: 'jane@acme.io' });
    expect(value).toEqual({ to: '[EMAIL_1]' });
    expect(session.restoreObject(value)).toEqual({ to: 'jane@acme.io' });
    const stream = session.restoreStream();
    expect(stream.write('[EMA') + stream.write('IL_1]') + stream.end()).toBe('jane@acme.io');
  });

  it('returns map snapshots that cannot corrupt the session', () => {
    const session = createRedactor().session();
    session.redact('jane@acme.io');
    session.map.entries.length = 0;
    expect(session.map.entries).toHaveLength(1);
  });
});

describe('terms', () => {
  const options = { terms: { PERSON: ['Jane Doe', 'Jane'], PROJECT: ['Apollo'] } };

  it('matches whole words, ignoring case and extra whitespace', () => {
    const { text } = redact('jane  doe leads APOLLO. Janet and Apollonia do not.', options);
    expect(text).toBe('[PERSON_1] leads [PROJECT_1]. Janet and Apollonia do not.');
  });

  it('prefers the longest term', () => {
    expect(redact('Jane Doe', options).map.entries[0]!.original).toBe('Jane Doe');
  });

  it('can be case-sensitive', () => {
    const strict = { ...options, caseSensitiveTerms: true, detectors: [] };
    expect(redact('apollo Apollo', strict).text).toBe('apollo [PROJECT_1]');
  });

  it('handles terms with regex characters and non-word edges', () => {
    const { text } = redact('Use C++ (v2.0) today', { terms: { TECH: ['C++', '(v2.0)'] } });
    expect(text).toBe('Use [TECH_1] [TECH_2] today');
  });

  it('ignores empty lists and blank terms', () => {
    expect(redact('hello', { terms: { PERSON: [], OTHER: ['  '] } }).entities).toEqual([]);
  });
});

describe('patterns', () => {
  it('adds custom regular expressions', () => {
    const { text } = redact('Ticket EMP-123456 and INV-9', {
      patterns: { EMPLOYEE_ID: /\bEMP-\d{6}\b/, INVOICE: [/\bINV-\d+\b/] },
    });
    expect(text).toBe('Ticket [EMPLOYEE_ID_1] and [INVOICE_1]');
  });

  it('does not mutate or depend on the state of the given regex', () => {
    const pattern = /\bEMP-\d+\b/g;
    pattern.lastIndex = 5;
    expect(redact('EMP-1 EMP-2', { patterns: { EMPLOYEE_ID: pattern } }).entities).toHaveLength(2);
    expect(pattern.lastIndex).toBe(5);
  });
});

describe('custom detectors', () => {
  const licensePlate: Detector = {
    name: 'license-plate',
    type: 'LICENSE_PLATE',
    *detect(text) {
      for (const match of text.matchAll(/\b[A-Z]{2}-\d{3}-[A-Z]{2}\b/g)) {
        yield { start: match.index, end: match.index + match[0].length };
      }
    },
  };

  it('runs next to built-in ones', () => {
    const result = redact('Car AB-123-CD, mail a@b.io', { detectors: ['email', licensePlate] });
    expect(result.text).toBe('Car [LICENSE_PLATE_1], mail [EMAIL_1]');
    expect(result.entities[0]).toMatchObject({ detector: 'license-plate', score: 0.8 });
  });

  it('can be built from a regex with a capture group and validation', () => {
    const detector = regexDetector({
      name: 'order',
      type: 'ORDER_ID',
      pattern: /order #(\d+)/i,
      group: 1,
      validate: (value) => value.length > 2,
    });
    expect(redact('Order #12 and order #12345', { detectors: [detector] }).text).toBe(
      'Order #12 and order #[ORDER_ID_1]',
    );
  });

  it('ignores out-of-range and empty matches', () => {
    const broken: Detector = {
      name: 'broken',
      type: 'X',
      detect: () => [
        { start: -1, end: 2 },
        { start: 2, end: 2 },
        { start: 0, end: 999 },
        { start: 0.5, end: 2 },
      ],
    };
    expect(redact('hello', { detectors: [broken] }).entities).toEqual([]);
  });

  it('wraps detector errors', () => {
    const failing: Detector = {
      name: 'failing',
      type: 'X',
      // eslint-disable-next-line require-yield
      *detect() {
        throw new Error('boom');
      },
    };
    try {
      redact('hello', { detectors: [failing] });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RedactoError);
      expect((error as RedactoError).code).toBe('DETECTOR_FAILED');
      expect((error as RedactoError).cause).toBeInstanceOf(Error);
    }
  });
});

describe('allow and minScore', () => {
  it('never redacts allowed values', () => {
    const { text } = redact('support@acme.io, jane@acme.io, joe@partner.org', {
      allow: ['SUPPORT@acme.io', /@partner\.org$/g],
    });
    expect(text).toBe('support@acme.io, [EMAIL_1], joe@partner.org');
  });

  it('drops matches below the minimum score', () => {
    const text = 'password = hunter2hunter, key AKIAIOSFODNN7EXAMPLE';
    expect(redact(text, { minScore: 0.8 }).text).toBe('password = hunter2hunter, key [SECRET_1]');
  });
});

describe('overlapping matches', () => {
  it('redacts the containing value as a whole', () => {
    const result = redact('Open https://acme.io/reset?email=jane@acme.io now');
    expect(result.text).toBe('Open [URL_1] now');
  });

  it('prefers the more confident detector for the same span', () => {
    const [entity] = detect('tel 123-45-6789');
    expect(entity!.type).toBe('US_SSN');
  });
});

describe('createRedactor', () => {
  it('is reusable and stateless between calls', () => {
    const redactor = createRedactor();
    expect(redactor.redact('jane@acme.io').text).toBe('[EMAIL_1]');
    expect(redactor.redact('joe@acme.io').text).toBe('[EMAIL_1]');
    expect(redactor.detect('joe@acme.io')).toHaveLength(1);
  });
});

describe('option validation', () => {
  it.each([
    [{ detectors: ['nope'] }, /Unknown detector "nope"/],
    [{ detectors: [{}] }, /detectors must contain/],
    [{ strategy: 'nope' }, /strategy must be one of/],
    [{ strategy: 5 }, /strategy must be one of/],
    [{ strategy: { EMAIL: 'nope' } }, /strategy\.EMAIL/],
    [{ strategy: { email: 'token' } }, /UPPER_SNAKE_CASE/],
    [{ terms: { 'bad type': ['x'] } }, /UPPER_SNAKE_CASE/],
    [{ terms: { PERSON: 'Jane' } }, /array of strings/],
    [{ patterns: { ID: 'x' } }, /RegExp/],
    [{ fakers: { nope: () => 'x' } }, /UPPER_SNAKE_CASE/],
    [{ allow: [5] }, /allow must contain/],
    [{ minScore: 2 }, /minScore/],
    [{ mask: { char: '' } }, /mask\.char/],
    [null, /options must be an object/],
  ])('rejects %j', (options, message) => {
    expect(() => createRedactor(options as never)).toThrow(message);
    expect(() => createRedactor(options as never)).toThrow(RedactoError);
  });

  it('rejects non-string input', () => {
    expect(() => redact(42 as never)).toThrow(/Expected a string/);
    expect(() => detect(null as never)).toThrow(/Expected a string/);
  });
});
