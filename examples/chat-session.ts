/**
 * Keep replacements consistent over a whole conversation with a session, and
 * use realistic fake values instead of tokens.
 *
 *   npx tsx examples/chat-session.ts
 */
import { createRedactor } from '@skybearlabs/redacto';

const redactor = createRedactor({
  strategy: 'fake',
  seed: 'demo', // reproducible output; omit in production
  terms: { COMPANY: ['Cyberdyne Systems'] }, // values only you know are sensitive
  fakers: { COMPANY: ({ index }) => `Company ${String.fromCharCode(64 + index)}` },
});

// One session per conversation: the same person is the same fake person in every turn.
const session = redactor.session();

const turns = [
  'Sarah Connor from Cyberdyne Systems wrote in from sarah.connor@skynet.io.',
  'Draft a follow-up to Sarah and copy miles.dyson@skynet.io.',
];
for (const turn of turns) console.log('user  →', session.redact(turn).text);

// The model answers in terms of the fakes, and may use just a first name.
const { entries } = session.map;
const fakePerson = entries.find((entry) => entry.type === 'PERSON')!.replacement;
const fakeCopy = entries.at(-1)!.replacement;
const answer = `Done. I addressed it to ${fakePerson.split(' ')[0]} and copied ${fakeCopy}.`;

console.log('model →', answer);
console.log('user  ←', session.restore(answer));

// Store the map to resume later: redactor.session(JSON.parse(saved)).
// It contains the original values, so protect it like the data itself.
console.log('\nmap:', JSON.stringify(session.map, null, 2));
