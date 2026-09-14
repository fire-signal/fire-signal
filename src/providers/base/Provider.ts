import type { FSMessage } from '../../core/Message';
import { getHttpErrorDescription } from '../../utils/http-errors';
import { httpRequest } from '../../utils/http';
import { DEFAULT_PROVIDER_CONFIG, FSProviderConfig } from './ProviderConfig';

/**
 * Represents a parsed notification URL.
 */
export interface FSParsedUrl {
  /** The URL schema/protocol (e.g., 'mailto', 'discord', 'slack'). */
  schema: string;
  /** Hostname portion of the URL. */
  hostname?: string;
  /** Port number if specified. */
  port?: number;
  /** Username for authentication. */
  username?: string;
  /** Password for authentication. */
  password?: string;
  /** Path portion of the URL (without leading slash). */
  path?: string;
  /** Path split into segments. */
  segments: string[];
  /** Query parameters parsed from the URL. */
  params: Record<string, string | string[]>;
  /** The original raw URL string. */
  raw: string;
}

/**
 * Context provided to a provider when sending a notification.
 */
export interface FSProviderContext {
  url: string;
  parsed: FSParsedUrl;
  tags?: string[];
  audience?: string[];
  segmentId?: string;
  templateKey?: string;
}

/**
 * Result of a provider send operation.
 */
export interface FSProviderResult {
  success: boolean;
  providerId: string;
  raw?: unknown;
  error?: Error;
  /** Number of attempts made (1 = no retries, >1 = retried). */
  attempts?: number;
  /** Total duration including retries in milliseconds. */
  durationMs?: number;
  /** Whether this result came after retrying. */
  retried?: boolean;
}

/**
 * Interface for notification providers.
 */
export interface FSProvider {
  /** Unique identifier for this provider. */
  id: string;
  /** URL schemas this provider handles (e.g., ['discord']). */
  schemas: string[];
  /** Parses a URL into components specific to this provider. */
  parseUrl(raw: string): FSParsedUrl;
  /** Sends a notification message. */
  send(message: FSMessage, ctx: FSProviderContext): Promise<FSProviderResult>;
  /**
   * Optional configuration (timeout/retries) applied by FireSignal.
   */
  configure?(config: Partial<FSProviderConfig>): void;
}

/**
 * Base class for notification providers with common helper methods.
 */
export abstract class BaseProvider implements FSProvider {
  abstract readonly id: string;
  abstract readonly schemas: string[];

  private config?: Partial<FSProviderConfig>;

  abstract parseUrl(raw: string): FSParsedUrl;
  abstract send(
    message: FSMessage,
    ctx: FSProviderContext
  ): Promise<FSProviderResult>;

  /**
   * Applies provider configuration (timeout/retries).
   * Called by FireSignal when `providerConfig` is set.
   */
  configure(config?: Partial<FSProviderConfig>): void {
    this.config = config;
  }

  /**
   * Executes an HTTP request with timeout and retry support.
   *
   * Uses DEFAULT_PROVIDER_CONFIG merged with instance config
   * and per-call overrides.
   */
  protected async httpFetch(
    url: string,
    init: RequestInit = {},
    overrides: Partial<FSProviderConfig> = {}
  ): Promise<{ response: Response; attempts: number }> {
    const merged = { ...DEFAULT_PROVIDER_CONFIG, ...this.config, ...overrides };
    const {
      timeout,
      retries,
      retryDelay,
      backoffMultiplier,
      maxRetryDelay,
      retryableStatuses,
    } = merged;
    return httpRequest(url, init, {
      timeout,
      retries,
      retryDelay,
      backoffMultiplier,
      maxRetryDelay,
      retryableStatuses,
    });
  }

  /** Creates a success result. */
  protected success(raw?: unknown, attempts?: number): FSProviderResult {
    return {
      success: true,
      providerId: this.id,
      raw,
      attempts,
      retried: attempts ? attempts > 1 : undefined,
    };
  }

  /** Creates a failure result. */
  protected failure(
    error: Error,
    raw?: unknown,
    attempts?: number
  ): FSProviderResult {
    return {
      success: false,
      providerId: this.id,
      error,
      raw,
      attempts,
      retried: attempts ? attempts > 1 : undefined,
    };
  }

  /**
   * Creates an HTTP failure result with human-readable error description.
   * Use this for API/webhook errors.
   *
   * @param providerName - Display name for the provider (e.g., "Discord", "Slack")
   * @param response - The HTTP Response object
   * @param responseText - Optional response body text
   * @param attempts - Number of request attempts made
   */
  protected async httpFailure(
    providerName: string,
    response: Response,
    responseText?: string,
    attempts?: number
  ): Promise<FSProviderResult> {
    const text = responseText ?? (await response.text().catch(() => ''));
    const errorDetails = text.trim() || response.statusText || '';
    const errorDesc = getHttpErrorDescription(response.status, errorDetails);
    return this.failure(
      new Error(`${providerName}: ${errorDesc}`),
      {
        status: response.status,
        statusText: response.statusText,
        text,
      },
      attempts
    );
  }

  /** Gets the first value from a param that may be an array. */
  protected getParam(value: string | string[] | undefined): string | undefined {
    if (Array.isArray(value)) return value[0];
    return value;
  }

  /** Extracts the schema from a URL string. */
  protected extractSchema(url: string): string {
    const match = url.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    return match?.[1]?.toLowerCase() ?? '';
  }

  /** Parses a query string into a params object. */
  protected parseQueryParams(
    queryString: string
  ): Record<string, string | string[]> {
    const params: Record<string, string | string[]> = {};
    if (!queryString) return params;

    const searchParams = new URLSearchParams(queryString);
    searchParams.forEach((value, key) => {
      const existing = params[key];
      if (existing !== undefined) {
        if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          params[key] = [existing, value];
        }
      } else {
        params[key] = value;
      }
    });
    return params;
  }
}
