import type { Rng } from './types.js';

/** xmur3 string hash, used to turn an arbitrary seed into 32 bits of state. */
function hash(input: string): number {
  let h = 1779033703 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    h = Math.imul(h ^ input.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Creates a small, fast, seeded generator (mulberry32). Not for cryptography. */
export function createRng(seed: string): Rng {
  let state = hash(seed);
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new RangeError('Cannot pick from an empty list');
      return items[int(0, items.length - 1)]!;
    },
    string: (length, alphabet) => {
      let out = '';
      for (let i = 0; i < length; i++) out += alphabet[int(0, alphabet.length - 1)];
      return out;
    },
  };
}

/** An unpredictable seed, so fakes differ between runs unless a seed is given. */
export function randomSeed(): string {
  const webCrypto = globalThis.crypto as Crypto | undefined;
  if (webCrypto?.getRandomValues) {
    const bytes = webCrypto.getRandomValues(new Uint32Array(4));
    return Array.from(bytes, (n) => n.toString(36)).join('');
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}
