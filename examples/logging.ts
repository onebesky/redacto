/**
 * Redact logs before they are written.
 *
 *   npx tsx examples/logging.ts
 */
import { createLogRedactor } from '@skybearlabs/redacto';

// In production, read the key from a secret store so fingerprints stay the
// same across restarts and machines. Without a key they change per process.
const redactLog = createLogRedactor({ hash: { key: 'example-key' } });

// A minimal logger; with pino, winston or console the idea is the same.
const log = (message: string, fields: Record<string, unknown> = {}): void => {
  console.log(JSON.stringify(redactLog({ time: '2026-03-02T10:14:07Z', message, ...fields })));
};

log('login failed for maria@corp.example', { ip: '203.0.113.42', attempt: 3 });
log('login ok for maria@corp.example', { ip: '203.0.113.42' });
log('profile updated', {
  user: { email: 'maria@corp.example', password: 'hunter2', card: '4111 1111 1111 1111' },
  headers: { authorization: 'Bearer abc.def.ghi' },
});
log('payment failed', { err: new Error('card 4111 1111 1111 1111 was declined') });

// The same person has the same fingerprint on every line, so you can still
// search and count by user without the logs holding the address.
