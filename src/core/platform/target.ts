import type { FireProvider } from '../../providers/fire/FireProvider';
import { isLocalHost } from '../../utils/host';
import { replacePlaceholders } from '../../utils/placeholders';
import type { PlatformTarget } from './types';

/**
 * Picks the first fire:// URL (after placeholder replacement) that carries
 * both an API key and a host. Local hosts are reached over http, everything
 * else over https.
 *
 * @param urls Candidate URLs, already filtered by tags.
 * @param params Placeholder values for the URLs.
 * @param fireProvider Parser for fire:// URLs; without it nothing resolves.
 */
export function resolvePlatformTarget(
  urls: string[],
  params: Record<string, string>,
  fireProvider: FireProvider | undefined
): PlatformTarget | null {
  for (const raw of urls) {
    const processed = replacePlaceholders(raw, params);
    if (!processed.toLowerCase().startsWith('fire://')) continue;
    if (!fireProvider) continue;

    const parsed = fireProvider.parseUrl(processed);
    const apiKey = parsed.username;
    const hostname = parsed.hostname;
    const host = hostname
      ? parsed.port
        ? `${hostname}:${parsed.port}`
        : hostname
      : undefined;

    if (!apiKey || !host) continue;

    return {
      apiKey,
      host,
      protocol: isLocalHost(parsed.hostname) ? 'http' : 'https',
    };
  }

  return null;
}
