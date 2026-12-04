import { describe, it, expect, afterEach, vi } from 'vitest';
import { FireSignal } from '../../src/core/FireSignal';
import { FSPlatformError } from '../../src/core/errors';

/**
 * Characterization tests for the Fire Platform client inside FireSignal
 * (track / identify / incident / flags): HTTP, retries, timeouts, target
 * resolution and the track queue. They pin current behavior so the client
 * can be extracted from FireSignal without changing it.
 */

type FetchCall = { url: string; init: RequestInit };

function jsonResponse(status: number, body: unknown = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `status ${status}`,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as unknown as Response;
}

/** Stubs fetch with a sequence of responses (last one repeats). */
function stubFetch(...responses: Array<Response | Error>) {
  const calls: FetchCall[] = [];
  let i = 0;
  const fn = vi.fn((url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses[Math.min(i, responses.length - 1)];
    i += 1;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  vi.stubGlobal('fetch', fn);
  return { fn, calls };
}

function body(call: FetchCall): Record<string, unknown> {
  return JSON.parse(call.init.body as string) as Record<string, unknown>;
}

function platform(
  options: ConstructorParameters<typeof FireSignal>[0] = {},
  url = 'fire://fp_live_key@api.example.com'
) {
  const fire = new FireSignal({
    logLevel: 'silent',
    skipDefaultProviders: false,
    autoLoadConfig: false,
    trackBatch: { enabled: false },
    ...options,
  });
  fire.add(url);
  return fire;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('platform: target resolution', () => {
  it('posts to https for a remote host with the key as bearer token', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    await platform().identify('u1');

    expect(calls[0].url).toBe('https://api.example.com/v1/customers/identify');
    expect(
      (calls[0].init.headers as Record<string, string>).Authorization
    ).toBe('Bearer fp_live_key');
  });

  it('keeps an explicit port', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    await platform({}, 'fire://fp_live_key@api.example.com:8443').identify(
      'u1'
    );
    expect(calls[0].url).toBe(
      'https://api.example.com:8443/v1/customers/identify'
    );
  });

  it.each([
    ['localhost:2001', 'http://localhost:2001'],
    ['127.0.0.1:2001', 'http://127.0.0.1:2001'],
  ])('uses plain http for local host %s', async (host, origin) => {
    const { calls } = stubFetch(jsonResponse(200));
    await platform({}, `fire://fp_live_key@${host}`).identify('u1');
    expect(calls[0].url).toBe(`${origin}/v1/customers/identify`);
  });

  it.each(['localhost.example.com', 'my-localhost-proxy.net'])(
    'keeps https for %s, which only contains "localhost"',
    async (host) => {
      const { calls } = stubFetch(jsonResponse(200));
      await platform({}, `fire://fp_live_key@${host}`).identify('u1');
      expect(calls[0].url).toBe(`https://${host}/v1/customers/identify`);
    }
  );

  it('selects the fire:// url matching the given tags', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    const fire = new FireSignal({ logLevel: 'silent' });
    fire.add('fire://fp_live_a@a.example.com', ['a']);
    fire.add('fire://fp_live_b@b.example.com', ['b']);

    await fire.identify('u1', {}, { tags: ['b'] });
    expect(calls[0].url).toBe('https://b.example.com/v1/customers/identify');
  });

  it('replaces url placeholders from params', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    const fire = platform({}, 'fire://{key}@api.example.com');

    await fire.identify('u1', {}, { params: { key: 'fp_live_param' } });
    expect(
      (calls[0].init.headers as Record<string, string>).Authorization
    ).toBe('Bearer fp_live_param');
  });

  it('ignores non-fire urls when resolving the platform', async () => {
    const { fn } = stubFetch(jsonResponse(200));
    const fire = new FireSignal({ logLevel: 'silent' });
    fire.add('json://hooks.example.com/x');

    await expect(fire.identify('u1')).resolves.toBe(true);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('platform: errors and retries', () => {
  it('retries a 5xx and returns once it succeeds', async () => {
    const { fn } = stubFetch(jsonResponse(503), jsonResponse(200));
    await expect(
      platform({ platformMaxRetries: 2 }).identify('u1')
    ).resolves.toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retries 429 and 408', async () => {
    const { fn } = stubFetch(
      jsonResponse(429),
      jsonResponse(408),
      jsonResponse(200)
    );
    await platform({ platformMaxRetries: 2 }).identify('u1');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('gives up after platformMaxRetries with the last error', async () => {
    const { fn } = stubFetch(jsonResponse(500));
    const err = await platform({ platformMaxRetries: 1 })
      .identify('u1')
      .catch((e: unknown) => e);

    expect(fn).toHaveBeenCalledTimes(2);
    expect(err).toBeInstanceOf(FSPlatformError);
    expect(err).toMatchObject({
      category: 'transient',
      statusCode: 500,
      retryable: true,
    });
  });

  it('does not retry 4xx and classifies 401/403 as auth', async () => {
    const { fn } = stubFetch(jsonResponse(401, { message: 'bad key' }));
    const err = await platform({ platformMaxRetries: 3 })
      .identify('u1')
      .catch((e: unknown) => e);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(err).toMatchObject({
      category: 'auth',
      statusCode: 401,
      retryable: false,
    });
    expect((err as FSPlatformError).details).toContain('bad key');
  });

  it('classifies other 4xx as validation', async () => {
    stubFetch(jsonResponse(422));
    await expect(platform().identify('u1')).rejects.toMatchObject({
      category: 'validation',
      statusCode: 422,
    });
  });

  it('turns network failures into retryable network errors', async () => {
    const { fn } = stubFetch(new TypeError('fetch failed'), jsonResponse(200));
    await expect(
      platform({ platformMaxRetries: 1 }).identify('u1')
    ).resolves.toBe(true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-transient thrown errors', async () => {
    const { fn } = stubFetch(new Error('boom'));
    await expect(
      platform({ platformMaxRetries: 3 }).identify('u1')
    ).rejects.toMatchObject({ category: 'validation', retryable: false });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('aborts after platformTimeoutMs as a retryable 408', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            });
          })
      )
    );

    await expect(
      platform({ platformTimeoutMs: 20, platformMaxRetries: 0 }).identify('u1')
    ).rejects.toMatchObject({
      message: 'Fire Platform request timeout',
      category: 'transient',
      statusCode: 408,
      retryable: true,
    });
  });

  it('clamps a negative platformMaxRetries to zero', async () => {
    const { fn } = stubFetch(jsonResponse(500));
    await expect(
      platform({ platformMaxRetries: -5 }).identify('u1')
    ).rejects.toBeInstanceOf(FSPlatformError);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('platform: validation and payloads', () => {
  it.each([
    ['track', (f: FireSignal) => f.track('  ')],
    ['identify', (f: FireSignal) => f.identify('')],
    [
      'incident code',
      (f: FireSignal) =>
        f.incident.report({ code: ' ', fingerprint: 'x', severity: 'P1' }),
    ],
    [
      'incident fingerprint',
      (f: FireSignal) =>
        f.incident.report({ code: 'x', fingerprint: '', severity: 'P1' }),
    ],
    ['flag key', (f: FireSignal) => f.flags.evaluate('')],
  ])('rejects a missing %s with a 422 validation error', async (_n, call) => {
    stubFetch(jsonResponse(200));
    await expect(call(platform())).rejects.toMatchObject({
      category: 'validation',
      statusCode: 422,
      retryable: false,
    });
  });

  it('moves top-level extras into properties and trims the event name', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    await platform().track(' signup ', {
      occurredAt: '2026-01-01T00:00:00.000Z',
      user: { id: 'u1' },
      plan: 'PRO',
    });

    expect(body(calls[0])).toEqual({
      eventName: 'signup',
      occurredAt: '2026-01-01T00:00:00.000Z',
      user: { id: 'u1' },
      properties: { plan: 'PRO' },
    });
  });

  it('prefers explicit properties over top-level extras', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    await platform().track('signup', {
      company: { id: 'c1' },
      properties: { a: 1 },
      ignored: true,
    });
    expect(body(calls[0])).toEqual({
      eventName: 'signup',
      company: { id: 'c1' },
      properties: { a: 1 },
    });
  });

  it('sends identify and incident bodies as given', async () => {
    const { calls } = stubFetch(jsonResponse(200));
    const fire = platform();
    await fire.identify(' u1 ', { plan: 'PRO' });
    await fire.incident.report({
      code: 'DB_DOWN',
      fingerprint: 'db-1',
      severity: 'P1',
    });

    expect(body(calls[0])).toEqual({
      externalId: 'u1',
      traits: { plan: 'PRO' },
    });
    expect(calls[1].url).toBe('https://api.example.com/v1/incidents/report');
    expect(body(calls[1])).toEqual({
      code: 'DB_DOWN',
      fingerprint: 'db-1',
      severity: 'P1',
    });
  });

  it('returns a disabled decision when the flag is missing from the response', async () => {
    stubFetch(jsonResponse(200, { results: {} }));
    const decision = await platform().flags.evaluate('nope');
    expect(decision).toMatchObject({
      key: 'nope',
      enabled: false,
      reason: 'missing_result',
    });
  });

  it('falls back to the variant name when the flag has no value', async () => {
    stubFetch(
      jsonResponse(200, { results: { f: { enabled: true, variant: 'blue' } } })
    );
    const decision = await platform().flags.evaluate('f');
    expect(decision).toMatchObject({
      enabled: true,
      variantKey: 'blue',
      value: 'blue',
    });
  });
});

describe('platform: track queue', () => {
  it('flushes as soon as maxBatchSize events are queued', async () => {
    const { fn } = stubFetch(jsonResponse(200));
    const fire = platform({
      trackBatch: { enabled: true, maxBatchSize: 2, flushIntervalMs: 60_000 },
    });

    const a = fire.track('a');
    expect(fn).not.toHaveBeenCalled();
    const b = fire.track('b');

    await expect(Promise.all([a, b])).resolves.toEqual([true, true]);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('flushes after flushIntervalMs', async () => {
    vi.useFakeTimers();
    const { fn } = stubFetch(jsonResponse(200));
    const fire = platform({
      trackBatch: { enabled: true, flushIntervalMs: 500, maxBatchSize: 50 },
    });

    const pending = fire.track('a');
    await vi.advanceTimersByTimeAsync(499);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(pending).resolves.toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('rejects new events once maxQueueSize is reached', async () => {
    stubFetch(jsonResponse(200));
    const fire = platform({
      trackBatch: {
        enabled: true,
        maxQueueSize: 1,
        maxBatchSize: 10,
        flushIntervalMs: 60_000,
      },
    });

    const first = fire.track('a');
    await expect(fire.track('b')).rejects.toMatchObject({
      message: 'Track queue is full',
      category: 'configuration',
    });
    await fire.flush();
    await expect(first).resolves.toBe(true);
  });

  it('rejects only the queued event whose request failed', async () => {
    stubFetch(jsonResponse(200), jsonResponse(422), jsonResponse(200));
    const fire = platform({
      trackBatch: { enabled: true, maxBatchSize: 10, flushIntervalMs: 60_000 },
    });

    const results = [fire.track('a'), fire.track('b'), fire.track('c')].map(
      (p) =>
        p.then(
          () => 'ok',
          () => 'fail'
        )
    );
    await fire.flush();
    await expect(Promise.all(results)).resolves.toEqual(['ok', 'fail', 'ok']);
  });

  it('drains a queue larger than maxBatchSize on flush', async () => {
    const { fn } = stubFetch(jsonResponse(200));
    const fire = platform({
      trackBatch: {
        enabled: true,
        maxBatchSize: 2,
        maxQueueSize: 10,
        flushIntervalMs: 60_000,
      },
    });

    const all = Promise.all([1, 2, 3, 4, 5].map((n) => fire.track(`e${n}`)));
    await fire.flush();
    await all;
    expect(fn).toHaveBeenCalledTimes(5);
  });

  it('posts immediately when batching is disabled', async () => {
    const { fn } = stubFetch(jsonResponse(200));
    await platform({ trackBatch: { enabled: false } }).track('a');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('registers exit handlers only with autoFlushOnExit, and dispose removes them', async () => {
    stubFetch(jsonResponse(200));
    const before = process.listenerCount('SIGTERM');

    const plain = platform({ trackBatch: { enabled: true } });
    expect(process.listenerCount('SIGTERM')).toBe(before);

    const auto = platform({
      trackBatch: { enabled: true, autoFlushOnExit: true },
    });
    expect(process.listenerCount('SIGTERM')).toBe(before + 1);

    await auto.dispose();
    await plain.dispose();
    expect(process.listenerCount('SIGTERM')).toBe(before);
  });
});
