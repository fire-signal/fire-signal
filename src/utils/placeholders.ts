/**
 * Replaces placeholders in a URL with values from params.
 * Placeholders are in {name} format; values are URI-encoded.
 *
 * @throws Error if a placeholder has no matching param.
 */
export function replacePlaceholders(
  url: string,
  params: Record<string, string> = {}
): string {
  return url.replace(/\{([^}]+)\}/g, (_, key: string) => {
    const value = params[key];
    if (value === undefined) {
      throw new Error(`Missing param '${key}' for URL placeholder`);
    }
    return encodeURIComponent(value);
  });
}
