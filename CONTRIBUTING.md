# Contributing to redacto

Thanks for helping. This guide covers how to set up, where things live, what makes a change easy to merge, and how contributions are licensed.

- [Ways to contribute](#ways-to-contribute)
- [Getting started](#getting-started)
- [Repository layout](#repository-layout)
- [Design principles](#design-principles)
- [How to make common changes](#how-to-make-common-changes)
- [Tests](#tests)
- [Style](#style)
- [Dependencies](#dependencies)
- [Pull requests](#pull-requests)
- [Releases](#releases)
- [Licensing of contributions](#licensing-of-contributions)

## Ways to contribute

- **Report a missed or wrong detection.** Open an issue with the smallest text that shows it and the options you used. Replace real data with made-up values of the same shape first.
- **Add or improve a detector**, for example a national ID format, a new kind of API key, or month names for another language.
- **Improve the docs.** Corrections, clearer wording and examples are as welcome as code.
- **Build an extension.** Detectors that need a model or other dependencies belong in their own package; see `packages/ner` for a worked example. Open an issue if you would like yours linked from the README.

For anything larger than a detector or a bug fix, please open an issue first so the approach can be agreed before you spend time on it.

Security problems must not go in public issues. See [SECURITY.md](./SECURITY.md).

## Getting started

You need Node.js 20 or newer.

```sh
git clone https://github.com/onebesky/redacto.git
cd redacto
npm install
npm test
```

| Command                  | What it does                                               |
| ------------------------ | ---------------------------------------------------------- |
| `npm test`               | Runs the test suite once                                   |
| `npm run test:watch`     | Runs tests on every change                                 |
| `npm run coverage`       | Runs tests with coverage and enforces the thresholds       |
| `npm run lint`           | Lints with ESLint                                          |
| `npm run typecheck`      | Type-checks sources, tests and examples                    |
| `npm run format`         | Formats everything with Prettier                           |
| `npm run build`          | Builds `dist/` for the core and for `packages/ner`         |
| `npm run check:licenses` | Checks dependency licenses against the allowlist           |
| `npm run check`          | Everything CI runs, in one command. Run it before you push |

The examples run straight from source: `npx tsx examples/basic.ts`.

## Repository layout

```
src/                 the redacto core
  redact.ts            options, detection pipeline, replacement, sync and async entry points
  restore.ts           restoring, including streams
  map.ts               the redaction map
  object.ts            walking JSON-like values
  detectors/           one file per built-in detector
  strategies/          token, label, mask and fake generators
  data/                name lists
  node.ts, cli.ts      file helpers and the command-line tool
test/                one test file per area of the core
packages/ner/        the optional redacto-ner package (local model for names)
examples/            runnable examples
scripts/             repository tooling
assets/              logo
```

## Design principles

Changes are easier to merge when they follow these:

1. **Offline and dependency-free core.** `redacto` makes no network calls and has no runtime dependencies. Anything that needs a model, a service or a library goes in a separate package that implements the `Detector` or `AsyncDetector` interface.
2. **Lossless round trips.** `restore(redact(text).text, map)` must return `text` exactly, for every reversible strategy.
3. **Precision over recall for heuristics.** A false positive hides useful context from the model. Prefer a validated match (checksum, known format, context word) over a loose pattern, and give uncertain matches a low `score`.
4. **Linear time.** Detectors run on untrusted text. Avoid nested or overlapping quantifiers, and add the worst case you can think of to `test/scale.test.ts`.
5. **Fakes must not leak.** A fake value may copy the format of the original, but never anything that identifies it.
6. **Honest documentation.** If something is a heuristic or has a known gap, the README says so. Do not overstate what a detector finds.

## How to make common changes

### Add a built-in detector

1. Create `src/detectors/<name>.ts`. Most detectors are a `regexDetector` with a `validate` function.
2. Register it in `src/detectors/index.ts` and add its name and entity type to `src/types.ts`. Add it to `defaultDetectors` only if false positives are rare in ordinary prose; otherwise leave it opt-in, like `uuid` and `date`.
3. If a realistic fake makes sense, add a generator to `src/strategies/fake.ts`. Without one, the `fake` strategy falls back to a token.
4. Add positive and negative cases to `test/detectors.test.ts`, and a worst-case input to `test/scale.test.ts`.
5. Add a row to the detector table in the README.

### Add a fake generator

Generators live in `src/strategies/fake.ts`. A generator receives `{ value, rng, index, attempt }` and must draw all randomness from `rng`, never from the original value. Keep the format of the original where it matters (separators, length, checksum) and use ranges reserved for documentation or testing where they exist, as the IP, phone and card generators do.

### Change the README

Examples in the README are checked by `test/readme.test.ts`. When you add or change an example, add or update the matching assertion so the documented output stays true.

### Add an extension package

Follow `packages/ner`: its own `package.json`, `@skybearlabs/redacto` as a peer dependency, heavy libraries as peer dependencies too, and tests that run with the root suite without network access. Use a stand-in for any model.

## Tests

- Every change comes with tests. Bug fixes start with a test that fails without the fix.
- For detectors, negative cases matter as much as positive ones: show what must not match.
- **Test data must be synthetic.** Never commit real personal data or working credentials. Build secret-shaped strings at runtime (see the `join` helper in the tests) so secret scanners do not block the push.
- Coverage thresholds are enforced: 90% for lines, functions and statements, 80% for branches.
- `test/roundtrip.test.ts` runs randomised round trips. If it finds a failure, add the failing input as a fixed case.

## Style

- TypeScript in strict mode. Avoid `any`; prefer narrow types and `unknown` at boundaries.
- Prettier and ESLint decide formatting and lint questions. Run `npm run format`.
- Public functions and options carry a JSDoc comment, because it shows up in editors.
- Throw `RedactoError` with a code for anything a caller might want to handle.
- Comments explain why, not what.

## Dependencies

- **No runtime dependencies in the core.** A pull request that adds one will not be merged.
- Development dependencies must be under a license on the allowlist in `scripts/check-licenses.mjs` (MIT, Apache-2.0, ISC, BSD and similar). `npm run check:licenses` fails otherwise. Copyleft licenses such as GPL and AGPL are not accepted. Adding a license to the allowlist needs a reason in the pull request.
- Do not copy code or data into the repository unless its license allows it and you say where it came from in the pull request. Name lists and patterns should be written for this project or come from public-domain sources.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request to one change, with tests.
3. Run `npm run check`.
4. Add a line to the `Unreleased` section of `CHANGELOG.md` for anything users will notice.
5. Write commit messages in the imperative ("Add Dutch month names"), with the reason in the body when it is not obvious.
6. Fill in the pull request template.

CI runs the same checks on Node.js 20, 22 and 24. A maintainer reviews when CI is green; expect questions about false positives and worst-case inputs for detector changes.

## Releases

Maintainers release. `@skybearlabs/redacto` and `@skybearlabs/redacto-ner` share one version number:

1. Update the version in `package.json` and `packages/ner/package.json`, and move the `Unreleased` entries in `CHANGELOG.md` under the new version.
2. Publish a GitHub release tagged `v<version>`. The release workflow checks the versions and publishes both packages to npm.

The project follows semantic versioning. Changes to what the default detectors match count as user-visible: note them in the changelog.

## Licensing of contributions

redacto is released under the [MIT License](./LICENSE). By submitting a contribution you agree that it is licensed under the same terms, and you confirm that you wrote it or otherwise have the right to submit it. There is no separate contributor agreement to sign.

Participation is covered by the [Code of Conduct](./CODE_OF_CONDUCT.md).
