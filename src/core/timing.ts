/** Collects how long things take, in development builds only. In a release `__DEV__` is false and all of it is left out. */
export const timings = new Map<string, number[]>();

export function note(name: string, ms: number): void {
  if (!__DEV__) return;
  const known = timings.get(name);
  if (known) known.push(ms);
  else timings.set(name, [ms]);
}

/** Do some work, and note how long it took. */
export function timed<T>(name: string, work: () => T): T {
  if (!__DEV__) return work();
  const start = performance.now();
  try {
    return work();
  } finally {
    note(name, performance.now() - start);
  }
}

export interface Summary {
  n: number;
  /** In milliseconds. Half of them were faster than `p50`, and 95% faster than `p95`. */
  p50: number;
  p95: number;
  max: number;
  sum: number;
}

export function summary(values: readonly number[]): Summary {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0) * 10) / 10;
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1), sum: Math.round(sorted.reduce((a, b) => a + b, 0)) };
}
