import { regexDetector } from './regex.js';

export const mac = regexDetector({
  name: 'mac',
  type: 'MAC_ADDRESS',
  score: 0.9,
  pattern: /(?<![\w:-])[0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\1){4}[0-9A-Fa-f]{2}(?![\w:-])/,
});
