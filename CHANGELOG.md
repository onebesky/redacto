# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Log redaction: `createLogRedactor` returns a fail-safe, one-way function for log messages and
  structured entries, and `createLogTransform` (in `redacto/node`) redacts log streams line by line.
- `hash` strategy: replaces a value by a keyed fingerprint such as `[EMAIL:824334b3]`, the same for
  every occurrence. Configure it with the `hash` option.
- `keys` option: property names whose values `redactObject` redacts whole.
- CLI: `--stream` for line-by-line redaction of logs, `-s hash`, and `REDACTO_HASH_KEY`.
- Async detectors: `redactAsync`, `detectAsync`, `redactObjectAsync` and the same methods on
  redactors and sessions accept detectors that return a promise or an async iterable. The
  synchronous functions reject them with an `ASYNC_REQUIRED` error.
- `redacto-ner`, a separate optional package (`packages/ner`) that finds names with a local
  named-entity model through Transformers.js.
- CLI: `--ner` and `--ner-model` use `redacto-ner` when it is installed.
- `date` detector (opt-in) and `dateDetector(options)` to configure notations, day and month order,
  year range, context words, month names and extra patterns. Fake dates keep the original notation.
- `builtinFakers`, so the built-in fake generators can be reused for custom entity types.
- A replacer may return `undefined` to fall back to a token.

### Changed

- README: worked input and output examples, a guide to extending redacto, and a section on
  licensing and dependencies. Expanded contributing guide. `npm run check:licenses` enforces a
  license allowlist for dependencies.
- The README states the limits of name detection up front and explains how to close the gap.

## [0.1.0]

Initial release.

### Added

- `redact`, `restore` and `detect` for strings, `redactObject` and `restoreObject` for JSON-like values.
- Replacement strategies: `token`, `fake`, `label`, `mask`, custom functions, and a strategy per entity type.
- Built-in detectors for email addresses, phone numbers, credit cards, IBANs, US SSNs, IP and MAC
  addresses, URLs, secrets, person names and UUIDs.
- Custom data through `terms`, `patterns`, `allow` and the `Detector` interface.
- Sessions that keep replacements consistent across a conversation, including parts of known names.
- Lenient restoring of reformatted tokens and partial fake names.
- Streaming restore: `createRestoreStream`, `restoreIterable` and `createRestoreTransform`.
- `redacto/node` with `redactFile` and `restoreFile`, and the `redacto` command-line tool.

[Unreleased]: https://github.com/onebesky/redacto/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/onebesky/redacto/releases/tag/v0.1.0
