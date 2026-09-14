/**
 * Shared HTTP helper with timeout and retry support.
 */

import { sleep } from './retry';

export interface FSHttpRequestOptions {
  /**
   * Timeout in milliseconds per attempt.
   * @default 30000
   */
  timeout?: number;

  /**
   * Number of retry attempts on failure.
   * @default 0
   */
  retries?: number;

  /**
   * Initial delay between retries in milliseconds.
   * @default 1000
   */
  retryDelay?: number;

  /**
   * Backoff multiplier for exponential retry delay.
   * @default 2
   */
  backoffMultiplier?: number;

  /**
   * Maximum delay between retries in milliseconds.
   * @default 30000
   */
  maxRetryDelay?: number;

  /**
   * HTTP status codes that should trigger a retry.
   * @default [429, 500, 502, 503, 504]
   */
  retryableStatuses?: number[];
}

export interface FSHttpResult {
  /** The final HTTP response. */
  response: Response;
  /** Number of attempts made (1 = no retries). */
  attempts: number;
}

const DEFAULT_OPTIONS: Required<FSHttpRequestOptions> = {
  timeout: 30000,
  retries: 0,
  retryDelay: 1000,
  backoffMultiplier: 2,
  maxRetryDelay: 30000,
  retryableStatuses: [429, 500, 502, 503, 504],
};

/**
 * Executes an HTTP request with per-attempt timeout and retry logic.
 *
 * Retries happen on:
 * - Network errors (fetch throws)
 * - Timeouts (AbortError)
 * - HTTP status codes listed in `retryableStatuses`
 *
 * On 429 responses, the `Retry-After` header is honored when present.
 * Non-retryable responses are returned as-is (caller decides how to fail).
 * Retryable responses return the last response after attempts are exhausted.
 *
 * @param url - Request URL
 * @param init - Standard fetch RequestInit (signal is combined with the internal timeout)
 * @param options - Timeout/retry configuration
 */
export async function httpRequest(
  url: string,
  init: RequestInit = {},
  options: FSHttpRequestOptions = {}
): Promise<FSHttpResult> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const maxAttempts = opts.retries + 1;
  let delay = opts.retryDelay;
  let lastError: Error | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeout);
    const signal =
      init.signal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([init.signal, controller.signal])
        : controller.signal;

    try {
      let response: Response;

      try {
        response = await fetch(url, { ...init, signal });
      } catch (error) {
        if (controller.signal.aborted) {
          const err = new Error(`Request timed out after ${opts.timeout}ms`);
          err.name = 'TimeoutError';
          lastError = err;
        } else {
          lastError = error instanceof Error ? error : new Error(String(error));
        }

        if (attempt < maxAttempts) {
          await sleep(delay);
          delay = Math.min(delay * opts.backoffMultiplier, opts.maxRetryDelay);
          continue;
        }
        throw lastError;
      }

      if (response.ok || !opts.retryableStatuses.includes(response.status)) {
        return { response, attempts: attempt };
      }

      if (attempt >= maxAttempts) {
        return { response, attempts: attempt };
      }

      const retryAfterMs = getRetryAfterMs(response);
      const wait = retryAfterMs ?? delay;
      await sleep(Math.min(wait, opts.maxRetryDelay));
      delay = Math.min(delay * opts.backoffMultiplier, opts.maxRetryDelay);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('Request failed');
}

function getRetryAfterMs(response: Response): number | undefined {
  let header: string | null = null;
  try {
    header = response.headers?.get('retry-after') ?? null;
  } catch {
    return undefined;
  }
  if (!header) return undefined;

  const seconds = Number(header);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const date = Date.parse(header);
  if (Number.isFinite(date)) {
    return Math.max(0, date - Date.now());
  }

  return undefined;
}
