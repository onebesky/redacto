import { describe, expect, it } from 'vitest';
import { detect, type BuiltinDetectorName } from '../src/index.js';

/** The values a single detector finds in `text`. */
function find(detector: BuiltinDetectorName, text: string): string[] {
  return detect(text, { detectors: [detector] }).map((entity) => entity.value);
}

/** Asserts positives are found exactly and negatives produce nothing. */
function cases(detector: BuiltinDetectorName, positive: string[], negative: string[]): void {
  it.each(positive)('finds %s', (value) => {
    expect(find(detector, `before ${value} after`)).toEqual([value]);
    expect(find(detector, value)).toEqual([value]);
    expect(find(detector, `(${value}).`)).toEqual([value]);
  });
  it.each(negative)('ignores %s', (value) => {
    expect(find(detector, `before ${value} after`)).toEqual([]);
  });
}

// Assembled at runtime so secret scanners do not flag this file.
const join = (...parts: string[]): string => parts.join('');

describe('email', () => {
  cases(
    'email',
    ['jane@acme.io', 'first.last+tag@sub.example.co.uk', 'a_b-c%d@x-y.org', 'J.DOE@EXAMPLE.COM'],
    ['jane@localhost', '@handle', 'user@', 'a@b.c', 'not an email'],
  );

  it('stops before sentence punctuation', () => {
    expect(find('email', 'Write to jane@acme.io.')).toEqual(['jane@acme.io']);
    expect(find('email', '<jane@acme.io>, <joe@acme.io>')).toEqual(['jane@acme.io', 'joe@acme.io']);
  });
});

describe('phone', () => {
  cases(
    'phone',
    [
      '+1 415 555 2671',
      '+1 (415) 555-2671',
      '+14155552671',
      '+44 20 7946 0958',
      '+49 171 1234567',
      '(415) 555-2671',
      '415-555-2671',
      '415.555.2671',
      '1-415-555-2671',
      '020 7946 0958',
      '06 12 34 56 78',
    ],
    [
      '2024-01-15',
      '15.01.2024',
      '192.168.1.1',
      '1234567890',
      '12345',
      '1.234.567',
      '3.14159265',
      '123-45-6789',
      '2023 2024 2025',
    ],
  );

  it('needs context for bare digit runs', () => {
    expect(find('phone', 'order 4155552671')).toEqual([]);
    expect(find('phone', 'phone: 4155552671')).toEqual(['4155552671']);
    expect(find('phone', 'Call me on 555 2671')).toEqual(['555 2671']);
  });

  it('separates a number from unrelated neighbouring digits', () => {
    expect(find('phone', 'order 12 415-555-2671 2024')).toEqual(['415-555-2671']);
    expect(find('phone', '415-555-2671 / 415-555-2672')).toEqual(['415-555-2671', '415-555-2672']);
  });

  it('scores international numbers highest', () => {
    const [intl] = detect('+44 20 7946 0958', { detectors: ['phone'] });
    const [national] = detect('020 7946 0958', { detectors: ['phone'] });
    expect(intl!.score).toBeGreaterThan(national!.score);
  });
});

describe('creditCard', () => {
  cases(
    'creditCard',
    [
      '4111111111111111',
      '4111 1111 1111 1111',
      '4111-1111-1111-1111',
      '5500 0000 0000 0004',
      '378282246310005',
      '6011111111111117',
    ],
    ['4111 1111 1111 1112', '1234567890123456', '4444444444444444', '411111111111'],
  );
});

describe('iban', () => {
  cases(
    'iban',
    [
      'GB82 WEST 1234 5698 7654 32',
      'GB82WEST12345698765432',
      'DE89 3704 0044 0532 0130 00',
      'FR14 2004 1010 0505 0001 3M02 606',
      'NL91ABNA0417164300',
    ],
    ['GB82 WEST 1234 5698 7654 33', 'DE89 3704 0044 0532', 'XX00 1234 5678 9012', 'AB12CD34'],
  );

  it('does not swallow a following uppercase word', () => {
    expect(find('iban', 'IBAN DE89 3704 0044 0532 0130 00 OK THEN')).toEqual([
      'DE89 3704 0044 0532 0130 00',
    ]);
  });
});

describe('ssn', () => {
  cases(
    'ssn',
    ['123-45-6789', '078-05-1120'],
    ['000-12-3456', '666-12-3456', '912-34-5678', '123-00-4567', '123-45-0000', '123456789'],
  );
});

describe('ip', () => {
  cases(
    'ip',
    [
      '10.0.0.1',
      '192.168.100.255',
      '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
      '2001:db8::8a2e:370:7334',
      'fe80::1',
      '::1',
    ],
    ['256.1.1.1', '1.2.3', 'v1.2.3.4', '1.2.3.4.5', '12:30:45', '00:1A:2B:3C:4D:5E', 'std::string'],
  );

  it('finds an address at the end of a sentence', () => {
    expect(find('ip', 'The host is 10.0.0.1.')).toEqual(['10.0.0.1']);
  });
});

describe('mac', () => {
  cases(
    'mac',
    ['00:1A:2B:3C:4D:5E', '00-1a-2b-3c-4d-5e'],
    ['00:1A:2B:3C:4D', '00:1A-2B:3C-4D:5E', '00:1A:2B:3C:4D:5E:6F', 'GG:1A:2B:3C:4D:5E'],
  );
});

describe('url', () => {
  cases(
    'url',
    [
      'https://example.com',
      'http://sub.example.com:8080/path?q=1&r=two#frag',
      'www.example.com/page',
      'https://en.wikipedia.org/wiki/Rust_(programming_language)',
    ],
    ['example.com', 'http://', 'ftp://example.com', 'jane@www.example.com'],
  );

  it('drops trailing punctuation', () => {
    expect(find('url', 'See https://example.com/a, or (https://example.com/b).')).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });
});

describe('uuid', () => {
  cases(
    'uuid',
    ['123e4567-e89b-12d3-a456-426614174000', '123E4567-E89B-12D3-A456-426614174000'],
    ['123e4567-e89b-12d3-a456-42661417400', '123e4567e89b12d3a456426614174000'],
  );

  it('is not part of the default detectors', () => {
    expect(detect('id 123e4567-e89b-12d3-a456-426614174000')).toEqual([]);
  });
});

describe('secret', () => {
  const body = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
  const pem = [
    join('-----BEGIN RSA ', 'PRIVATE KEY-----'),
    'MIIEowIBAAKCAQEAx',
    join('-----END RSA ', 'PRIVATE KEY-----'),
  ].join('\n');

  cases(
    'secret',
    [
      'AKIAIOSFODNN7EXAMPLE',
      join('ghp', '_', body),
      join('github', '_pat_', body),
      join('xox', 'b-', '123456789012-abcdefABCDEF'),
      join('sk', '_live_', body.slice(0, 24)),
      join('sk', '-proj-', body),
      join('sk', '-ant-api03-', body),
      join('AI', 'za', body.slice(0, 35)),
      join('npm', '_', body),
      join('eyJhbGciOiJIUzI1NiJ9', '.eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.dozjgNryP4J3jVmNHl0w5N'),
      pem,
    ],
    ['AKIA1234', 'sk-short', 'ghp_tooshort', 'eyJhbGciOi', 'skeleton-key-of-the-castle'],
  );

  it('reports the rule that matched', () => {
    const [entity] = detect('key AKIAIOSFODNN7EXAMPLE', { detectors: ['secret'] });
    expect(entity).toMatchObject({ type: 'SECRET', detector: 'secret/aws-access-key' });
  });

  it('finds only the token after "Bearer"', () => {
    expect(find('secret', `Authorization: Bearer ${body}`)).toEqual([body]);
  });

  it('finds only the password in a connection string', () => {
    expect(find('secret', 'postgres://admin:s3cr3t-pw@db.internal:5432/app')).toEqual([
      's3cr3t-pw',
    ]);
  });

  it.each([
    ['password = "hunter2hunter"', 'hunter2hunter'],
    ["API_KEY: 'abc123def456'", 'abc123def456'],
    ['"client_secret": "s3cr3t-value"', 's3cr3t-value'],
    ['DB_PASSWORD=correct-horse-battery', 'correct-horse-battery'],
    ['token=abcd1234', 'abcd1234'],
  ])('finds the value in %s', (text, value) => {
    expect(find('secret', text)).toEqual([value]);
  });

  it.each([
    'password: required',
    'password = null',
    'token = ${TOKEN}',
    'api_key = process.env.API_KEY',
    'secret: <your-secret>',
    'password_hash = abcdef123456',
    'The password is long',
  ])('ignores %s', (text) => {
    expect(find('secret', text)).toEqual([]);
  });
});

describe('name', () => {
  it.each([
    ['I spoke with Sarah Connor yesterday.', ['Sarah Connor']],
    ['Yesterday John Smith called.', ['John Smith']],
    ['Signed, Maria Garcia Lopez', ['Maria Garcia Lopez']],
    ['John F. Kennedy and Robert McNamara met.', ['John F. Kennedy', 'Robert McNamara']],
    ["Patrick O'Brien and Anne Smith-Jones", ["Patrick O'Brien", 'Anne Smith-Jones']],
    ['Ask Dr. Chen or Mrs Okonkwo.', ['Chen', 'Okonkwo']],
    ['Prof. Ada Lovelace wrote it.', ['Ada Lovelace']],
    ['José met Sofia Hernández in Köln.', ['Sofia Hernández']],
  ])('%s', (text, expected) => {
    expect(find('name', text)).toEqual(expected);
  });

  it.each([
    'The Quick Brown Fox jumps.',
    'We use Amazon Web Services and Google Cloud.',
    'John went home.',
    'Meet me on Monday Morning.',
    'Peter The Great',
  ])('ignores %s', (text) => {
    expect(find('name', text)).toEqual([]);
  });

  it('stops at words that cannot be part of a name', () => {
    expect(find('name', 'Sarah Connor Said hello')).toEqual(['Sarah Connor']);
    expect(find('name', 'Dr. Chen Said hello')).toEqual(['Chen']);
  });
});
