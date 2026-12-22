import { RedactoError } from './errors.js';
import { createRedactor } from './redact.js';
import type { RedactOptions } from './types.js';

/**
 * Property names that hold secrets in most applications. Names match without
 * regard to case, `-` and `_`.
 */
export const defaultLogKeys: readonly string[] = Object.freeze([
  'password',
  'passwd',
  'pwd',
  'pass',
  'passphrase',
  'secret',
  'client_secret',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'auth_token',
  'session_token',
  'api_key',
  'apikey',
  'private_key',
  'authorization',
  'proxy_authorization',
  'cookie',
  'set_cookie',
  'x_api_key',
  'x_auth_token',
  'card_number',
  'cvv',
  'cvc',
  'ssn',
]);

export interface LogRedactorOptions extends RedactOptions {
  /**
   * Whether values under {@link defaultLogKeys} are redacted as `SECRET`, in
   * addition to your own `keys`. @default true
   */
  defaultKeys?: boolean;
  /** Called when redaction fails. The log entry is replaced by `failureText`. */
  onError?: (error: unknown) => void;
  /** What a log entry becomes when it cannot be redacted. @default '[REDACTION_FAILED]' */
  failureText?: string;
}

export interface LogRedactor {
  /**
   * Redacts a log message, or every string inside a structured log entry.
   * Returns a copy; the input is not changed. Never throws.
   */
  <T>(value: T): T;
  /**
   * Redacts one line of a log file. A line holding a JSON object or array is
   * redacted as structured data and written back as JSON; any other line is
   * redacted as text.
   */
  line(line: string): string;
}

/** Errors are class instances, which the object walker leaves alone: make them plain. */
function plain(value: unknown, ancestors: Set<object>): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (ancestors.has(value)) return '[Circular]';
  const proto = Object.getPrototypeOf(value) as unknown;
  const isError = value instanceof Error;
  if (!isError && !Array.isArray(value) && proto !== Object.prototype && proto !== null) {
    return value;
  }
  ancestors.add(value);
  let copy: unknown;
  if (Array.isArray(value)) {
    copy = value.map((item) => plain(item, ancestors));
  } else {
    const out: Record<string, unknown> = {};
    const set = (key: string, item: unknown): void => {
      Object.defineProperty(out, key, {
        value: plain(item, ancestors),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    };
    if (isError) {
      set('name', value.name);
      set('message', value.message);
      if (value.stack !== undefined) set('stack', value.stack);
      if (value.cause !== undefined) set('cause', value.cause);
    }
    for (const [key, item] of Object.entries(value)) set(key, item);
    copy = out;
  }
  ancestors.delete(value);
  return copy;
}

/**
 * Creates a function that redacts log entries before they are written.
 *
 * It is built for logging: one-way by default (the `hash` strategy, so the
 * same value gets the same fingerprint on every line and nothing has to be
 * stored), aware of property names such as `password`, tolerant of errors
 * and circular references, and it never throws. If redaction fails, the
 * entry is replaced by a fixed text and never written as it was.
 *
 * @example
 * const redactLog = createLogRedactor({ hash: { key: process.env.LOG_HASH_KEY } });
 * console.log(redactLog('login failed for jane@acme.io'));
 * // 'login failed for [EMAIL:3f9a2c1b]'
 */
export function createLogRedactor(options: LogRedactorOptions = {}): LogRedactor {
  if (typeof options !== 'object' || options === null) {
    throw new RedactoError('INVALID_OPTIONS', 'options must be an object');
  }
  const { defaultKeys = true, onError, failureText = '[REDACTION_FAILED]', ...rest } = options;
  const keys: Record<string, readonly (string | RegExp)[]> = { ...rest.keys };
  if (defaultKeys) keys.SECRET = [...defaultLogKeys, ...(keys.SECRET ?? [])];
  const redactor = createRedactor({
    strategy: 'hash',
    ...rest,
    keys,
    circular: '[Circular]',
  } as RedactOptions);

  const guarded = <T>(run: () => T): T => {
    try {
      return run();
    } catch (error) {
      try {
        onError?.(error);
      } catch {
        // A failing error handler must not take the logger down either.
      }
      return failureText as T;
    }
  };
  const redactValue = <T>(value: T): T => {
    if (typeof value === 'string') return redactor.redact(value).text as T;
    return redactor.redactObject(plain(value, new Set())).value as T;
  };

  const redactLog = (<T>(value: T): T => guarded(() => redactValue(value))) as LogRedactor;
  redactLog.line = (line) =>
    guarded(() => {
      if (typeof line !== 'string') throw new RedactoError('INVALID_INPUT', 'Expected a string');
      if (/^\s*[{[]/.test(line)) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          return redactValue(line);
        }
        return JSON.stringify(redactValue(parsed));
      }
      return redactValue(line);
    });
  return redactLog;
}
