export interface RetryOptions {
  maxRetries?: number;
  baseMs?: number;
  maxMs?: number;
  shouldRetry: (err: unknown, attempt: number) => boolean;
  sleepFn?: (ms: number) => Promise<void>;
}

/**
 * Computes exponential backoff with +/-25% jitter centered on baseMs * 2^attempt.
 */
export function computeBackoffDelayMs(attempt: number, baseMs = 500, maxMs = 4000): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, attempt));
  const jitterFactor = 0.75 + Math.random() * 0.5;
  return Math.round(exp * jitterFactor);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/**
 * Retries an async operation up to maxRetries times using jittered exponential backoff.
 */
export async function withRetry<T>(fn: () => Promise<T>, options: RetryOptions): Promise<T> {
  const maxRetries = options.maxRetries ?? 1;
  const baseMs = options.baseMs ?? 500;
  const maxMs = options.maxMs ?? 4000;
  const sleepFn = options.sleepFn ?? sleep;

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxRetries || !options.shouldRetry(err, attempt)) {
        throw err;
      }
      const delayMs = computeBackoffDelayMs(attempt, baseMs, maxMs);
      attempt += 1;
      await sleepFn(delayMs);
    }
  }
}
