import { describe, expect, it } from 'vitest';
import {
  createRedactor,
  dateDetector,
  defaultDetectors,
  detect,
  redact,
  redactAsync,
  redactObject,
  restore,
  restoreObject,
  type AsyncDetector,
} from '../src/index.js';

/** Keeps the outputs shown in README.md true. */
describe('README examples', () => {
  const input = 'Email Sarah Connor at sarah.connor@skynet.io or call +1 (415) 555-2671.';

  it('quick start', () => {
    const { text, map } = redact(input);
    expect(text).toBe('Email [PERSON_1] at [EMAIL_1] or call [PHONE_1].');
    expect(restore('I emailed [EMAIL_1] and left [PERSON_1] a voicemail on [PHONE_1].', map)).toBe(
      'I emailed sarah.connor@skynet.io and left Sarah Connor a voicemail on +1 (415) 555-2671.',
    );
  });

  it('strategies', () => {
    const out = (strategy: 'fake' | 'label' | 'mask'): string =>
      redact(input, { strategy, seed: 'docs' }).text;
    expect(out('fake')).toBe(
      'Email Tobias Langley at ivy.ibarra@example.com or call +1 (647) 191-2124.',
    );
    expect(out('label')).toBe('Email [PERSON] at [EMAIL] or call [PHONE].');
    expect(out('mask')).toBe(
      'Email ***** ****** at ********************** or call ** ***** ********.',
    );
    expect(
      redact('key AKIAIOSFODNN7EXAMPLE for jane@acme.io', {
        strategy: { default: 'fake', SECRET: 'label' },
        seed: 'docs',
      }).text,
    ).toBe('key [SECRET] for ivy.ibarra@example.com');
  });

  it('detect', () => {
    expect(detect('Card 4111 1111 1111 1111')).toEqual([
      {
        type: 'CREDIT_CARD',
        value: '4111 1111 1111 1111',
        start: 5,
        end: 24,
        score: 0.95,
        detector: 'creditCard',
      },
    ]);
  });

  it('your own sensitive data', () => {
    const text = 'Apollo launch: ticket EMP-123456, ask Jane Doe (jane@acme.io) or support@acme.io';
    const result = redact(text, {
      terms: { PROJECT: ['Apollo'], PERSON: ['Jane Doe'] },
      patterns: { EMPLOYEE_ID: /\bEMP-\d{6}\b/ },
      allow: ['support@acme.io'],
    });
    expect(result.text).toBe(
      '[PROJECT_1] launch: ticket [EMPLOYEE_ID_1], ask [PERSON_1] ([EMAIL_1]) or support@acme.io',
    );
  });

  it('dates', () => {
    const text = 'Sarah Connor, born 17/05/1990, has an appointment on 03/04/2024.';
    expect(redact(text, { detectors: [...defaultDetectors, 'date'] }).text).toBe(
      '[PERSON_1], born [DATE_1], has an appointment on [DATE_2].',
    );
    const birthDates = dateDetector({
      type: 'DATE_OF_BIRTH',
      order: 'DMY',
      context: ['born', 'DOB', 'date of birth'],
    });
    expect(redact(text, { detectors: [...defaultDetectors, birthDates] }).text).toBe(
      '[PERSON_1], born [DATE_OF_BIRTH_1], has an appointment on 03/04/2024.',
    );
  });

  it('names: what is found and what is missed', () => {
    const found = (text: string): string[] => detect(text).map((entity) => entity.value);
    expect(found('Dr. Chen and Mrs Okonkwo')).toEqual(['Chen', 'Okonkwo']);
    expect(found('Sarah Connor, John F. Kennedy')).toEqual(['Sarah Connor', 'John F. Kennedy']);
    expect(found('Thanks, john. Regards, Priyanka')).toEqual([]);
    expect(found('Regards, Tom')).toEqual([]);
    expect(found('Xiuying Zhang, Oluwaseun Adebayo')).toEqual([]);
    expect(found('sarah connor, SARAH CONNOR')).toEqual([]);
    expect(redact('From: Priyanka\nHi', { patterns: { PERSON: /(?<=^From: ).+$/m } }).text).toBe(
      'From: [PERSON_1]\nHi',
    );
  });

  it('async detectors', async () => {
    const custom: AsyncDetector = {
      name: 'my-model',
      type: 'PERSON',
      detect: async (text) =>
        [...text.matchAll(/Priyanka|Tom/g)].map((match) => ({
          start: match.index,
          end: match.index + match[0].length,
        })),
    };
    const options = { detectors: [...defaultDetectors, custom] };
    expect((await redactAsync('Thanks, Priyanka. Regards, Tom', options)).text).toBe(
      'Thanks, [PERSON_1]. Regards, [PERSON_2]',
    );
    expect(() => redact('Tom', options)).toThrow(
      expect.objectContaining({ code: 'ASYNC_REQUIRED' }),
    );
  });

  it('conversations', () => {
    const redactor = createRedactor({ strategy: 'fake', seed: 'docs' });
    const session = redactor.session();
    expect(session.redact('Sarah Connor wrote in from sarah.connor@skynet.io.').text).toBe(
      'Tobias Langley wrote in from ivy.ibarra@example.com.',
    );
    expect(session.redact('Draft a follow-up to Sarah.').text).toBe('Draft a follow-up to Tobias.');
    expect(session.restore('Done, I addressed it to Tobias.')).toBe(
      'Done, I addressed it to Sarah.',
    );
    const resumed = redactor.session(JSON.parse(JSON.stringify(session.map)));
    expect(resumed.restore('Langley')).toBe('Connor');
  });

  it('structured data', () => {
    const messages = [
      { role: 'user', content: 'I am jane@acme.io' },
      { role: 'user', content: 'Reach me at jane@acme.io or 10.0.0.12' },
    ];
    const { value, map } = redactObject(messages);
    expect(value).toEqual([
      { role: 'user', content: 'I am [EMAIL_1]' },
      { role: 'user', content: 'Reach me at [EMAIL_1] or [IP_ADDRESS_1]' },
    ]);
    expect(restoreObject(value, map)).toEqual(messages);
  });
});
