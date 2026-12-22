import { describe, expect, it } from 'vitest';
import { redactObject, restoreObject } from '../src/index.js';

describe('redactObject', () => {
  const messages = [
    { role: 'system', content: 'You are helpful.' },
    {
      role: 'user',
      content: 'I am jane@acme.io',
      meta: { ip: '10.0.0.1', n: 1, ok: true, x: null },
    },
    { role: 'user', content: ['Again: jane@acme.io', 42] },
  ];

  it('redacts every string with one shared map', () => {
    const { value, map } = redactObject(messages);
    expect(value).toEqual([
      { role: 'system', content: 'You are helpful.' },
      {
        role: 'user',
        content: 'I am [EMAIL_1]',
        meta: { ip: '[IP_ADDRESS_1]', n: 1, ok: true, x: null },
      },
      { role: 'user', content: ['Again: [EMAIL_1]', 42] },
    ]);
    expect(map.entries).toHaveLength(2);
  });

  it('reports where each entity was found', () => {
    const { entities } = redactObject(messages);
    expect(entities.map((entity) => entity.path)).toEqual([
      [1, 'content'],
      [1, 'meta', 'ip'],
      [2, 'content', 0],
    ]);
  });

  it('returns a deep copy and leaves the input untouched', () => {
    const input = { a: { b: 'jane@acme.io' } };
    const { value } = redactObject(input);
    expect(input.a.b).toBe('jane@acme.io');
    expect(value.a).not.toBe(input.a);
  });

  it('round-trips with restoreObject', () => {
    const { value, map } = redactObject(messages, { strategy: 'fake', seed: 1 });
    expect(restoreObject(value, map)).toEqual(messages);
  });

  it('extends an existing map', () => {
    const first = redactObject({ a: 'jane@acme.io' });
    const second = redactObject({ b: 'joe@acme.io' }, { map: first.map });
    expect(second.value).toEqual({ b: '[EMAIL_2]' });
  });

  it('accepts a bare string and non-container values', () => {
    expect(redactObject('jane@acme.io').value).toBe('[EMAIL_1]');
    expect(redactObject(7).value).toBe(7);
    expect(redactObject(undefined).value).toBeUndefined();
  });

  it('does not redact keys', () => {
    expect(redactObject({ 'jane@acme.io': 'x' }).value).toEqual({ 'jane@acme.io': 'x' });
  });

  it('keeps class instances and dates as they are', () => {
    const date = new Date(0);
    const instance = new (class Box {
      mail = 'jane@acme.io';
    })();
    const { value } = redactObject({ date, instance });
    expect(value.date).toBe(date);
    expect(value.instance).toBe(instance);
  });

  it('walks objects without a prototype', () => {
    const bare = Object.assign(Object.create(null) as Record<string, string>, { a: 'a@b.io' });
    expect(redactObject(bare).value).toEqual({ a: '[EMAIL_1]' });
  });

  it('keeps a "__proto__" key as plain data', () => {
    const parsed = JSON.parse('{"__proto__": {"mail": "jane@acme.io"}}') as object;
    const { value } = redactObject(parsed);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(JSON.stringify(value)).toBe('{"__proto__":{"mail":"[EMAIL_1]"}}');
  });

  it('rejects circular structures but allows shared references', () => {
    const shared = { mail: 'jane@acme.io' };
    expect(redactObject({ a: shared, b: shared }).value).toEqual({
      a: { mail: '[EMAIL_1]' },
      b: { mail: '[EMAIL_1]' },
    });
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(() => redactObject(loop)).toThrow(/Circular reference at self/);
  });
});
