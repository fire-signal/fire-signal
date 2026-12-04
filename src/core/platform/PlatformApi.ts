import { FSPlatformError } from '../errors';
import type { LoggerFn } from '../../utils/logger';
import { PlatformClient } from './PlatformClient';
import { TrackQueue } from './TrackQueue';
import type {
  FlagDecision,
  FlagsContext,
  IdentifyTraits,
  IncidentReportPayload,
  PlatformCallOptions,
  PlatformTarget,
  TrackPayload,
} from './types';

export interface PlatformApiOptions {
  logger: LoggerFn;
  resolveTarget: (options: PlatformCallOptions) => PlatformTarget | null;
  strictPlatformProvider?: boolean;
  platformTimeoutMs?: number;
  platformMaxRetries?: number;
  trackBatch?: {
    enabled?: boolean;
    flushIntervalMs?: number;
    maxBatchSize?: number;
    maxQueueSize?: number;
    autoFlushOnExit?: boolean;
    flushOnExitTimeoutMs?: number;
  };
}

const TRACK_ENDPOINT = '/v1/events/track';

/**
 * Fire Platform APIs behind FireSignal: track (optionally batched),
 * identify, incident reports and feature flag evaluation.
 */
export class PlatformApi {
  private readonly client: PlatformClient;
  /** Null when track batching is disabled. */
  private readonly trackQueue: TrackQueue | null;

  constructor(options: PlatformApiOptions) {
    this.client = new PlatformClient({
      logger: options.logger,
      resolveTarget: options.resolveTarget,
      strict: options.strictPlatformProvider === true,
      timeoutMs:
        typeof options.platformTimeoutMs === 'number'
          ? options.platformTimeoutMs
          : 5000,
      maxRetries:
        typeof options.platformMaxRetries === 'number'
          ? Math.max(0, options.platformMaxRetries)
          : 2,
    });

    const batch = options.trackBatch ?? {};
    const enabled = typeof batch.enabled === 'boolean' ? batch.enabled : true;

    this.trackQueue = enabled
      ? new TrackQueue({
          flushIntervalMs: atLeast(100, batch.flushIntervalMs, 1000),
          maxBatchSize: atLeast(1, batch.maxBatchSize, 50),
          maxQueueSize: atLeast(1, batch.maxQueueSize, 1000),
          autoFlushOnExit: batch.autoFlushOnExit === true,
          flushOnExitTimeoutMs: atLeast(100, batch.flushOnExitTimeoutMs, 1500),
          send: async (eventName, payload, callOptions) => {
            await this.client.post(
              TRACK_ENDPOINT,
              normalizeTrackPayload(eventName, payload),
              callOptions
            );
          },
        })
      : null;
  }

  async track(
    eventName: string,
    payload: TrackPayload = {},
    options: PlatformCallOptions = {}
  ): Promise<boolean> {
    if (!eventName?.trim()) {
      throw validationError('eventName is required');
    }

    if (!this.trackQueue) {
      await this.client.post(
        TRACK_ENDPOINT,
        normalizeTrackPayload(eventName.trim(), payload),
        options
      );
      return true;
    }

    return this.trackQueue.enqueue(eventName.trim(), payload, options);
  }

  async flush(): Promise<void> {
    await this.trackQueue?.flush();
  }

  async dispose(): Promise<void> {
    await this.trackQueue?.dispose();
  }

  async identify(
    externalId: string,
    traits: IdentifyTraits = {},
    options: PlatformCallOptions = {}
  ): Promise<boolean> {
    if (!externalId?.trim()) {
      throw validationError('externalId is required');
    }

    await this.client.post(
      '/v1/customers/identify',
      { externalId: externalId.trim(), traits },
      options
    );

    return true;
  }

  async reportIncident(
    payload: IncidentReportPayload,
    options: PlatformCallOptions = {}
  ): Promise<boolean> {
    if (!payload?.code?.trim()) {
      throw validationError('incident.code is required');
    }
    if (!payload?.fingerprint?.trim()) {
      throw validationError('incident.fingerprint is required');
    }

    await this.client.post('/v1/incidents/report', { ...payload }, options);

    return true;
  }

  async evaluateFlag<T = unknown>(
    key: string,
    context: FlagsContext = {},
    options: PlatformCallOptions = {}
  ): Promise<FlagDecision<T>> {
    if (!key?.trim()) {
      throw validationError('flag key is required');
    }

    interface FlagResultPayload {
      enabled?: boolean;
      variant?: string;
      value?: unknown;
      reason?: string;
    }

    const response = await this.client.post<{
      results?: Record<string, FlagResultPayload>;
    }>('/v1/flags/evaluate', { flags: [key], context }, options);

    const result = response?.results?.[key];
    if (!result) {
      return {
        key,
        enabled: false,
        fetchedAt: new Date().toISOString(),
        reason: 'missing_result',
      };
    }

    return {
      key,
      enabled: !!result.enabled,
      variantKey: result.variant,
      value: (result.value ?? result.variant) as T | undefined,
      reason: result.reason,
      fetchedAt: new Date().toISOString(),
    };
  }
}

/**
 * Builds the track request body. Explicit `properties` win; otherwise any
 * unknown top-level keys become the properties.
 */
export function normalizeTrackPayload(
  eventName: string,
  payload: TrackPayload
): Record<string, unknown> {
  const { occurredAt, user, company, properties, ...rest } = payload;

  const hasExplicitProperties = typeof properties === 'object' && properties;
  const hasTopLevelExtra = Object.keys(rest).length > 0;

  return {
    eventName,
    ...(occurredAt ? { occurredAt } : {}),
    ...(user ? { user } : {}),
    ...(company ? { company } : {}),
    ...(hasExplicitProperties
      ? { properties }
      : hasTopLevelExtra
        ? { properties: rest }
        : {}),
  };
}

function validationError(message: string): FSPlatformError {
  return new FSPlatformError(message, 'validation', 422, false);
}

/** `value` floored at `min`, or `fallback` when value is not a number. */
function atLeast(min: number, value: number | undefined, fallback: number) {
  return typeof value === 'number' ? Math.max(min, value) : fallback;
}
