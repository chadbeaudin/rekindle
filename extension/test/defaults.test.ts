import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_URL } from '../src/defaults.js';

describe('extension defaults', () => {
  it('falls back to localhost when the build-time define is absent', () => {
    expect(DEFAULT_SERVER_URL).toBe('http://localhost:3456');
  });
});
