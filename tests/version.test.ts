import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { FS_VERSION } from '../src/version';

const require = createRequire(import.meta.url);

describe('version lockstep', () => {
  it('FS_VERSION matches package.json version', () => {
    const pkg = require('../package.json') as { version: string };
    expect(FS_VERSION).toBe(pkg.version);
  });
});
