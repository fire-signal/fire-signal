import { describe, expect, it } from 'vitest';
import { FireProvider } from '../../src/providers/fire/FireProvider';

/**
 * The protocol is chosen from the host, and choosing http sends the API key
 * over plaintext — so the localhost match has to be exact.
 */
describe('FireProvider host handling', () => {
  const provider = new FireProvider();

  const protocolFor = async (rawUrl: string): Promise<string> => {
    let requested = '';
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL) => {
      requested = url.toString();
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    try {
      const parsed = provider.parseUrl(rawUrl);
      await provider.send({ body: 'hi' }, { url: rawUrl, parsed });
      return new URL(requested).protocol;
    } finally {
      globalThis.fetch = originalFetch;
    }
  };

  it('uses http for real localhost', async () => {
    expect(await protocolFor('fire://key@localhost:2001')).toBe('http:');
  });

  it('uses http for 127.0.0.1', async () => {
    expect(await protocolFor('fire://key@127.0.0.1:2001')).toBe('http:');
  });

  it('does not downgrade a host that merely contains "localhost"', async () => {
    expect(await protocolFor('fire://key@localhost.example.com')).toBe(
      'https:',
    );
    expect(await protocolFor('fire://key@my-localhost-proxy.net')).toBe(
      'https:',
    );
  });

  it('uses https for the default host', async () => {
    expect(await protocolFor('fire://key@api.fire-signal.com')).toBe('https:');
  });
});
