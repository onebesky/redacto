<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="redacto" width="284" height="80">
  </picture>
</p>

# redacto

[![CI](https://github.com/onebesky/redacto/actions/workflows/ci.yml/badge.svg)](https://github.com/onebesky/redacto/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@skybearlabs/redacto.svg)](https://www.npmjs.com/package/@skybearlabs/redacto)
[![license](https://img.shields.io/npm/l/@skybearlabs/redacto.svg)](./LICENSE)
![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)

**Offline, reversible redaction of sensitive data for LLM pipelines.**

redacto takes personal data and secrets out of text before it reaches a model, and puts them back into the model's answer afterwards. It runs entirely in your process: no network calls, no model downloads, no dependencies.

```ts
import { redact, restore } from '@skybearlabs/redacto';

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
> **Person names are only partly detected.** redacto finds names by rules: after a title (`Dr. Chen`), or a common given name followed by a surname (`Sarah Connor`). It misses lone first names, lowercase names, and names it has no cue for. In `Thanks, john. Regards, Priyanka` nothing is redacted. If names matter to you, pass the ones you know through [`terms`](#your-own-sensitive-data), add the optional [local model](#finding-names-with-a-local-model), and read [Accuracy and limitations](#accuracy-and-limitations) before relying on the defaults.

## Contents

- [Why](#why)
- [Install](#install)
- [Examples](#examples)
- [Replacement strategies](#replacement-strategies)
- [What it detects](#what-it-detects)
- [Your own sensitive data](#your-own-sensitive-data)
- [Dates](#dates)
- [Names](#names)
- [Finding names with a local model](#finding-names-with-a-local-model)
- [Extending redacto](#extending-redacto)
- [Conversations](#conversations)
- [Restoring](#restoring)
- [Redacting logs](#redacting-logs)
- [Files and the command line](#files-and-the-command-line)
- [API](#api)
- [Accuracy and limitations](#accuracy-and-limitations)
- [Security notes](#security-notes)
- [License and dependencies](#license-and-dependencies)

## Why

Sending customer data to a hosted model is often a compliance problem, and a cloud redaction service solves it by sending the same data to yet another service. redacto does the detection locally, so the sensitive values never leave your machine, and it keeps a map so the response can be restored in code.

- **Offline and deterministic.** Pattern matching with checksum validation (Luhn, IBAN mod 97), not a model. The same input gives the same detections every time.
- **Reversible.** Every replacement is recorded in a plain JSON map. The same value always gets the same replacement, so the model can still tell who is who.
- **Built for model output.** Restoring tolerates the ways models rewrite placeholders, works on streamed responses, and never shows a half-restored token.
- **Small.** Zero dependencies, ESM and CommonJS, typed, runs in Node.js 20+, browsers and edge runtimes.

## Install

```sh
npm install @skybearlabs/redacto
```

## Examples

Every output below is produced by the library; the test suite checks them.

### A support message

```ts
import { redact } from '@skybearlabs/redacto';

const input = `Hi, I'm Sarah Connor. My card 4111 1111 1111 1111 was charged twice.
Reach me at sarah.connor@example.com or +1 (415) 555-2671.`;

redact(input, { strategy }).text;
```

| `strategy`          | Output                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `'token'` (default) | `Hi, I'm [PERSON_1]. My card [CREDIT_CARD_1] was charged twice.`<br>`Reach me at [EMAIL_1] or [PHONE_1].`                              |
| `'fake'`            | `Hi, I'm Tobias Langley. My card 4300 5381 9429 4532 was charged twice.`<br>`Reach me at ivy.ibarra@example.com or +1 (647) 191-2124.` |
| `'label'`           | `Hi, I'm [PERSON]. My card [CREDIT_CARD] was charged twice.`<br>`Reach me at [EMAIL] or [PHONE].`                                      |
| `'mask'`            | `Hi, I'm ***** ******. My card **** **** **** **** was charged twice.`<br>`Reach me at ************************ or ** ***** ********.` |

The fake values shown come from `seed: 'docs'`; without a seed they differ on every run. `token` and `fake` can be restored, `label` and `mask` cannot.

### Logs and configuration

```
2026-03-02 10:14:07 login ok user=maria@corp.example ip=203.0.113.42
export AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
curl https://api.internal.example/v1/users
```

becomes

```
2026-03-02 10:14:07 login ok user=[EMAIL_1] ip=[IP_ADDRESS_1]
export AWS_ACCESS_KEY_ID=[SECRET_1]
curl [URL_1]
```

The timestamp stays, because dates are [opt-in](#dates).

### Chat messages

`redactObject` walks any JSON-like value and uses one map for all of it, so the same person gets the same token in every message:

```ts
redactObject([
  { role: 'user', content: 'Refund Dr. Chen, IBAN GB82 WEST 1234 5698 7654 32' },
  { role: 'user', content: 'Chen asked again' },
]).value;
// [
//   { role: 'user', content: 'Refund Dr. [PERSON_1], IBAN [IBAN_1]' },
//   { role: 'user', content: '[PERSON_1] asked again' },
// ]
```

### Your own identifiers, and the round trip

```ts
const { text, map } = redact('Ticket for Priyanka Raman (order ORD-48213), project Bluebird.', {
  terms: { PERSON: ['Priyanka Raman'], PROJECT: ['Bluebird'] },
  patterns: { ORDER_ID: /\bORD-\d+\b/ },
});
// text: 'Ticket for [PERSON_1] (order [ORDER_ID_1]), project [PROJECT_1].'
// map:  { version: 1, entries: [
//         { replacement: '[PERSON_1]',   original: 'Priyanka Raman', type: 'PERSON' },
//         { replacement: '[ORDER_ID_1]', original: 'ORD-48213',      type: 'ORDER_ID' },
//         { replacement: '[PROJECT_1]',  original: 'Bluebird',       type: 'PROJECT' } ] }

// The model answers using the tokens; restore puts the values back.
restore('I refunded [PERSON_1] for [ORDER_ID_1].', map);
// 'I refunded Priyanka Raman for ORD-48213.'
```

## Replacement strategies

Choose how values are replaced with the `strategy` option. (The fake values shown in this README were generated with `seed: 'docs'`, the fingerprints with `hash: { key: 'example-key' }`.)

| Strategy          | Output for the example above                                                | Reversible |
| ----------------- | --------------------------------------------------------------------------- | ---------- |
| `token` (default) | `Email [PERSON_1] at [EMAIL_1] or call [PHONE_1].`                          | yes        |
| `fake`            | `Email Tobias Langley at ivy.ibarra@example.com or call +1 (647) 191-2124.` | yes        |
| `label`           | `Email [PERSON] at [EMAIL] or call [PHONE].`                                | no         |
| `mask`            | `Email ***** ****** at ********************** or call ** ***** ********.`   | no         |
| `hash`            | `Email [PERSON:bd76e639] at [EMAIL:74b4a757] or call [PHONE:1c711b60].`     | no         |
| a function        | whatever it returns                                                         | yes        |

**`token`** is the safest choice for round trips. Models copy tokens verbatim, and a token cannot be confused with real text.

**`fake`** produces realistic, unique stand-ins, which helps when the model should write natural prose or when placeholder syntax would confuse it. Fakes keep the format of the original (a UK phone number stays a UK phone number, a Visa card stays a Luhn-valid Visa number) and use reserved ranges where they exist: `example.com` domains, documentation IP ranges, never-issued SSN area numbers. Fakes are drawn from a seeded generator and are not derived from the original value, so a fake reveals nothing about what it replaced.

```ts
redact(text, { strategy: 'fake', seed: 'any-string' }); // same seed and input, same output
```

**`label`**, **`mask`** and **`hash`** are for one-way redaction, such as logs. `hash` replaces a value by a keyed fingerprint that is the same for every occurrence, so values can still be correlated; see [Redacting logs](#redacting-logs).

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
import { defaultDetectors, redact } from '@skybearlabs/redacto';

redact(text, { detectors: ['email', 'phone'] });
redact(text, { detectors: [...defaultDetectors, 'uuid'] });
```

Every entity carries a confidence `score`. Checksum-validated and well-known formats score 0.85 and above; heuristic matches such as `password = …` assignments and names score 0.6. Raise `minScore` (default `0.5`) to keep only the confident ones.

To see what would be redacted without changing anything:

```ts
import { detect } from '@skybearlabs/redacto';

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
import { defaultDetectors, redact, regexDetector, type Detector } from '@skybearlabs/redacto';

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
import { dateDetector, defaultDetectors, redact } from '@skybearlabs/redacto';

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
2. **Add the local model.** The optional [`@skybearlabs/redacto-ner`](#finding-names-with-a-local-model) package finds names with a named-entity model that runs on your machine.
3. **Add patterns** for the places names appear in your data, for example `patterns: { PERSON: /(?<=^From: ).+$/m }`.

## Finding names with a local model

The core of redacto contains no model. The separate `@skybearlabs/redacto-ner` package adds a detector backed by a named-entity recognition model that runs locally through [Transformers.js](https://huggingface.co/docs/transformers.js). The text still never leaves your machine.

```sh
npm install @skybearlabs/redacto-ner @huggingface/transformers
```

```ts
import { defaultDetectors, redactAsync } from '@skybearlabs/redacto';
import { nerDetector } from '@skybearlabs/redacto-ner';

const ner = nerDetector();

const { text, map } = await redactAsync('Thanks, Priyanka. Regards, Tom', {
  detectors: [...defaultDetectors, ner],
});
// 'Thanks, [PERSON_1]. Regards, [PERSON_2]'
```

A model has to be awaited, so it works with the async functions: `redactAsync`, `detectAsync`, `redactObjectAsync`, and the same methods on a redactor or session. They accept every option of their synchronous counterparts and return the same results. The synchronous functions refuse an async detector with an `ASYNC_REQUIRED` error, so a model is never skipped silently.

What to know before you use it:

- **The model is downloaded once**, on first use, from the Hugging Face hub (about 110 MB for the default, 8-bit quantized) and then cached. To stay fully offline, download it in advance and pass the folder: `nerDetector({ model: './models/bert-base-NER', pipelineOptions: { local_files_only: true } })`.
- **It is much slower than rules.** Expect roughly 10 to 50 ms per paragraph on a CPU, against microseconds for the built-in detectors.
- **It is not deterministic across model versions** and it makes mistakes of its own. It is better at names than rules are; it is not perfect. Known names passed as `terms` remain the most reliable source.
- **The default model is English.** Pass another token-classification model with ONNX weights for other languages.
- **By default only people are reported.** Places and organisations can be mapped too: `labels: { PER: 'PERSON', LOC: 'LOCATION', ORG: 'ORGANIZATION' }`.

See the [`@skybearlabs/redacto-ner` README](packages/ner/README.md) for all options. Any model, service or library can be plugged in the same way: an async detector is an object with `name`, `type` and an async `detect(text)` that returns `{ start, end }` matches.

## Extending redacto

Everything redacto does is built from three small pieces that you can supply yourself: detectors that find values, replacers that produce stand-ins, and a token format. Nothing needs to be forked.

### A detector from a regular expression

```ts
import { defaultDetectors, redact, regexDetector } from '@skybearlabs/redacto';

const plate = regexDetector({
  name: 'uk-plate',
  type: 'LICENSE_PLATE',
  pattern: /\b[A-Z]{2}\d{2} ?[A-Z]{3}\b/g,
  score: 0.8,
  // validate: (match) => boolean, for checksums and other checks a pattern cannot express
});
```

### A detector with its own logic

A detector is an object with a `name`, an entity `type` in `UPPER_SNAKE_CASE`, and a `detect(text)` that yields `{ start, end }` positions. It can consult anything you have in memory:

```ts
import type { Detector } from '@skybearlabs/redacto';

const employees = new Set(['E1042', 'E2210']);

const employeeId: Detector = {
  name: 'employee-id',
  type: 'EMPLOYEE_ID',
  *detect(text) {
    for (const match of text.matchAll(/\bE\d{4}\b/g)) {
      if (employees.has(match[0])) yield { start: match.index, end: match.index + match[0].length };
    }
  },
};

redact('Car AB12 CDE belongs to E1042, not E9999.', {
  detectors: [...defaultDetectors, plate, employeeId],
}).text;
// 'Car [LICENSE_PLATE_1] belongs to [EMPLOYEE_ID_1], not E9999.'
```

A match may also carry its own `type` and `score`, so one detector can report several kinds of entity. When detectors overlap, the longest match wins, then the highest score.

### A detector that calls a model or a service

Return a promise, or write an `async *detect`, and use the async functions. This is how [`@skybearlabs/redacto-ner`](#finding-names-with-a-local-model) is built, and it is the place to plug in any other model or lookup:

```ts
import { redactAsync, type AsyncDetector } from '@skybearlabs/redacto';

const crm: AsyncDetector = {
  name: 'crm-customers',
  type: 'PERSON',
  async detect(text) {
    const names = await findCustomerNames(text); // your code
    return names.map(({ start, end }) => ({ start, end, score: 0.95 }));
  },
};

await redactAsync(text, { detectors: [...defaultDetectors, crm] });
```

### Fake values for your own types

The `fake` strategy uses a token for types it has no generator for. Add generators with `fakers`; `rng` is seeded, so output is reproducible when you pass a `seed`:

```ts
redact('Car AB12 CDE belongs to E1042.', {
  detectors: [plate, employeeId],
  strategy: 'fake',
  fakers: {
    LICENSE_PLATE: ({ rng }) => `ZZ${rng.int(10, 99)} ZZZ`,
    EMPLOYEE_ID: ({ index }) => `E000${index}`,
  },
}).text;
// 'Car ZZ35 ZZZ belongs to E0001.'   (with seed: 'docs')
```

redacto calls a generator again if its result is already in use or occurs in the text, and falls back to a token if it returns `undefined`. The built-in generators are exported as `builtinFakers` for reuse.

### Your own replacement scheme

```ts
// A function as the strategy replaces every value your way; it is still reversible.
redact('Mail a@b.io and c@d.io', {
  strategy: ({ type, index }) => `<${type.toLowerCase()}:${index}>`,
}).text;
// 'Mail <email:1> and <email:2>'

// Or keep tokens and change only their look.
redact('Mail a@b.io', { tokenFormat: (type, n) => `{{${type}_${n}}}` }).text;
// 'Mail {{EMAIL_1}}'

// Strategies can differ per type.
redact('Card 4111 1111 1111 1111, mail a@b.io', {
  strategy: { default: 'token', CREDIT_CARD: 'mask', EMAIL: 'fake' },
}).text;
// 'Card **** **** **** ****, mail ivy.ibarra@example.com'   (with seed: 'docs')
```

### Sharing an extension

A detector is plain data and functions, so it can live in your codebase or be published as its own package; `packages/ner` in this repository is a worked example of the latter. Detectors that are broadly useful and need no dependencies are welcome in the core. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## Conversations

Replacements must stay consistent across the turns of a chat. A session keeps one map and extends it with every call:

```ts
import { createRedactor } from '@skybearlabs/redacto';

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
import { redactObject, restoreObject } from '@skybearlabs/redacto';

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
import { restoreIterable } from '@skybearlabs/redacto';

for await (const chunk of restoreIterable(llmTextStream, map)) {
  process.stdout.write(chunk);
}
```

There is also `createRestoreStream(map)` with `write(chunk)` / `end()` for manual control, and `createRestoreTransform(map)`, a web `TransformStream` for `readable.pipeThrough(...)`.

## Redacting logs

Logs collect personal data and secrets without anyone deciding they should: an email in an error message, a token in a request dump, a card number in a stack trace. `createLogRedactor` returns a function to put between your application and its log output.

```ts
import { createLogRedactor } from '@skybearlabs/redacto';

const redactLog = createLogRedactor({ hash: { key: process.env.LOG_HASH_KEY } }); // 'example-key' here

redactLog('login failed for maria@corp.example from 203.0.113.42');
// 'login failed for [EMAIL:824334b3] from [IP_ADDRESS:e35a73b6]'

redactLog({
  message: 'profile updated',
  user: { email: 'maria@corp.example', password: 'hunter2', card: '4111 1111 1111 1111' },
  headers: { authorization: 'Bearer abc.def.ghi' },
  attempt: 3,
});
// {
//   message: 'profile updated',
//   user: { email: '[EMAIL:824334b3]', password: '[SECRET:0d9dabe3]', card: '[CREDIT_CARD:ce074df6]' },
//   headers: { authorization: '[SECRET:b6353797]' },
//   attempt: 3,
// }
```

What makes it suited to logging:

- **One-way, with nothing to store.** The default `hash` strategy replaces a value by a keyed fingerprint (HMAC-SHA-256, shortened). There is no map and no way back from the log to the value.
- **Still searchable.** The same value gets the same fingerprint on every line, so you can follow one user through the logs, count distinct users or join two services' logs, without the logs holding the address.
- **Field names count.** Values under properties such as `password`, `token`, `authorization`, `cookie` or `api_key` are redacted whole, whatever they contain. The built-in list is exported as `defaultLogKeys`; add your own with `keys`, for example `keys: { SECRET: ['pin'], PERSON: ['fullName'] }`. Names match regardless of case, `-` and `_`.
- **It cannot break logging.** It never throws. `Error` objects (message, stack, cause) are redacted, circular references become `'[Circular]'`, and the input is not modified.
- **It fails closed.** If redaction itself fails, the entry is replaced by `[REDACTION_FAILED]` and never written as it was. Pass `onError` to hear about it.
- **Fast enough for hot paths.** Roughly 10 µs for a line with nothing to redact, 50 µs for a typical access-log line and 100 µs for a nested request object, measured on one laptop-class core.

All [redact options](#redact-options) apply, so `terms`, `patterns`, `allow`, `detectors` and other strategies (`label`, `mask`) work here too. Timestamps are left alone because the `date` detector is opt-in.

### The key

|                                        | Without `hash.key` | With `hash.key`                |
| -------------------------------------- | ------------------ | ------------------------------ |
| Same value, same fingerprint           | within one process | everywhere the key is used     |
| Survives a restart                     | no                 | yes                            |
| Someone with the logs can test a guess | no                 | only if they also have the key |

Treat the key like the data it protects and keep it out of the logs' reach. Phone numbers, card numbers and similar values come from a small space: anyone holding both the key and the logs can fingerprint every candidate and match them. Rotate the key to cut the link between old and new logs. Fingerprints are 8 hex digits by default, which is plenty for correlation; raise `hash.length` if you need to tell millions of values apart.

### With a logging library

The redactor is a plain function, so it fits any logger's hook for rewriting entries. Both of these were run against the libraries:

```ts
// pino
import pino from 'pino';

const logger = pino({
  formatters: { log: (entry) => redactLog(entry) },
  hooks: {
    logMethod(args, method) {
      method.apply(
        this,
        args.map((arg) => redactLog(arg)),
      );
    },
  },
});
```

```ts
// winston
import winston from 'winston';

const redactFormat = winston.format((info) => Object.assign(info, redactLog({ ...info })));

const logger = winston.createLogger({
  format: winston.format.combine(redactFormat(), winston.format.json()),
  transports: [new winston.transports.Console()],
});
```

An entry may pass through the redactor twice, as in the pino setup above; the result is the same.

### Log files and pipes

For logs that already exist, or programs you cannot change, redact line by line. Lines that hold JSON are treated as structured entries, everything else as text, and memory use stays flat whatever the size:

```sh
my-app 2>&1 | redacto redact --stream >> app.log
REDACTO_HASH_KEY=... redacto redact old.log --stream -o old.redacted.log
```

```ts
import { createLogTransform } from '@skybearlabs/redacto/node';

child.stdout.pipe(createLogTransform({ hash: { key } })).pipe(logFile);
```

### What it does not do

The limits in [Accuracy and limitations](#accuracy-and-limitations) apply to logs too. In particular, names in free text are only partly found; list field names that hold names under `keys`, and known names under `terms`. A model-based detector cannot be used here, because logging is synchronous. Redacting logs lowers the risk in them; it does not make them anonymous.

## Files and the command line

The `@skybearlabs/redacto/node` entry point adds file helpers. JSON files are redacted value by value, so the result is still valid JSON.

```ts
import { redactFile, restoreFile } from '@skybearlabs/redacto/node';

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

| Function                                          | Description                                                                                                                            |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `redact(text, options?)`                          | Returns `{ text, map, entities }`                                                                                                      |
| `restore(text, map, options?)`                    | Returns the text with original values put back                                                                                         |
| `detect(text, options?)`                          | Returns the entities that would be redacted                                                                                            |
| `redactAsync`, `detectAsync`, `redactObjectAsync` | The same as `redact`, `detect` and `redactObject`, returning promises. Required for async detectors such as `@skybearlabs/redacto-ner` |
| `redactObject(value, options?)`                   | Redacts every string in a JSON-like value. Returns `{ value, map, entities }`                                                          |
| `restoreObject(value, map, options?)`             | Restores every string in a JSON-like value                                                                                             |
| `createLogRedactor(options?)`                     | Returns a fail-safe, one-way function for log messages and entries, with `.line(text)` for log lines                                   |
| `createLogTransform(options?)`                    | From `@skybearlabs/redacto/node`: a stream that redacts logs line by line                                                              |
| `createRedactor(options?)`                        | Returns a reusable `{ detect, redact, redactObject, session }`, plus the async variants                                                |
| `createRestoreStream(map, options?)`              | Returns `{ write(chunk), end() }` for chunked text                                                                                     |
| `restoreIterable(chunks, map, options?)`          | Async generator over restored chunks                                                                                                   |
| `createRestoreTransform(map, options?)`           | Web `TransformStream<string, string>`                                                                                                  |
| `mergeMaps(...maps)`                              | Combines maps, throwing if they contradict each other                                                                                  |
| `assertValidMap(value)`                           | Validates a map loaded from storage                                                                                                    |
| `regexDetector(spec)`                             | Builds a detector from a regular expression                                                                                            |
| `dateDetector(options?)`                          | Builds a configurable date detector                                                                                                    |
| `builtinFakers`                                   | The built-in fake generators by entity type, for reuse with your own types                                                             |

### Redact options

| Option               | Default              | Description                                                                      |
| -------------------- | -------------------- | -------------------------------------------------------------------------------- |
| `strategy`           | `'token'`            | `'token'`, `'fake'`, `'label'`, `'mask'`, a function, or one of these per type   |
| `detectors`          | `defaultDetectors`   | Built-in names and/or `Detector` objects                                         |
| `terms`              |                      | Known values by type: `{ PERSON: ['Jane Doe'] }`                                 |
| `caseSensitiveTerms` | `false`              | Match `terms` case-sensitively                                                   |
| `patterns`           |                      | Regular expressions by type: `{ EMPLOYEE_ID: /EMP-\d{6}/ }`                      |
| `allow`              |                      | Strings or regular expressions that are never redacted                           |
| `minScore`           | `0.5`                | Ignore matches below this confidence                                             |
| `propagateNames`     | `true`               | Also redact the parts of known person names                                      |
| `seed`               | random               | Makes fakes and custom replacers reproducible                                    |
| `map`                |                      | A map from an earlier call to extend                                             |
| `tokenFormat`        | `[TYPE_n]`           | `(type, index) => string`                                                        |
| `label`              | `[TYPE]`             | String or `(type) => string` for the `label` strategy                            |
| `mask`               | `{ char: '*' }`      | `{ char, keepStart, keepEnd }` for the `mask` strategy                           |
| `fakers`             |                      | Fake generators by type, overriding the built-in ones                            |
| `hash`               | random key, 8 digits | `{ key, length, format, normalize }` for the `hash` strategy                     |
| `keys`               |                      | Property names whose values are redacted whole by `redactObject`, by entity type |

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
- **Names are a heuristic.** The `name` detector needs a cue: a title, or a common given name followed by a capitalised surname. It will miss unusual names, single names without a title, and names in lowercase, and it can flag a capitalised phrase that is not a name. For reliable name redaction, supply the names you know through `terms`, and consider the [local model](#finding-names-with-a-local-model). See [Names](#names).
- **Dates are opt-in.** No date is redacted unless you enable the `date` detector. See [Dates](#dates).
- **Not detected:** postal addresses, national ID formats other than the US SSN, and free-form medical or financial details. Add `patterns` or detectors for the formats that matter to you.
- **Phone numbers are ambiguous.** Without a `+` prefix or a recognisable national format, a digit sequence is only treated as a phone number when a word such as "phone" or "tel" precedes it.
- **Fakes share a namespace with real text.** A fake is guaranteed not to occur in the text being redacted, and a session also keeps fake names away from words used earlier in the conversation. If a real name later turns out to equal a fake one, it gets a replacement of its own. A session resumed from a stored map no longer knows the earlier texts, so this protection starts afresh. Tokens have none of these concerns; use them when you need a hard guarantee.
- **Pass original text to `redact`.** Replacements from the map are recognised in the input and left alone, so re-redacting chat history is safe. The exception is a lone word of a fake person name, which is treated as real text for the reason above.
- **A model can paraphrase a fake.** `restore` only restores what it can find. If the model translates, abbreviates or misspells a fake value, it stays as written. Tokens are far more robust than fakes in this respect.

Redaction reduces risk; it is not proof of anonymisation. What remains in the text, such as a job title or a rare event, can still identify a person. Treat redacto as one layer of a privacy design, and review its output on your own data before relying on it.

### Compared with cloud redaction services

Hosted PII detection services use trained models and find names and addresses in free text better than rules do. `@skybearlabs/redacto-ner` narrows that gap for names; for unknown postal addresses a hosted service is still ahead. They come with weaknesses of their own, which are the reason redacto exists:

- **Your text goes to a third party.** The data you set out to protect is sent, unredacted, to another processor that you then have to vet, contract with and name in your privacy documentation.
- **They detect and stop there.** You get offsets or a masked copy back. Keeping replacements consistent across a conversation, storing a map and restoring the model's answer are left for you to build.
- **Masking is one-way.** Values become labels or mask characters. There are no realistic stand-ins, so the downstream model loses the shape of the data.
- **They cost money per unit of text**, so the bill grows with every prompt and every retry.
- **They add a network round trip** to each request, along with rate limits, request size limits, timeouts and an outage you do not control.
- **Results are not reproducible.** The model behind the API can change without notice, so the same text may be redacted differently next month, and you cannot pin a version in a test.
- **They need an account, credentials and connectivity**, which rules out air-gapped environments, most CI pipelines and local development without secrets.
- **Coverage is fixed.** You get the entity types and languages the provider supports; adding your own identifiers, internal code names or a customer list is limited or impossible.

redacto runs in your process with no network access, costs nothing per call, gives the same output for the same input, and covers the whole round trip.

## Security notes

- A `hash.key` lets its holder test guesses against hashed output. Store it as a secret, apart from the logs.
- The map and the `entities` array hold the original values. Keep them out of logs and third-party services.
- The default seed is random. A fixed `seed` makes output reproducible, which is useful in tests; it does not weaken the fakes, because they are never derived from the original values.
- The built-in detectors are tested against adversarial input to make sure their running time stays linear in the length of the text.
- To report a vulnerability, see [SECURITY.md](./SECURITY.md).

## License and dependencies

redacto and redacto-ner are released under the [MIT License](./LICENSE): free to use, modify and distribute, including commercially, as long as the copyright notice is kept.

- **`@skybearlabs/redacto` has no runtime dependencies**, so installing it brings in no third-party code.
- **Development tools** (TypeScript, tsup, Vitest, ESLint, Prettier and what they pull in) are used only to build and test. All are under permissive licenses (MIT, Apache-2.0, ISC, BSD, Blue Oak) except `lightningcss`, a build-time tool under MPL-2.0, which is not modified or shipped. `npm run check:licenses` enforces an allowlist in CI.
- **`@skybearlabs/redacto-ner` is optional**, and what it needs is installed by you, not bundled:
  - [Transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0) and ONNX Runtime (MIT).
  - Transformers.js depends on `sharp`, whose prebuilt `libvips` binaries are LGPL-3.0-or-later. They are dynamically linked and unmodified. redacto-ner does not use them, but they are installed.
  - The default model, [`Xenova/bert-base-NER`](https://huggingface.co/Xenova/bert-base-NER), is published under MIT. It was trained on the CoNLL-2003 dataset; check the terms of any model you choose against your own use.

This is a summary for orientation, not legal advice.

## Contributing

Bug reports, new detectors and documentation fixes are welcome. [CONTRIBUTING.md](./CONTRIBUTING.md) explains how to set up, what makes a change easy to merge, and how contributions are licensed.
