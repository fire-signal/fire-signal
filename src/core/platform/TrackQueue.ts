import { FSPlatformError } from '../errors';
import type { PlatformCallOptions, TrackPayload } from './types';

export interface TrackQueueOptions {
  /** Flush this long after the first event lands in an empty queue. */
  flushIntervalMs: number;
  /** Flush immediately once this many events are queued; also the flush chunk size. */
  maxBatchSize: number;
  /** Reject new events once the queue holds this many. */
  maxQueueSize: number;
  /** Flush on beforeExit/SIGINT/SIGTERM (signals then exit with 130/143). */
  autoFlushOnExit: boolean;
  /** Upper bound on the exit-time flush. */
  flushOnExitTimeoutMs: number;
  /** Delivers one event; a rejection fails only that event's promise. */
  send: (
    eventName: string,
    payload: TrackPayload,
    options: PlatformCallOptions
  ) => Promise<void>;
}

type TrackQueueItem = {
  eventName: string;
  payload: TrackPayload;
  options: PlatformCallOptions;
  resolve: (value: boolean) => void;
  reject: (error: Error) => void;
};

/**
 * In-memory queue for track events. Events are delivered one by one, in
 * order, when the queue reaches maxBatchSize, when flushIntervalMs elapses,
 * on flush(), or (opt-in) when the process exits.
 */
export class TrackQueue {
  private queue: TrackQueueItem[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private exitHandlersRegistered = false;
  private exitInProgress = false;
  private beforeExitHandler?: () => void;
  private sigintHandler?: () => void;
  private sigtermHandler?: () => void;

  constructor(private readonly options: TrackQueueOptions) {
    if (options.autoFlushOnExit) {
      this.registerExitHandlers();
    }
  }

  /** Queues an event; resolves to true once delivered. */
  enqueue(
    eventName: string,
    payload: TrackPayload,
    callOptions: PlatformCallOptions
  ): Promise<boolean> {
    if (this.queue.length >= this.options.maxQueueSize) {
      return Promise.reject(
        new FSPlatformError(
          'Track queue is full',
          'configuration',
          undefined,
          false
        )
      );
    }

    return new Promise<boolean>((resolve, reject) => {
      this.queue.push({
        eventName,
        payload,
        options: callOptions,
        resolve,
        reject,
      });

      if (this.queue.length >= this.options.maxBatchSize) {
        void this.flush();
        return;
      }

      if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          void this.flush();
        }, this.options.flushIntervalMs);
        if (typeof this.flushTimer.unref === 'function') {
          this.flushTimer.unref();
        }
      }
    });
  }

  /** Delivers every queued event. */
  async flush(): Promise<void> {
    if (this.queue.length === 0) return;

    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    const batch = this.queue.splice(0, this.options.maxBatchSize);

    for (const item of batch) {
      try {
        await this.options.send(item.eventName, item.payload, item.options);
        item.resolve(true);
      } catch (error) {
        item.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }

    if (this.queue.length > 0) {
      await this.flush();
    }
  }

  /** Flushes, then removes the process exit handlers. */
  async dispose(): Promise<void> {
    await this.flush();
    this.unregisterExitHandlers();
  }

  private registerExitHandlers(): void {
    if (this.exitHandlersRegistered) return;
    if (typeof process === 'undefined' || typeof process.on !== 'function')
      return;

    this.beforeExitHandler = () => {
      void this.flushWithTimeout(this.options.flushOnExitTimeoutMs);
    };

    this.sigintHandler = () => {
      void this.handleSignalExit(130);
    };

    this.sigtermHandler = () => {
      void this.handleSignalExit(143);
    };

    process.on('beforeExit', this.beforeExitHandler);
    process.on('SIGINT', this.sigintHandler);
    process.on('SIGTERM', this.sigtermHandler);
    this.exitHandlersRegistered = true;
  }

  private unregisterExitHandlers(): void {
    if (!this.exitHandlersRegistered) return;
    if (typeof process === 'undefined' || typeof process.off !== 'function')
      return;

    if (this.beforeExitHandler)
      process.off('beforeExit', this.beforeExitHandler);
    if (this.sigintHandler) process.off('SIGINT', this.sigintHandler);
    if (this.sigtermHandler) process.off('SIGTERM', this.sigtermHandler);

    this.beforeExitHandler = undefined;
    this.sigintHandler = undefined;
    this.sigtermHandler = undefined;
    this.exitHandlersRegistered = false;
  }

  private async handleSignalExit(code: number): Promise<void> {
    if (this.exitInProgress) return;
    this.exitInProgress = true;

    try {
      await this.flushWithTimeout(this.options.flushOnExitTimeoutMs);
    } finally {
      process.exit(code);
    }
  }

  private async flushWithTimeout(timeoutMs: number): Promise<void> {
    const timeout = new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), timeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }
    });

    await Promise.race([this.flush(), timeout]);
  }
}
