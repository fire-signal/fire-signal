/**
 * URL redaction utilities to avoid leaking credentials in logs.
 */

const SENSITIVE_PARAM_NAMES =
  /(token|key|secret|pass|pwd|auth|sig|api[_-]?key|access[_-]?token|webhook)/i;

/**
 * Redacts credentials from a notification URL for safe logging.
 *
 * Masks:
 * - userinfo credentials (`user:pass@`)
 * - bot tokens used as hostname (`tgram://botToken/chatId`)
 * - sensitive query params (token, key, secret, etc.)
 *
 * @param url - URL to redact
 * @returns Redacted URL
 */
export function redactUrl(url: string): string {
  const schemeMatch = url.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  if (!schemeMatch) return url;

  const scheme = schemeMatch[1]!;
  const rest = url.slice(schemeMatch[0].length);

  let redactedUserinfo = '';
  let remainder = rest;
  const atIdx = rest.indexOf('@');
  if (atIdx !== -1) {
    redactedUserinfo = '***@';
    remainder = rest.slice(atIdx + 1);
  }

  const [authorityAndPath = '', query = ''] = remainder.split('?');
  let redactedHost = authorityAndPath;

  if (scheme === 'tgram' || scheme === 'telegram') {
    const slashIdx = authorityAndPath.indexOf('/');
    const path = slashIdx === -1 ? '' : authorityAndPath.slice(slashIdx);
    redactedHost = `***${path}`;
  }

  let redactedQuery = query;
  if (query) {
    redactedQuery = query
      .split('&')
      .map((pair) => {
        const eqIdx = pair.indexOf('=');
        if (eqIdx === -1) return pair;
        const name = pair.slice(0, eqIdx);
        const value = pair.slice(eqIdx + 1);
        if (value && SENSITIVE_PARAM_NAMES.test(name)) {
          return `${name}=***`;
        }
        return pair;
      })
      .join('&');
  }

  return `${scheme}://${redactedUserinfo}${redactedHost}${
    redactedQuery ? `?${redactedQuery}` : ''
  }`;
}
