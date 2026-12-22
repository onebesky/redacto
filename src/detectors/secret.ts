import type { Detector, DetectorMatch } from '../types.js';
import { regexDetector, type RegexDetectorSpec } from './regex.js';

/** Values that follow "password:" in prose or code without being a secret. */
const PLACEHOLDER =
  /^(?:true|false|null|none|nil|undefined|required|optional|string|changeme|redacted|hidden|\*+|x+|\.+)$/i;

const RULES: Omit<RegexDetectorSpec, 'type'>[] = [
  {
    name: 'aws-access-key',
    score: 0.95,
    pattern: /(?<![A-Z0-9])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}(?![A-Z0-9])/,
  },
  {
    name: 'github-token',
    score: 0.95,
    pattern:
      /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})(?![A-Za-z0-9_])/,
  },
  {
    name: 'slack-token',
    score: 0.95,
    pattern: /(?<![A-Za-z0-9])xox[abeprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9-])/,
  },
  {
    name: 'stripe-key',
    score: 0.95,
    pattern: /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}(?![A-Za-z0-9])/,
  },
  {
    // OpenAI, Anthropic and other providers using the "sk-" convention.
    name: 'sk-key',
    score: 0.9,
    pattern: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/,
  },
  {
    name: 'google-api-key',
    score: 0.95,
    pattern: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}(?![A-Za-z0-9_-])/,
  },
  {
    name: 'npm-token',
    score: 0.95,
    pattern: /(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{36}(?![A-Za-z0-9])/,
  },
  {
    name: 'jwt',
    score: 0.9,
    pattern:
      /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/,
  },
  {
    name: 'bearer-token',
    score: 0.85,
    pattern: /\b[Bb]earer[ \t]+([A-Za-z0-9._~+/-]{16,}=*)/,
    group: 1,
  },
  {
    // The password in "scheme://user:password@host".
    name: 'url-credentials',
    score: 0.9,
    pattern: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s:@/]{1,64}:([^\s@/]{1,128})@/i,
    group: 1,
  },
  {
    // key = value, key: "value", "key": "value" …
    name: 'assignment',
    score: 0.6,
    pattern:
      /(?<![A-Za-z0-9])(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|auth[_-]?token|client[_-]?secret|secret[_-]?key)["']?[ \t]*[:=][ \t]*(?:"([^"\n]{4,})"|'([^'\n]{4,})'|([^\s"',;]{4,}))/i,
    group: [1, 2, 3],
    validate: (value) => !PLACEHOLDER.test(value) && !/^(?:[$<{[(]|process\.env)/.test(value),
  },
];

const KEY_HEADER = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;
const KEY_FOOTER = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;

/**
 * PEM and PGP private key blocks. Written as a scan rather than one regex so
 * that text with many unterminated headers is still processed in linear time.
 */
function* privateKeys(text: string): Iterable<DetectorMatch> {
  let footer: RegExpExecArray | null = null;
  let resumeAt = 0;
  for (const header of text.matchAll(KEY_HEADER)) {
    if (header.index < resumeAt) continue;
    const bodyStart = header.index + header[0].length;
    if (!footer || footer.index < bodyStart) {
      KEY_FOOTER.lastIndex = bodyStart;
      footer = KEY_FOOTER.exec(text);
      if (!footer) return;
    }
    resumeAt = footer.index + footer[0].length;
    yield { start: header.index, end: resumeAt, score: 0.99, detector: 'secret/private-key' };
  }
}

const detectors = RULES.map((rule) =>
  regexDetector({ ...rule, type: 'SECRET', name: `secret/${rule.name}` }),
);

/**
 * API keys, tokens, private keys and password assignments. The entity's score
 * tells well-known key formats (≥ 0.85) from generic `password = …`
 * assignments (0.6).
 */
export const secret: Detector = {
  name: 'secret',
  type: 'SECRET',
  score: 0.9,
  *detect(text: string): Iterable<DetectorMatch> {
    yield* privateKeys(text);
    for (const detector of detectors) {
      for (const match of detector.detect(text)) {
        yield { ...match, score: match.score ?? detector.score, detector: detector.name };
      }
    }
  },
};
