import { describe, it, expect } from 'vitest';
import { isLocalHost } from '../../src/utils/host';

describe('isLocalHost', () => {
  it.each([
    'localhost',
    'LOCALHOST',
    'api.localhost',
    '127.0.0.1',
    '::1',
    '[::1]',
  ])('treats %s as local', (host) => expect(isLocalHost(host)).toBe(true));

  it.each([
    'localhost.example.com',
    'my-localhost-proxy.net',
    'notlocalhost',
    '127.0.0.2.example.com',
    'api.fire-signal.com',
    '',
    undefined,
  ])('treats %s as remote', (host) => expect(isLocalHost(host)).toBe(false));
});
