import { FSPlatformError } from '../errors';
import type { LoggerFn } from '../../utils/logger';
import type { PlatformCallOptions, PlatformTarget } from './types';

export interface PlatformClientOptions {
  logger: LoggerFn;
  /** Resolves the fire:// target for a call (tags/params select the URL). */
  resolveTarget: (options: PlatformCallOptions) => PlatformTarget | null;
  /** Throw instead of warn-and-no-op when no fire:// URL is configured. */
  strict: boolean;
  /** Per-attempt request timeout. */
  timeoutMs: number;
  /** Retries after the first attempt, for transient failures only. */
  maxRetries: number;
}

const NOT_CONFIGURED =
  'Fire Platform provider not configured. Add fire://<api_key> or fire://<api_key>@<host>.';

/**
 * HTTP client for the Fire Platform API: bearer auth, per-attempt timeout,
 * and retries with exponential backoff and jitter for transient failures
 * (408, 429, 5xx, network errors, timeouts).
 */
export class PlatformClient {
  constructor(private readonly options: PlatformClientOptions) {}

  /**
   * POSTs a JSON body to the platform.
   *
   * @returns The parsed JSON response (`{}` if the body is not JSON), or
   * `undefined` when no platform is configured and `strict` is off.
   * @throws FSPlatformError on non-retryable failures, or once retries run out.
   */
  async post<T = unknown>(
    endpoint: string,
    body: Record<string, unknown>,
    callOptions: PlatformCallOptions = {}
  ): Promise<T | undefined> {
    const { logger, strict, timeoutMs, maxRetries } = this.options;
    const target = this.options.resolveTarget(callOptions);

    if (!target) {
      if (strict) {
        throw new FSPlatformError(
          NOT_CONFIGURED,
          'configuration',
          undefined,
          false
        );
      }
      logger(NOT_CONFIGURED, 'warn');
      return undefined;
    }

    const url = `${target.protocol}://${target.host}${endpoint}`;

    let attempt = 0;
    let lastError: Error | null = null;

    while (attempt <= maxRetries) {
      attempt += 1;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${target.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          const category: FSPlatformError['category'] =
            response.status === 401 || response.status === 403
              ? 'auth'
              : response.status >= 400 && response.status < 500
                ? 'validation'
                : 'transient';
          const retryable = shouldRetryStatus(response.status);

          const err = new FSPlatformError(
            `Fire Platform request failed (${response.status} ${response.statusText})`,
            category,
            response.status,
            retryable,
            text
          );

          if (!retryable || attempt > maxRetries) {
            throw err;
          }

          lastError = err;
          await sleepWithJitter(attempt);
          continue;
        }

        const data = (await response.json().catch(() => ({}))) as T;
        return data;
      } catch (error) {
        const rawError =
          error instanceof Error ? error : new Error(String(error));
        const abortError = rawError.name === 'AbortError';

        const err = abortError
          ? new FSPlatformError(
              'Fire Platform request timeout',
              'transient',
              408,
              true
            )
          : rawError instanceof FSPlatformError
            ? rawError
            : new FSPlatformError(
                rawError.message,
                isTransientError(rawError) ? 'network' : 'validation',
                undefined,
                isTransientError(rawError)
              );

        if (!err.retryable) {
          throw err;
        }

        if (attempt > maxRetries) {
          throw err;
        }

        lastError = err;
        await sleepWithJitter(attempt);
      } finally {
        clearTimeout(timeout);
      }
    }

    throw (
      lastError ??
      new FSPlatformError(
        'Unknown platform request error',
        'transient',
        undefined,
        true
      )
    );
  }
}

function shouldRetryStatus(status: number): boolean {
  if (status === 408 || status === 429) return true;
  if (status >= 500) return true;
  return false;
}

function isTransientError(error: Error): boolean {
  const message = error.message.toLowerCase();
  return (
    message.includes('fetch failed') ||
    message.includes('network') ||
    message.includes('timeout') ||
    message.includes('socket') ||
    message.includes('econn')
  );
}

async function sleepWithJitter(attempt: number): Promise<void> {
  const base = 150;
  const backoff = base * 2 ** Math.max(0, attempt - 1);
  const jitter = Math.floor(Math.random() * 120);
  await new Promise((resolve) => setTimeout(resolve, backoff + jitter));
}
