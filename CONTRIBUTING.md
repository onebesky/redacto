# Contributing to redacto

Thanks for helping. Bug reports, detectors for new kinds of data and documentation fixes are all welcome.

## Getting started

You need Node.js 20 or newer.

```sh
git clone https://github.com/onebesky/redacto.git
cd redacto
npm install
npm test
```

Useful scripts:

| Command              | What it does                                         |
| -------------------- | ---------------------------------------------------- |
| `npm test`           | Runs the test suite once                             |
| `npm run test:watch` | Runs tests on every change                           |
| `npm run coverage`   | Runs tests with coverage and enforces the thresholds |
| `npm run lint`       | Lints with ESLint                                    |
| `npm run typecheck`  | Type-checks sources, tests and examples              |
| `npm run format`     | Formats everything with Prettier                     |
| `npm run build`      | Builds `dist/` for the core and for `packages/ner`   |
| `npm run check`      | Everything CI runs, in one command                   |

The examples run straight from source: `npx tsx examples/basic.ts`.

## Project layout

```
src/
  redact.ts        options, detection pipeline, replacement
  restore.ts       restoring, including streams
  map.ts           the redaction map
  object.ts        walking JSON-like values
  detectors/       one file per built-in detector
  strategies/      token, label, mask and fake generators
  node.ts, cli.ts  file helpers and the command-line tool
test/              one test file per area
```

## Design principles

Changes are easier to merge when they follow these:

1. **Offline and dependency-free.** The core makes no network calls and has no runtime dependencies. Anything heavy, such as a model-backed detector, belongs in a separate package that implements the `Detector` interface.
2. **Lossless round trips.** `restore(redact(text).text, map)` must return `text` exactly, for every reversible strategy.
3. **Precision over recall for heuristics.** A false positive hides useful context from the model. Prefer a validated match (checksum, known format, context word) over a loose pattern, and give uncertain matches a low `score`.
4. **Linear time.** Detectors run on untrusted text. Avoid nested or overlapping quantifiers, and add the worst case you can think of to `test/scale.test.ts`.
5. **Fakes must not leak.** A fake value may copy the format of the original, but never anything that identifies it.

## Adding a detector

1. Create `src/detectors/<name>.ts`. Most detectors are a `regexDetector` with a `validate` function.
2. Register it in `src/detectors/index.ts` and add its name and entity type to `src/types.ts`. Add it to `defaultDetectors` only if false positives are rare in ordinary prose.
3. If a realistic fake makes sense, add a generator to `src/strategies/fake.ts`. Without one, the `fake` strategy falls back to a token.
4. Add positive and negative cases to `test/detectors.test.ts`. Negative cases matter as much as positive ones.
5. Document it in the README table.

Test data must be synthetic. Never commit real personal data or working credentials, and build secret-shaped strings at runtime (see the `join` helper in the tests) so secret scanners do not block the push.

## Pull requests

- Keep each pull request to one change, with tests.
- Run `npm run check` before pushing.
- Add a line to the `Unreleased` section of `CHANGELOG.md` for anything users will notice.

## Reporting bugs

For a missed or wrong detection, include the smallest text that shows it, with any real data replaced by made-up values of the same shape, and the options you used.

Security issues should not go in public issues. See [SECURITY.md](./SECURITY.md).

## Repository layout

- `src/`, `test/`: the `redacto` core. It has no runtime dependencies; please keep it that way.
- `packages/ner/`: the optional `redacto-ner` package. Anything that needs a model or another
  heavy dependency belongs in a package of its own like this one, never in the core.

The tests of `packages/ner` run with the root test suite against a stand-in classifier, so no
model is downloaded.
