import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('refuses to start with a missing, placeholder, or short API_TOKEN', () => {
    for (const API_TOKEN of [undefined, '', '   ', 'change-me-to-a-random-secret', 'replace-with-a-random-secret', 'short']) {
      expect(() => loadConfig({ API_TOKEN })).toThrow('API_TOKEN must be set');
    }
  });

  it('accepts a random API_TOKEN', () => {
    expect(loadConfig({ API_TOKEN: 'a1b2c3d4e5f6a7b8c9d0' }).apiToken).toBe('a1b2c3d4e5f6a7b8c9d0');
  });
});
