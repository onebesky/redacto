import { luhnValid } from '../utils/checksum.js';
import { regexDetector } from './regex.js';

export const creditCard = regexDetector({
  name: 'creditCard',
  type: 'CREDIT_CARD',
  score: 0.95,
  // 13–19 digits, optionally grouped by single spaces or hyphens.
  pattern: /(?<!\w)[2-6](?:[ -]?\d){12,18}(?!\w)/,
  validate: (value) => {
    const digits = value.replace(/\D/g, '');
    return !/^(\d)\1+$/.test(digits) && luhnValid(digits);
  },
});
