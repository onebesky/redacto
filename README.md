# redacto

[![CI](https://github.com/onebesky/redacto/actions/workflows/ci.yml/badge.svg)](https://github.com/onebesky/redacto/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/redacto.svg)](https://www.npmjs.com/package/redacto)
[![license](https://img.shields.io/npm/l/redacto.svg)](./LICENSE)
![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)

**Offline, reversible redaction of sensitive data for LLM pipelines.**

redacto takes personal data and secrets out of text before it reaches a model, and puts them back into the model's answer afterwards. It runs entirely in your process: no network calls, no model downloads, no dependencies.

```ts
import { redact, restore } from 'redacto';

const { text, map } = redact(
  'Email Sarah Connor at sarah.connor@skynet.io or call +1 (415) 555-2671.',
);
// text: 'Email [PERSON_1] at [EMAIL_1] or call [PHONE_1].'

const answer = await llm(text);
// 'I emailed [EMAIL_1] and left [PERSON_1] a voicemail on [PHONE_1].'

restore(answer, map);
// 'I emailed sarah.connor@skynet.io and left Sarah Connor a voicemail on +1 (415) 555-2671.'
```

> [!WARNING]
> **Person names are only partly detected.** redacto finds names by rules: after a title (`Dr. Chen`), or a common given name followed by a surname (`Sarah Connor`). It misses lone first names, lowercase names, and names it has no cue for. In `Thanks, john. Regards, Priyanka` nothing is redacted. If names matter to you, pass the ones you know through [`terms`](#your-own-sensitive-data) and read [Accuracy and limitations](#accuracy-and-limitations) before relying on the defaults.

## Contents

- [Why](#why)
- [Install](#install)
- [Replacement strategies](#replacement-strategies)
- [What it detects](#what-it-detects)
- [Your own sensitive data](#your-own-sensitive-data)
- [Dates](#dates)
- [Names](#names)
- [Conversations](#conversations)
- [Restoring](#restoring)
- [Files and the command line](#files-and-the-command-line)
- [API](#api)
- [Accuracy and limitations](#accuracy-and-limitations)
- [Security notes](#security-notes)

## Why

Sending customer data to a hosted model is often a compliance problem, and cloud redaction services such as Amazon Comprehend solve it by sending the same data to yet another service. redacto does the detection locally, so the sensitive values never leave your machine, and it keeps a map so the response can be restored in code.

- **Offline and deterministic.** Pattern matching with checksum validation (Luhn, IBAN mod 97), not a model. The same input gives the same detections every time.
- **Reversible.** Every replacement is recorded in a plain JSON map. The same value always gets the same replacement, so the model can still tell who is who.
- **Built for model output.** Restoring tolerates the ways models rewrite placeholders, works on streamed responses, and never shows a half-restored token.
- **Small.** Zero dependencies, ESM and CommonJS, typed, runs in Node.js 20+, browsers and edge runtimes.

## Install

```sh
npm install redacto
```

## Replacement strategies

Choose how values are replaced with the `strategy` option. (The fake values shown in this README were generated with `seed: 'docs'`.)

| Strategy          | Output for the example above                                                | Reversible |
| ----------------- | --------------------------------------------------------------------------- | ---------- |
| `token` (default) | `Email [PERSON_1] at [EMAIL_1] or call [PHONE_1].`                          | yes        |
| `fake`            | `Email Tobias Langley at ivy.ibarra@example.com or call +1 (647) 191-2124.` | yes        |
| `label`           | `Email [PERSON] at [EMAIL] or call [PHONE].`                                | no         |
| `mask`            | `Email ***** ****** at ********************** or call ** ***** ********.`   | no         |
| a function        | whatever it returns                                                         | yes        |

**`token`** is the safest choice for round trips. Models copy tokens verbatim, and a token cannot be confused with real text.

**`fake`** produces realistic, unique stand-ins, which helps when the model should write natural prose or when placeholder syntax would confuse it. Fakes keep the format of the original (a UK phone number stays a UK phone number, a Visa card stays a Luhn-valid Visa number) and use reserved ranges where they exist: `example.com` domains, documentation IP ranges, never-issued SSN area numbers. Fakes are drawn from a seeded generator and are not derived from the original value, so a fake reveals nothing about what it replaced.

```ts
redact(text, { strategy: 'fake', seed: 'any-string' }); // same seed and input, same output
```

**`label`** and **`mask`** are for one-way redaction, such as logs.

```ts
redact(text, { strategy: 'label', label: '[REDACTED]' });
redact(text, { strategy: 'mask', mask: { char: '#', keepEnd: 4 } }); // ############1111
```

Strategies can differ per entity type:

```ts
redact('key AKIAIOSFODNN7EXAMPLE for jane@acme.io', {
  strategy: { default: 'fake', SECRET: 'label' },
});
// 'key [SECRET] for ivy.ibarra@example.com'
```

### Bring your own generator

A strategy can be a function, which makes it easy to plug in a library such as [faker](https://fakerjs.dev). redacto guarantees uniqueness: if the result collides with another replacement or with the text, the function is called again with a higher `attempt`.

```ts
import { faker } from '@faker-js/faker';

redact(text, {
  strategy: ({ type, rng }) => {
    faker.seed(rng.int(0, 2 ** 31));
    if (type === 'EMAIL') return faker.internet.email();
    if (type === 'PERSON') return faker.person.fullName();
    return `[${type}_${faker.string.alphanumeric(6)}]`;
  },
});
```

To replace only some of the built-in fakes, pass `fakers: { EMAIL: (ctx) => … }` together with `strategy: 'fake'`.

## What it detects

| Type          | Detector     | Finds                                                                                                                                                              |
| ------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `EMAIL`       | `email`      | Email addresses                                                                                                                                                    |
| `PHONE`       | `phone`      | International (`+44 20 7946 0958`), North American and trunk-prefixed national numbers                                                                             |
| `CREDIT_CARD` | `creditCard` | 13–19 digit card numbers that pass the Luhn check                                                                                                                  |
| `IBAN`        | `iban`       | IBANs with valid check digits and country length                                                                                                                   |
| `US_SSN`      | `ssn`        | US Social Security numbers, excluding never-issued ranges                                                                                                          |
| `IP_ADDRESS`  | `ip`         | IPv4 and IPv6 addresses                                                                                                                                            |
| `MAC_ADDRESS` | `mac`        | MAC addresses                                                                                                                                                      |
| `URL`         | `url`        | `http(s)://` and `www.` URLs                                                                                                                                       |
| `SECRET`      | `secret`     | AWS, GitHub, Slack, Stripe, Google, npm and `sk-` keys, JWTs, bearer tokens, private key blocks, passwords in connection strings and in `password = …` assignments |
| `PERSON`      | `name`       | **Heuristic, incomplete.** Names after a title (`Dr. Chen`) and common given names followed by a surname (`Sarah Connor`). See [Names](#names)                     |
| `UUID`        | `uuid`       | UUIDs. Not enabled by default                                                                                                                                      |
| `DATE`        | `date`       | Calendar dates. Not enabled by default, and configurable. See [Dates](#dates)                                                                                      |

Select detectors by name. The list replaces the default set:

```ts
import { defaultDetectors, redact } from 'redacto';

redact(text, { detectors: ['email', 'phone'] });
redact(text, { detectors: [...defaultDetectors, 'uuid'] });
```

Every entity carries a confidence `score`. Checksum-validated and well-known formats score 0.85 and above; heuristic matches such as `password = …` assignments and names score 0.6. Raise `minScore` (default `0.5`) to keep only the confident ones.

To see what would be redacted without changing anything:

```ts
import { detect } from 'redacto';

detect('Card 4111 1111 1111 1111');
// [{ type: 'CREDIT_CARD', value: '4111 1111 1111 1111', start: 5, end: 24, score: 0.95, detector: 'creditCard' }]
```

## Your own sensitive data

Pattern matching cannot know that "Apollo" is a confidential project or that "Jane Doe" is a customer. Tell it:

```ts
redact('Apollo launch: ticket EMP-123456, ask Jane Doe (jane@acme.io) or support@acme.io', {
  // Known values, matched as whole words, ignoring case.
  terms: { PROJECT: ['Apollo'], PERSON: ['Jane Doe'] },
  // Your own formats.
  patterns: { EMPLOYEE_ID: /\bEMP-\d{6}\b/ },
  // Values that must stay readable.
  allow: ['support@acme.io'],
});
// '[PROJECT_1] launch: ticket [EMPLOYEE_ID_1], ask [PERSON_1] ([EMAIL_1]) or support@acme.io'
```

`terms` scales to lists of tens of thousands of entries, so loading your customer names is a practical way to get full recall on people.

For anything more involved, write a detector. It is an object with a `detect` method that returns spans:

```ts
import { defaultDetectors, redact, regexDetector, type Detector } from 'redacto';

const licensePlate: Detector = {
  name: 'license-plate',
  type: 'LICENSE_PLATE',
  *detect(text) {
    for (const match of text.matchAll(/\b[A-Z]{2}-\d{3}-[A-Z]{2}\b/g)) {
      yield { start: match.index, end: match.index + match[0].length };
    }
  },
};

// Or build one from a regular expression, with a capture group and validation:
const orderId = regexDetector({
  name: 'order-id',
  type: 'ORDER_ID',
  pattern: /order #(\d+)/i,
  group: 1,
  validate: (value) => value.length >= 6,
});

redact(text, { detectors: [...defaultDetectors, licensePlate, orderId] });
```

## Dates

Dates are not redacted by default: most dates in a text are not personal, and a model often needs them. Turn the `date` detector on to redact all of them, or configure `dateDetector` to pick the ones that matter.

```ts
import { dateDetector, defaultDetectors, redact } from 'redacto';

const text = 'Sarah Connor, born 17/05/1990, has an appointment on 03/04/2024.';

// Every date
redact(text, { detectors: [...defaultDetectors, 'date'] }).text;
// '[PERSON_1], born [DATE_1], has an appointment on [DATE_2].'

// Only dates of birth
const birthDates = dateDetector({
  type: 'DATE_OF_BIRTH',
  order: 'DMY',
  context: ['born', 'DOB', 'date of birth'],
});
redact(text, { detectors: [...defaultDetectors, birthDates] }).text;
// '[PERSON_1], born [DATE_OF_BIRTH_1], has an appointment on 03/04/2024.'
```

| Option               | Default                         | Description                                                                                                      |
| -------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `formats`            | `['iso', 'numeric', 'written']` | `iso`: `2024-01-15`, with optional time. `numeric`: `15/01/2024`. `written`: `15 January 2024`, `Jan 15th, 2024` |
| `order`              | `'any'`                         | `'DMY'` or `'MDY'` rejects numeric dates that are invalid in that order                                          |
| `twoDigitYears`      | `false`                         | Accept `15/01/24`                                                                                                |
| `minYear`, `maxYear` | `1900`, `2100`                  | Years outside the range are not dates                                                                            |
| `context`            |                                 | Words or a regular expression that must lead up to the date                                                      |
| `contextWindow`      | `40`                            | How many characters before the date are searched for `context`                                                   |
| `monthNames`         |                                 | Month names in other languages, in addition to English                                                           |
| `patterns`           |                                 | Extra regular expressions that count as dates, such as `/\bQ[1-4] \d{4}\b/`                                      |
| `type`, `name`       | `'DATE'`, `'date'`              | Entity type and detector name of the matches                                                                     |

Dates are validated (no 30 February, no month 13). With the `fake` strategy a date becomes a random valid date in the same notation; to use that for your own type, pass `fakers: { DATE_OF_BIRTH: builtinFakers.DATE }`.

## Names

Names are the hardest thing to find without a language model, and redacto does not pretend otherwise. The built-in `name` detector is rule-based:

| Text                                  | Result                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `Dr. Chen`, `Mrs Okonkwo`             | found: a title precedes the name                                       |
| `Sarah Connor`, `John F. Kennedy`     | found: a common given name, then a surname                             |
| `Sarah` after `Sarah Connor` was seen | found: part of a name that is already known                            |
| `Priyanka`, `Regards, Tom`            | **missed**: a lone name with no cue                                    |
| `Xiuying Zhang`, `Oluwaseun Adebayo`  | **missed**: the given name is not in the built-in list                 |
| `sarah connor`, `SARAH CONNOR`        | **missed**: not written in name case                                   |
| `Mark Down`, `Frank Discussion`       | **false positive**: a capitalised phrase that starts with a given name |

Ways to close the gap, from most to least reliable:

1. **Supply the names you know.** In most applications the names in a prompt come from your own records: the customer, the account owner, the people on a ticket. Pass them as `terms: { PERSON: [...] }`. They are matched exactly and with full confidence, and lists of tens of thousands are fast.
2. **Run a named-entity model and pass its findings as `terms`.** redacto has no model built in. If you run one yourself, such as a local NER model, feed the names it finds into `terms` for that text. Everything else (consistent replacements, the map, restoring) works unchanged.
3. **Add patterns** for the places names appear in your data, for example `patterns: { PERSON: /(?<=^From: ).+$/m }`.

Detectors are synchronous, so a model cannot be called from inside one; step 2 is the supported way to combine redacto with a model today.

## Conversations

Replacements must stay consistent across the turns of a chat. A session keeps one map and extends it with every call:

```ts
import { createRedactor } from 'redacto';

const redactor = createRedactor({ strategy: 'fake', seed: 'docs' }); // options are compiled once
const session = redactor.session();

session.redact('Sarah Connor wrote in from sarah.connor@skynet.io.').text;
// 'Tobias Langley wrote in from ivy.ibarra@example.com.'

session.redact('Draft a follow-up to Sarah.').text;
// 'Draft a follow-up to Tobias.'

session.restore('Done, I addressed it to Tobias.');
// 'Done, I addressed it to Sarah.'

// Persist and resume later:
const saved = JSON.stringify(session.map);
const resumed = redactor.session(JSON.parse(saved));
```

Note the second turn: once a full name is known, its parts are redacted on their own too, and with fakes they line up (`Sarah` becomes the first name of Sarah Connor's stand-in). Turn this off with `propagateNames: false`.

Without a session, pass the previous map along: `redact(text, { map })`.

To redact structured data such as a list of chat messages, use `redactObject`. It walks arrays and plain objects, redacts string values (never keys), and returns a deep copy:

```ts
import { redactObject, restoreObject } from 'redacto';

const { value, map } = redactObject([
  { role: 'user', content: 'I am jane@acme.io' },
  { role: 'user', content: 'Reach me at jane@acme.io or 10.0.0.12' },
]);
// [{ role: 'user', content: 'I am [EMAIL_1]' },
//  { role: 'user', content: 'Reach me at [EMAIL_1] or [IP_ADDRESS_1]' }]

restoreObject(value, map); // the original messages
```

## Restoring

`restore(text, map)` replaces every known replacement in a single pass. It is designed for text a model wrote, so by default it also handles:

- **Reformatted tokens.** `[email_1]`, `[EMAIL 1]`, `[ EMAIL_1 ]` and the Markdown-escaped `\[EMAIL\_1\]` all restore. Disable with `lenient: false`.
- **Partial fake names.** If "Tobias Langley" stands for "Sarah Connor", a lone "Tobias" restores to "Sarah" and "Langley" to "Connor". Disable with `partialNames: false`.

Replacements are matched as whole words, so `[EMAIL_1]` is never mistaken for `[EMAIL_10]`.

### Streaming

A streamed response can split a token across chunks. The stream helpers hold back exactly the text that might still become a replacement and emit everything else immediately:

```ts
import { restoreIterable } from 'redacto';

for await (const chunk of restoreIterable(llmTextStream, map)) {
  process.stdout.write(chunk);
}
```

There is also `createRestoreStream(map)` with `write(chunk)` / `end()` for manual control, and `createRestoreTransform(map)`, a web `TransformStream` for `readable.pipeThrough(...)`.

## Files and the command line

The `redacto/node` entry point adds file helpers. JSON files are redacted value by value, so the result is still valid JSON.

```ts
import { redactFile, restoreFile } from 'redacto/node';

const { map } = await redactFile('ticket.json', { output: 'ticket.redacted.json' });
await restoreFile('answer.json', map, { output: 'answer.restored.json' });
```

The package also installs a `redacto` command:

```sh
# Redact a file and keep the map
redacto redact notes.txt --map notes.map.json --output notes.redacted.txt

# Put the original values back
redacto restore notes.redacted.txt --map notes.map.json

# Use it in a pipeline
cat prompt.txt | redacto redact -s fake -m map.json | my-llm | redacto restore -m map.json

# See what would be redacted
redacto detect notes.txt
```

`redacto redact` extends the map file if it already exists and writes it readable by the owner only. Run `redacto --help` for all options.

redacto reads text. To redact PDF or Word documents, extract their text with a tool of your choice first.

## API

### Functions

| Function                                 | Description                                                                   |
| ---------------------------------------- | ----------------------------------------------------------------------------- |
| `redact(text, options?)`                 | Returns `{ text, map, entities }`                                             |
| `restore(text, map, options?)`           | Returns the text with original values put back                                |
| `detect(text, options?)`                 | Returns the entities that would be redacted                                   |
| `redactObject(value, options?)`          | Redacts every string in a JSON-like value. Returns `{ value, map, entities }` |
| `restoreObject(value, map, options?)`    | Restores every string in a JSON-like value                                    |
| `createRedactor(options?)`               | Returns a reusable `{ detect, redact, redactObject, session }`                |
| `createRestoreStream(map, options?)`     | Returns `{ write(chunk), end() }` for chunked text                            |
| `restoreIterable(chunks, map, options?)` | Async generator over restored chunks                                          |
| `createRestoreTransform(map, options?)`  | Web `TransformStream<string, string>`                                         |
| `mergeMaps(...maps)`                     | Combines maps, throwing if they contradict each other                         |
| `assertValidMap(value)`                  | Validates a map loaded from storage                                           |
| `regexDetector(spec)`                    | Builds a detector from a regular expression                                   |
| `dateDetector(options?)`                 | Builds a configurable date detector                                           |
| `builtinFakers`                          | The built-in fake generators by entity type, for reuse with your own types    |

### Redact options

| Option               | Default            | Description                                                                    |
| -------------------- | ------------------ | ------------------------------------------------------------------------------ |
| `strategy`           | `'token'`          | `'token'`, `'fake'`, `'label'`, `'mask'`, a function, or one of these per type |
| `detectors`          | `defaultDetectors` | Built-in names and/or `Detector` objects                                       |
| `terms`              |                    | Known values by type: `{ PERSON: ['Jane Doe'] }`                               |
| `caseSensitiveTerms` | `false`            | Match `terms` case-sensitively                                                 |
| `patterns`           |                    | Regular expressions by type: `{ EMPLOYEE_ID: /EMP-\d{6}/ }`                    |
| `allow`              |                    | Strings or regular expressions that are never redacted                         |
| `minScore`           | `0.5`              | Ignore matches below this confidence                                           |
| `propagateNames`     | `true`             | Also redact the parts of known person names                                    |
| `seed`               | random             | Makes fakes and custom replacers reproducible                                  |
| `map`                |                    | A map from an earlier call to extend                                           |
| `tokenFormat`        | `[TYPE_n]`         | `(type, index) => string`                                                      |
| `label`              | `[TYPE]`           | String or `(type) => string` for the `label` strategy                          |
| `mask`               | `{ char: '*' }`    | `{ char, keepStart, keepEnd }` for the `mask` strategy                         |
| `fakers`             |                    | Fake generators by type, overriding the built-in ones                          |

Entity types are `UPPER_SNAKE_CASE` strings. Invalid options throw a `RedactoError` with a `code`.

### The map

```jsonc
{
  "version": 1,
  "entries": [
    { "replacement": "[EMAIL_1]", "original": "sarah.connor@skynet.io", "type": "EMAIL" },
  ],
}
```

The map is plain JSON. It contains every original value, so store it with the same care as the data it protects.

## Accuracy and limitations

redacto is a rules engine, and it is honest about what that means.

- **Structured data is where it is strong.** Emails, card numbers, IBANs, SSNs, IP addresses and well-known key formats have shapes and checksums that rules detect with high precision.
- **Names are a heuristic.** The `name` detector needs a cue: a title, or a common given name followed by a capitalised surname. It will miss unusual names, single names without a title, and names in lowercase, and it can flag a capitalised phrase that is not a name. For reliable name redaction, supply the names you know through `terms`. See [Names](#names).
- **Dates are opt-in.** No date is redacted unless you enable the `date` detector. See [Dates](#dates).
- **Not detected:** postal addresses, national ID formats other than the US SSN, and free-form medical or financial details. Add `patterns` or detectors for the formats that matter to you.
- **Phone numbers are ambiguous.** Without a `+` prefix or a recognisable national format, a digit sequence is only treated as a phone number when a word such as "phone" or "tel" precedes it.
- **Fakes share a namespace with real text.** A fake is guaranteed not to occur in the text being redacted, and a session also keeps fake names away from words used earlier in the conversation. If a real name later turns out to equal a fake one, it gets a replacement of its own. A session resumed from a stored map no longer knows the earlier texts, so this protection starts afresh. Tokens have none of these concerns; use them when you need a hard guarantee.
- **Pass original text to `redact`.** Replacements from the map are recognised in the input and left alone, so re-redacting chat history is safe. The exception is a lone word of a fake person name, which is treated as real text for the reason above.
- **A model can paraphrase a fake.** `restore` only restores what it can find. If the model translates, abbreviates or misspells a fake value, it stays as written. Tokens are far more robust than fakes in this respect.

Redaction reduces risk; it is not proof of anonymisation. What remains in the text, such as a job title or a rare event, can still identify a person. Treat redacto as one layer of a privacy design, and review its output on your own data before relying on it.

### Compared with Amazon Comprehend

Comprehend's PII detection uses a trained model and is considerably better at finding names and addresses in free text; redacto's name detection is not a substitute for it. redacto runs locally with no per-request cost, is deterministic, catches secrets and credentials, and handles the round trip (consistent replacements, the map, restoring model output) that Comprehend leaves to you. If you already know the names involved and can pass them as `terms`, or your sensitive data is mostly structured, redacto can replace it. If you depend on finding unknown names in free text, it cannot do that on its own.

## Security notes

- The map and the `entities` array hold the original values. Keep them out of logs and third-party services.
- The default seed is random. A fixed `seed` makes output reproducible, which is useful in tests; it does not weaken the fakes, because they are never derived from the original values.
- The built-in detectors are tested against adversarial input to make sure their running time stays linear in the length of the text.
- To report a vulnerability, see [SECURITY.md](./SECURITY.md).

## Contributing

Issues and pull requests are welcome, in particular new detectors with tests. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

[MIT](./LICENSE)
