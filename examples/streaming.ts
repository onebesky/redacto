/**
 * Restore a streamed response without ever showing a half-restored token.
 *
 *   npx tsx examples/streaming.ts
 */
import { redact, restoreIterable } from '@skybearlabs/redacto';

const { text, map } = redact('Summarise: jane@acme.io asked for access to 10.0.0.12.');
console.log('sent:', text, '\n');

/** Stands in for a model's text stream; note how it splits tokens across chunks. */
async function* modelStream(): AsyncGenerator<string> {
  const answer = 'Summary: [EMAIL_1] requested access to [IP_ADDRESS_1]. Reply to [email 1]?';
  for (let i = 0; i < answer.length; i += 7) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    yield answer.slice(i, i + 7);
  }
}

for await (const chunk of restoreIterable(modelStream(), map)) {
  process.stdout.write(chunk);
}
process.stdout.write('\n');
