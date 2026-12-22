import { FAKE_FAMILY_NAMES, FAKE_GIVEN_NAMES, GIVEN_NAMES } from '../data/names.js';
import type { ReplaceContext, Rng } from '../types.js';
import { ibanCheckDigits, luhnCheckDigit } from '../utils/checksum.js';

const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const DIGITS = '0123456789';
const HEX = '0123456789abcdef';
// Reserved for documentation and examples, so fakes never reach a real host.
const DOMAINS = ['example.com', 'example.org', 'example.net'] as const;
const DOC_NETWORKS = ['192.0.2', '198.51.100', '203.0.113'] as const;

/**
 * A built-in fake generator. Returning `undefined` means "no sensible fake
 * for this value"; redacto then falls back to a token.
 */
export type BuiltinFaker = (context: ReplaceContext) => string | undefined;

/** Replaces letters and digits with random ones of the same class. */
function scramble(value: string, rng: Rng): string {
  let out = '';
  for (const char of value) {
    if (char >= '0' && char <= '9') out += rng.pick(Array.from(DIGITS));
    else if (char >= 'a' && char <= 'z') out += rng.pick(Array.from(LOWER));
    else if (char >= 'A' && char <= 'Z') out += rng.pick(Array.from(UPPER));
    else out += char;
  }
  return out;
}

/** Substitutes the digits of `value`, in order, keeping all other characters. */
function replaceDigits(value: string, digits: string): string {
  let i = 0;
  return value.replace(/\d/g, () => digits[i++]!);
}

const email: BuiltinFaker = ({ rng, attempt }) => {
  const local = `${rng.pick(FAKE_GIVEN_NAMES)}.${rng.pick(FAKE_FAMILY_NAMES)}`.toLowerCase();
  const suffix = attempt > 2 ? String(rng.int(1, 9999)) : '';
  return `${local}${suffix}@${rng.pick(DOMAINS)}`;
};

const phone: BuiltinFaker = ({ value, rng }) => {
  const digits = value.replace(/\D/g, '');
  // Keep what carries format rather than identity: country code or trunk prefix.
  let keep = 0;
  if (value.startsWith('+'))
    keep = Math.min(/^\+\d+/.exec(value)![0].length - 1, 3, digits.length - 4);
  else if (digits.startsWith('0')) keep = 1;
  let fake = digits.slice(0, Math.max(keep, 0));
  if (fake.length < digits.length) fake += String(rng.int(2, 9));
  fake += rng.string(digits.length - fake.length, DIGITS);
  return replaceDigits(value, fake);
};

const creditCard: BuiltinFaker = ({ value, rng }) => {
  const digits = value.replace(/\D/g, '');
  const body = digits[0]! + rng.string(digits.length - 2, DIGITS);
  return replaceDigits(value, body + luhnCheckDigit(body));
};

const iban: BuiltinFaker = ({ value, rng }) => {
  const compact = value.replace(/ /g, '');
  const country = compact.slice(0, 2);
  const bban = scramble(compact.slice(4), rng);
  const fake = `${country}${ibanCheckDigits(country, bban)}${bban}`;
  let i = 0;
  return value.replace(/[^ ]/g, () => fake[i++]!);
};

// Area numbers 900–999 are never issued as SSNs.
const ssn: BuiltinFaker = ({ rng }) =>
  `9${rng.string(2, DIGITS)}-${String(rng.int(1, 99)).padStart(2, '0')}-${String(rng.int(1, 9999)).padStart(4, '0')}`;

const ipAddress: BuiltinFaker = ({ value, rng, attempt }) => {
  if (value.includes(':')) {
    const hextet = (): string => rng.string(4, HEX).replace(/^0+(?=.)/, '');
    return `2001:db8:${hextet()}:${hextet()}::${hextet()}`;
  }
  // The documentation ranges only hold ~760 addresses; widen when they run out.
  if (attempt > 8) return `10.${rng.int(0, 255)}.${rng.int(0, 255)}.${rng.int(1, 254)}`;
  return `${rng.pick(DOC_NETWORKS)}.${rng.int(1, 254)}`;
};

const macAddress: BuiltinFaker = ({ value, rng }) => {
  const separator = value[2]!;
  // 02 marks a locally administered address, which no vendor owns.
  const bytes = ['02', ...Array.from({ length: 5 }, () => rng.string(2, HEX))];
  const fake = bytes.join(separator);
  return /[A-F]/.test(value) ? fake.toUpperCase() : fake;
};

const url: BuiltinFaker = ({ value, rng }) => {
  const prefix = /^(?:https?:\/\/)?(?:www\.)?/i.exec(value)![0];
  return `${prefix}${rng.pick(DOMAINS)}/${rng.string(8, LOWER + DIGITS)}`;
};

const secret: BuiltinFaker = ({ value, rng }) => {
  // Multi-line secrets such as PEM blocks have no useful fake.
  if (/\s/.test(value)) return undefined;
  // Keep the vendor prefix ("sk-", "ghp_", "AKIA") so the kind of key stays visible.
  const prefix =
    /^(?:(?:[A-Za-z]{2,10}[_-]){1,3}|A[A-Z]{3}(?=[A-Z0-9]{16}$))/.exec(value)?.[0] ?? '';
  return prefix + scramble(value.slice(prefix.length), rng);
};

const uuid: BuiltinFaker = ({ value, rng }) => {
  const hex = (n: number): string => rng.string(n, HEX);
  const fake = `${hex(8)}-${hex(4)}-4${hex(3)}-${rng.pick(Array.from('89ab'))}${hex(3)}-${hex(12)}`;
  return /[A-F]/.test(value) ? fake.toUpperCase() : fake;
};

const person: BuiltinFaker = ({ value, rng }) => {
  const parts = value.trim().split(/\s+/);
  // Same number of parts as the original, so partial mentions can be restored.
  return parts
    .map((part, i) => {
      if (/^\p{Lu}\.$/u.test(part)) return `${rng.pick(Array.from(UPPER))}.`;
      const isFamilyName = parts.length === 1 ? !GIVEN_NAMES.has(part) : i === parts.length - 1;
      return rng.pick(isFamilyName ? FAKE_FAMILY_NAMES : FAKE_GIVEN_NAMES);
    })
    .join(' ');
};

export const builtinFakers: Readonly<Record<string, BuiltinFaker>> = Object.freeze({
  EMAIL: email,
  PHONE: phone,
  CREDIT_CARD: creditCard,
  IBAN: iban,
  US_SSN: ssn,
  IP_ADDRESS: ipAddress,
  MAC_ADDRESS: macAddress,
  URL: url,
  SECRET: secret,
  UUID: uuid,
  PERSON: person,
});
