export const DEFAULT_JITTER_MIN_MS = 1_200;
export const DEFAULT_JITTER_MAX_MS = 3_800;
export const WARMUP_JITTER_MIN_MS = 4_000;
export const WARMUP_JITTER_MAX_MS = 12_000;

export function randomJitterMs(
  minMs: number = DEFAULT_JITTER_MIN_MS,
  maxMs: number = DEFAULT_JITTER_MAX_MS,
  rand: () => number = Math.random
): number {
  const low = Math.max(0, Math.min(minMs, maxMs));
  const high = Math.max(low, Math.max(minMs, maxMs));
  const factor = Math.max(0, Math.min(1, rand()));
  return Math.round(low + factor * (high - low));
}

/**
 * Keeps priority items (such as the active account) first and shuffles the rest
 * so multi-account refreshes avoid repeating an identical static request sequence.
 */
export function orderWithJitterShuffle<T>(
  items: T[],
  priorityPredicate?: (item: T) => boolean,
  rand: () => number = Math.random
): T[] {
  const priority: T[] = [];
  const rest: T[] = [];

  for (const item of items) {
    if (priorityPredicate?.(item)) priority.push(item);
    else rest.push(item);
  }

  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.max(0, Math.min(0.999999, rand())) * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }

  return [...priority, ...rest];
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs tasks strictly one by one with a randomized pause between consecutive items.
 * Single-item runs execute immediately with zero added latency.
 */
export async function runSequentiallyWithJitter<T>(
  items: T[],
  task: (item: T) => Promise<void>,
  options: {
    minMs?: number;
    maxMs?: number;
    sleep?: (ms: number) => Promise<void>;
    rand?: () => number;
    shouldStop?: () => boolean;
  } = {}
): Promise<void> {
  const {
    minMs = DEFAULT_JITTER_MIN_MS,
    maxMs = DEFAULT_JITTER_MAX_MS,
    sleep = defaultSleep,
    rand = Math.random,
    shouldStop
  } = options;

  for (let i = 0; i < items.length; i += 1) {
    if (shouldStop?.()) break;
    await task(items[i]);
    if (i < items.length - 1 && !shouldStop?.()) {
      const delay = randomJitterMs(minMs, maxMs, rand);
      if (delay > 0) await sleep(delay);
    }
  }
}
