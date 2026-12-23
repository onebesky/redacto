/**
 * Redact a prompt, send it to a model, restore the answer.
 *
 *   npx tsx examples/basic.ts
 */
import { redact, restore } from '@skybearlabs/redacto';

const prompt = `Write a short, friendly reply to this customer.

From: Sarah Connor <sarah.connor@skynet.io>
Phone: +1 (415) 555-2671
Message: My card 4111 1111 1111 1111 was charged twice, please refund it.`;

// 1. Replace everything sensitive. Nothing leaves your process yet.
const { text, map, entities } = redact(prompt);
console.log('--- sent to the model ---\n' + text);
console.log(`\n(${entities.length} values redacted: ${entities.map((e) => e.type).join(', ')})`);

// 2. Call any model with the redacted text. Stubbed here so the example runs offline.
const callModel = async (input: string): Promise<string> =>
  input.includes('[PERSON_1]')
    ? 'Hi [PERSON_1], sorry about that! We refunded the duplicate charge on [CREDIT_CARD_1] ' +
      'and sent a confirmation to [EMAIL_1].'
    : '';
const answer = await callModel(text);

// 3. Put the real values back, locally.
console.log('\n--- shown to your user ---\n' + restore(answer, map));
