import { regexDetector } from './regex.js';

/** Opt-in: UUIDs are identifiers, and usually only sensitive in context. */
export const uuid = regexDetector({
  name: 'uuid',
  type: 'UUID',
  score: 0.9,
  pattern:
    /(?<![\w-])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![\w-])/,
});
