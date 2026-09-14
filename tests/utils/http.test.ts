import { describe, it, expect, afterEach, vi } from 'vitest';
import { httpRequest } from '../../src/utils/http';

function okResponse(status = 200): Response {
  return new Response('', { status, statusText: 'OK' });
}

function retryAfterResponse(seconds: number, status = 429): Response {
  return new Response('', {
    status,
    statusText: 'Too Many Requests',
    headers: { 'retry-after': String(seconds) },
  });
}

describe('httpRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns response and attempts=1 on success', async () => {
    const fetchSpy = vi.fn(async () => okResponse());
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com');

    expect(response.status).toBe(200);
    expect(attempts).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('does not retry on non-retryable status (400)', async () => {
    const fetchSpy = vi.fn(async () => okResponse(400));
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com', {}, { retries: 3, retryDelay: 1 });

    expect(response.status).toBe(400);
    expect(attempts).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retries on retryable status (500) and returns final response', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(okResponse(500))
      .mockResolvedValueOnce(okResponse(200));
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com', {}, { retries: 2, retryDelay: 1 });

    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('returns last response after retries exhausted', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(okResponse(503))
      .mockResolvedValueOnce(okResponse(503))
      .mockResolvedValueOnce(okResponse(503));
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com', {}, { retries: 2, retryDelay: 1 });

    expect(response.status).toBe(503);
    expect(attempts).toBe(3);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('honors Retry-After header on 429', async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(retryAfterResponse(0))
      .mockResolvedValueOnce(okResponse(200));
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com', {}, { retries: 2, retryDelay: 1 });

    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
  });

  it('retries on network error and recovers', async () => {
    const fetchSpy = vi
      .fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce(okResponse(200));
    vi.stubGlobal('fetch', fetchSpy);

    const { response, attempts } = await httpRequest('https://example.com', {}, { retries: 2, retryDelay: 1 });

    expect(response.status).toBe(200);
    expect(attempts).toBe(2);
  });

  it('throws last error when retries exhausted on network failure', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(
      httpRequest('https://example.com', {}, { retries: 1, retryDelay: 1 })
    ).rejects.toThrow('ECONNREFUSED');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('aborts request after timeout and retries', async () => {
    const hangingFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );
    vi.stubGlobal('fetch', hangingFetch);

    await expect(
      httpRequest(
        'https://example.com',
        {},
        { timeout: 30, retries: 1, retryDelay: 1 }
      )
    ).rejects.toThrow('timed out');
    expect(hangingFetch).toHaveBeenCalledTimes(2);
  });
});
