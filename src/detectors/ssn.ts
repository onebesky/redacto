import { regexDetector } from './regex.js';

/** US Social Security numbers in the dashed form, excluding never-issued ranges. */
export const ssn = regexDetector({
  name: 'ssn',
  type: 'US_SSN',
  score: 0.85,
  pattern: /(?<![\w-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/,
});
