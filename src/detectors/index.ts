import type { BuiltinDetectorName, Detector } from '../types.js';
import { creditCard } from './credit-card.js';
import { dateDetector } from './date.js';
import { email } from './email.js';
import { iban } from './iban.js';
import { ip } from './ip.js';
import { mac } from './mac.js';
import { name } from './name.js';
import { phone } from './phone.js';
import { secret } from './secret.js';
import { ssn } from './ssn.js';
import { url } from './url.js';
import { uuid } from './uuid.js';

/** Every built-in detector, by name. */
export const builtinDetectors: Readonly<Record<BuiltinDetectorName, Detector>> = Object.freeze({
  email,
  phone,
  creditCard,
  iban,
  ssn,
  ip,
  mac,
  url,
  secret,
  name,
  uuid,
  date: dateDetector(),
});

/** The detectors that run when `detectors` is not set: everything except `uuid` and `date`. */
export const defaultDetectors: readonly BuiltinDetectorName[] = Object.freeze([
  'email',
  'phone',
  'creditCard',
  'iban',
  'ssn',
  'ip',
  'mac',
  'url',
  'secret',
  'name',
] as const);

export { regexDetector, type RegexDetectorSpec } from './regex.js';
export { dateDetector, type DateDetectorOptions, type DateFormat } from './date.js';
