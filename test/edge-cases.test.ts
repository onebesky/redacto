import { describe, expect, it } from 'vitest';
import { createRedactor, redact, restore } from '../src/index.js';

describe('tokens and look-alike text', () => {
  it('skips token numbers the text already uses in another spelling', () => {
    const input = 'See [Email 1] and \\[EMAIL\\_2\\], then write to jane@acme.io';
    const result = redact(input);
    expect(result.text).toBe('See [Email 1] and \\[EMAIL\\_2\\], then write to [EMAIL_3]');
    expect(restore(result.text, result.map)).toBe(input);
  });
});

describe('values glued to other text', () => {
  it('uses a token where a fake could not be restored', () => {
    const input = 'idjane@acme.io and jane@acme.io';
    const result = redact(input, {
      strategy: 'fake',
      seed: 1,
      detectors: [],
      patterns: { EMAIL: /jane@acme\.io/ },
    });
    // The value keeps the replacement it got first, so the model sees one person.
    expect(result.text).toBe('id[EMAIL_1] and [EMAIL_1]');
    expect(restore(result.text, result.map)).toBe(input);
  });

  it('keeps using the fake wherever it fits', () => {
    const input = 'jane@acme.io, xjane@acme.io, jane@acme.io';
    const result = redact(input, {
      strategy: 'fake',
      seed: 1,
      detectors: [],
      patterns: { EMAIL: /jane@acme\.io/ },
    });
    const [first, glued, last] = result.entities.map((entity) => entity.replacement);
    expect(first).toBe(last);
    expect(glued).toMatch(/^\[EMAIL_\d+\]$/);
    expect(result.map.entries).toHaveLength(2);
    expect(restore(result.text, result.map)).toBe(input);
    // Loading the map again keeps the fake as the preferred replacement.
    expect(redact('jane@acme.io', { strategy: 'fake', map: result.map }).text).toBe(first);
  });

  it('does not treat a name glued to digits as a name', () => {
    expect(redact('John Kennedy123', { detectors: ['name'] }).entities).toEqual([]);
  });
});

describe('fake names and the rest of the conversation', () => {
  it('never picks a fake name word that an earlier turn used', () => {
    // Find the fake this seed would pick, then make its first name part of the conversation.
    const options = { strategy: 'fake', seed: 11 } as const;
    const [first] = redact('Sarah Connor', options).text.split(' ');
    const session = createRedactor(options).session();
    const earlier = `${first} is our office dog.`;
    const redactedEarlier = session.redact(earlier).text;
    const later = session.redact('Sarah Connor called.').text;
    expect(later.split(' ')[0]).not.toBe(first);
    expect(session.restore(redactedEarlier)).toBe(earlier);
    expect(session.restore(later)).toBe('Sarah Connor called.');
  });

  it('protects a real word that equals a fake and is glued to a redacted value', () => {
    const session = createRedactor({ strategy: 'fake', seed: 11 }).session();
    const [first] = session.redact('Sarah Connor').text.split(' ');
    const input = `${first}AKIAIOSFODNN7EXAMPLE leaked`;
    const result = session.redact(input);
    expect(result.entities[0]).toMatchObject({ value: first, detector: 'name/fake-collision' });
    expect(session.restore(result.text)).toBe(input);
  });
});
