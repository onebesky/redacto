import { regexDetector } from './regex.js';

export const email = regexDetector({
  name: 'email',
  type: 'EMAIL',
  score: 0.95,
  pattern:
    /(?<![\w.+-])[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![\w-])/,
});
