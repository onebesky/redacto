import { RedactoError } from './errors.js';
import type { PathEntity, RedactedEntity } from './types.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Deep-copies a JSON-like value, passing every string through `transform`.
 * Arrays and plain objects are walked; keys and all other values (numbers,
 * dates, class instances …) are kept as they are.
 */
export function mapStrings<T>(
  value: T,
  transform: (text: string, path: (string | number)[]) => string,
): T {
  const ancestors = new Set<object>();

  const walk = (node: unknown, path: (string | number)[]): unknown => {
    if (typeof node === 'string') return transform(node, path);
    if (!Array.isArray(node) && !isPlainObject(node)) return node;
    if (ancestors.has(node)) {
      throw new RedactoError('INVALID_INPUT', `Circular reference at ${path.join('.') || 'root'}`);
    }
    ancestors.add(node);
    let copy: unknown;
    if (Array.isArray(node)) {
      copy = node.map((item, i) => walk(item, [...path, i]));
    } else {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(node)) {
        // defineProperty keeps a "__proto__" key from JSON.parse an ordinary property.
        Object.defineProperty(out, key, {
          value: walk(item, [...path, key]),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      copy = out;
    }
    ancestors.delete(node);
    return copy;
  };

  return walk(value, []) as T;
}

export function redactObjectWith<T>(
  value: T,
  redactText: (text: string) => { text: string; entities: RedactedEntity[] },
): { value: T; entities: PathEntity[] } {
  const entities: PathEntity[] = [];
  const result = mapStrings(value, (text, path) => {
    const redacted = redactText(text);
    for (const entity of redacted.entities) entities.push({ ...entity, path });
    return redacted.text;
  });
  return { value: result, entities };
}
