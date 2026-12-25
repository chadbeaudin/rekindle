import { describe, expect, it } from 'vitest';
import { DEFAULT_API_TOKEN, DEFAULT_SERVER_URL } from '../src/defaults.js';

describe('extension defaults', () => {
  it('falls back to localhost and empty token when build-time defines are absent', () => {
    expect(DEFAULT_SERVER_URL).toBe('http://localhost:3456');
    expect(DEFAULT_API_TOKEN).toBe('');
  });
});
