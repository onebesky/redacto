import { describe, expect, it } from 'vitest';
import {
  createLogRedactor,
  createRedactor,
  dateDetector,
  defaultDetectors,
  detect,
  redact,
  redactAsync,
  redactObject,
  regexDetector,
  restore,
  restoreObject,
  type AsyncDetector,
  type Detector,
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

  it('examples: a support message', () => {
    const input = `Hi, I'm Sarah Connor. My card 4111 1111 1111 1111 was charged twice.
Reach me at sarah.connor@example.com or +1 (415) 555-2671.`;
    const out = (strategy: 'token' | 'fake' | 'label' | 'mask'): string =>
      redact(input, { strategy, seed: 'docs' }).text;
    expect(out('token')).toBe(
      "Hi, I'm [PERSON_1]. My card [CREDIT_CARD_1] was charged twice.\nReach me at [EMAIL_1] or [PHONE_1].",
    );
    expect(out('fake')).toBe(
      "Hi, I'm Tobias Langley. My card 4300 5381 9429 4532 was charged twice.\nReach me at ivy.ibarra@example.com or +1 (647) 191-2124.",
    );
    expect(out('label')).toBe(
      "Hi, I'm [PERSON]. My card [CREDIT_CARD] was charged twice.\nReach me at [EMAIL] or [PHONE].",
    );
    expect(out('mask')).toBe(
      "Hi, I'm ***** ******. My card **** **** **** **** was charged twice.\nReach me at ************************ or ** ***** ********.",
    );
  });

  it('examples: logs, chat messages and the round trip', () => {
    const log = [
      '2026-03-02 10:14:07 login ok user=maria@corp.example ip=203.0.113.42',
      `export AWS_ACCESS_KEY_ID=${['AKIA', 'IOSFODNN7EXAMPLE'].join('')}`,
      'curl https://api.internal.example/v1/users',
    ].join('\n');
    expect(redact(log).text).toBe(
      [
        '2026-03-02 10:14:07 login ok user=[EMAIL_1] ip=[IP_ADDRESS_1]',
        'export AWS_ACCESS_KEY_ID=[SECRET_1]',
        'curl [URL_1]',
      ].join('\n'),
    );
    expect(
      redactObject([
        { role: 'user', content: 'Refund Dr. Chen, IBAN GB82 WEST 1234 5698 7654 32' },
        { role: 'user', content: 'Chen asked again' },
      ]).value,
    ).toEqual([
      { role: 'user', content: 'Refund Dr. [PERSON_1], IBAN [IBAN_1]' },
      { role: 'user', content: '[PERSON_1] asked again' },
    ]);
    const { text, map } = redact('Ticket for Priyanka Raman (order ORD-48213), project Bluebird.', {
      terms: { PERSON: ['Priyanka Raman'], PROJECT: ['Bluebird'] },
      patterns: { ORDER_ID: /\bORD-\d+\b/ },
    });
    expect(text).toBe('Ticket for [PERSON_1] (order [ORDER_ID_1]), project [PROJECT_1].');
    expect(map).toEqual({
      version: 1,
      entries: [
        { replacement: '[PERSON_1]', original: 'Priyanka Raman', type: 'PERSON' },
        { replacement: '[ORDER_ID_1]', original: 'ORD-48213', type: 'ORDER_ID' },
        { replacement: '[PROJECT_1]', original: 'Bluebird', type: 'PROJECT' },
      ],
    });
    expect(restore('I refunded [PERSON_1] for [ORDER_ID_1].', map)).toBe(
      'I refunded Priyanka Raman for ORD-48213.',
    );
  });

  it('extending', () => {
    const plate = regexDetector({
      name: 'uk-plate',
      type: 'LICENSE_PLATE',
      pattern: /\b[A-Z]{2}\d{2} ?[A-Z]{3}\b/g,
      score: 0.8,
    });
    const employees = new Set(['E1042', 'E2210']);
    const employeeId: Detector = {
      name: 'employee-id',
      type: 'EMPLOYEE_ID',
      *detect(text) {
        for (const match of text.matchAll(/\bE\d{4}\b/g)) {
          if (employees.has(match[0]))
            yield { start: match.index, end: match.index + match[0].length };
        }
      },
    };
    expect(
      redact('Car AB12 CDE belongs to E1042, not E9999.', {
        detectors: [...defaultDetectors, plate, employeeId],
      }).text,
    ).toBe('Car [LICENSE_PLATE_1] belongs to [EMPLOYEE_ID_1], not E9999.');
    expect(
      redact('Car AB12 CDE belongs to E1042.', {
        detectors: [plate, employeeId],
        strategy: 'fake',
        seed: 'docs',
        fakers: {
          LICENSE_PLATE: ({ rng }) => `ZZ${rng.int(10, 99)} ZZZ`,
          EMPLOYEE_ID: ({ index }) => `E000${index}`,
        },
      }).text,
    ).toBe('Car ZZ35 ZZZ belongs to E0001.');
    expect(
      redact('Mail a@b.io and c@d.io', {
        strategy: ({ type, index }) => `<${type.toLowerCase()}:${index}>`,
      }).text,
    ).toBe('Mail <email:1> and <email:2>');
    expect(redact('Mail a@b.io', { tokenFormat: (type, n) => `{{${type}_${n}}}` }).text).toBe(
      'Mail {{EMAIL_1}}',
    );
    expect(
      redact('Card 4111 1111 1111 1111, mail a@b.io', {
        strategy: { default: 'token', CREDIT_CARD: 'mask', EMAIL: 'fake' },
        seed: 'docs',
      }).text,
    ).toBe('Card **** **** **** ****, mail ivy.ibarra@example.com');
  });

  it('redacting logs', () => {
    const redactLog = createLogRedactor({ hash: { key: 'example-key' } });
    expect(redactLog('login failed for maria@corp.example from 203.0.113.42')).toBe(
      'login failed for [EMAIL:824334b3] from [IP_ADDRESS:e35a73b6]',
    );
    expect(
      redactLog({
        message: 'profile updated',
        user: { email: 'maria@corp.example', password: 'hunter2', card: '4111 1111 1111 1111' },
        headers: { authorization: 'Bearer abc.def.ghi' },
        attempt: 3,
      }),
    ).toEqual({
      message: 'profile updated',
      user: {
        email: '[EMAIL:824334b3]',
        password: '[SECRET:0d9dabe3]',
        card: '[CREDIT_CARD:ce074df6]',
      },
      headers: { authorization: '[SECRET:b6353797]' },
      attempt: 3,
    });
    expect(
      redact('Email Sarah Connor at sarah.connor@skynet.io or call +1 (415) 555-2671.', {
        strategy: 'hash',
        hash: { key: 'example-key' },
      }).text,
    ).toBe('Email [PERSON:bd76e639] at [EMAIL:74b4a757] or call [PHONE:1c711b60].');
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
