interface Span {
  start: number;
  end: number;
  score: number;
}

/**
 * Reduces overlapping spans to a non-overlapping set, sorted by position.
 *
 * The longest span wins, then the most confident one. Preferring length means
 * a value is never left half-redacted: a URL that contains an email address
 * is replaced as a whole.
 */
export function resolveOverlaps<T extends Span>(spans: readonly T[]): T[] {
  const ranked = [...spans].sort(
    (a, b) => b.end - b.start - (a.end - a.start) || b.score - a.score || a.start - b.start,
  );
  const accepted: T[] = [];
  for (const span of ranked) {
    // Binary search for the insertion point that keeps `accepted` sorted by start.
    let lo = 0;
    let hi = accepted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (accepted[mid]!.start < span.start) lo = mid + 1;
      else hi = mid;
    }
    const before = accepted[lo - 1];
    const after = accepted[lo];
    if (before && before.end > span.start) continue;
    if (after && after.start < span.end) continue;
    accepted.splice(lo, 0, span);
  }
  return accepted;
}
