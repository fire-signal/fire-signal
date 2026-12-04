/**
 * Whether a hostname is the local machine, and may therefore be reached
 * over plain HTTP.
 *
 * Match exactly: `hostname.includes('localhost')` also matched hosts like
 * localhost.example.com or my-localhost-proxy.net, which would then receive
 * the Fire Platform API key over plaintext HTTP.
 */
export function isLocalHost(hostname: string | undefined): boolean {
  if (!hostname) return false;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '127.0.0.1' ||
    host === '::1'
  );
}
