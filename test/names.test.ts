import { describe, expect, it } from 'vitest';
import { createRedactor, detect, redact, restore } from '../src/index.js';

describe('name propagation', () => {
  const text = 'Sarah called. Sarah Connor wants a refund, says Ms Connor. Sarahs sarah CONNOR.';

  it('redacts parts of a known name that stand on their own', () => {
    const result = redact(text);
    expect(result.text).toBe(
      '[PERSON_1] called. [PERSON_2] wants a refund, says Ms [PERSON_3]. Sarahs sarah CONNOR.',
    );
    expect(restore(result.text, result.map)).toBe(text);
  });

  it('lines the parts up with the fake full name', () => {
    const result = redact(text, { strategy: 'fake', seed: 5 });
    const full = result.map.entries.find((entry) => entry.original === 'Sarah Connor')!;
    const [first, last] = full.replacement.split(' ');
    expect(result.text).toBe(
      `${first} called. ${first} ${last} wants a refund, says Ms ${last}. Sarahs sarah CONNOR.`,
    );
    expect(restore(result.text, result.map)).toBe(text);
  });

  it('remembers names across the calls of a session', () => {
    const session = createRedactor({ strategy: 'fake', seed: 5 }).session();
    const first = session.redact('Sarah Connor wrote in.').text;
    const second = session.redact('Reply to Sarah today.').text;
    expect(second).toBe(`Reply to ${first.split(' ')[0]} today.`);
    expect(session.restore(second)).toBe('Reply to Sarah today.');
  });

  it('applies to names given as terms', () => {
    const result = redact('Jane Doe is out. Ask Jane or Mr Doe.', {
      detectors: [],
      terms: { PERSON: ['Jane Doe'] },
    });
    expect(result.text).toBe('[PERSON_1] is out. Ask [PERSON_2] or Mr [PERSON_3].');
  });

  it('is reported by detect()', () => {
    const entities = detect('Sarah Connor and Sarah');
    expect(entities.map((entity) => [entity.value, entity.detector, entity.score])).toEqual([
      ['Sarah Connor', 'name', 0.6],
      ['Sarah', 'name/known-part', 0.8],
    ]);
  });

  it('skips initials, particles and common words', () => {
    const result = redact('Ask John F. Kennedy. F. is an initial. Maria de la Cruz, de la.', {
      terms: { PERSON: ['Maria de la Cruz', 'The Rock'] },
    });
    expect(result.text).toBe('Ask [PERSON_1]. F. is an initial. [PERSON_2], de la.');
    expect(redact('The Rock rocks. The end.', { terms: { PERSON: ['The Rock'] } }).text).toBe(
      '[PERSON_1] rocks. The end.',
    );
  });

  it('respects allow, minScore and the off switch', () => {
    const input = 'Sarah Connor and Sarah';
    expect(redact(input, { allow: ['Sarah'] }).text).toBe('[PERSON_1] and Sarah');
    expect(redact(input, { terms: { PERSON: ['Sarah Connor'] }, minScore: 0.9 }).text).toBe(
      '[PERSON_1] and Sarah',
    );
    expect(redact(input, { propagateNames: false }).text).toBe('[PERSON_1] and Sarah');
  });

  it('also propagates single-word names', () => {
    expect(redact('Dr. Chen is in. Chen is out.').text).toBe(
      'Dr. [PERSON_1] is in. [PERSON_1] is out.',
    );
  });

  it('works within one text for irreversible strategies', () => {
    expect(redact('Sarah Connor and Sarah', { strategy: 'label' }).text).toBe(
      '[PERSON] and [PERSON]',
    );
  });
});

describe('fake name collisions', () => {
  const session = () => createRedactor({ strategy: 'fake', seed: 5 }).session();

  it('gives a real name that equals an earlier fake its own replacement', () => {
    const chat = session();
    const [fakeFirst, fakeLast] = chat.redact('Sarah Connor').text.split(' ') as [string, string];
    // A different, real person who happens to carry the fake first name.
    const input = `${fakeFirst} met Sarah. ${fakeFirst} ${fakeLast} stays.`;
    const next = chat.redact(input);
    const realStandIn = next.text.split(' ')[0]!;
    expect(realStandIn).not.toBe(fakeFirst);
    expect(next.entities[0]).toMatchObject({ detector: 'name/fake-collision', value: fakeFirst });
    // The earlier fake full name is recognised as already redacted.
    expect(next.text.endsWith(`${fakeFirst} ${fakeLast} stays.`)).toBe(true);
    expect(chat.restore(next.text)).toBe(`${fakeFirst} met Sarah. Sarah Connor stays.`);

    // The model can mention all of them; each goes back to the right person.
    const answer = `${realStandIn}, ${fakeLast} and ${fakeFirst} ${fakeLast}`;
    expect(chat.restore(answer)).toBe(`${fakeFirst}, Connor and Sarah Connor`);
  });

  it('stays consistent for the colliding name', () => {
    const chat = session();
    const fakeFirst = chat.redact('Sarah Connor').text.split(' ')[0]!;
    const a = chat.redact(`${fakeFirst} called`).text;
    const b = chat.redact(`${fakeFirst} called`).text;
    expect(a).toBe(b);
    expect(chat.restore(a)).toBe(`${fakeFirst} called`);
  });

  it('avoids fakes whose words already occur in the text', () => {
    const plain = redact('Sarah Connor', { strategy: 'fake', seed: 5 });
    const fakeFirst = plain.text.split(' ')[0]!;
    const input = `Sarah Connor knows ${fakeFirst}`;
    const result = redact(input, { strategy: 'fake', seed: 5 });
    expect(result.text.split(' ')[0]).not.toBe(fakeFirst);
    expect(restore(result.text, result.map)).toBe(input);
  });

  it('does not affect tokens', () => {
    const chat = createRedactor().session();
    chat.redact('Sarah Connor');
    expect(chat.redact('[PERSON_1] and PERSON').entities).toEqual([]);
  });
});
