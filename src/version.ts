/**
 * Library version, kept in lockstep with package.json.
 * tests/version.test.ts fails the build if the two ever drift.
 */
export const FS_VERSION = '0.5.1';

/** User-Agent header sent by HTTP-based providers. */
export const FS_USER_AGENT = `fire-signal/${FS_VERSION}`;
