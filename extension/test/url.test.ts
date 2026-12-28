import { describe, expect, it } from 'vitest';
import { validateServerUrl } from '../src/url.js';

describe('validateServerUrl', () => {
  it('accepts https URLs and strips trailing slashes', () => {
    expect(validateServerUrl('https://rekindle.bigtimber.cloud/')).toEqual({
      ok: true,
      url: 'https://rekindle.bigtimber.cloud',
    });
  });

  it('allows http only for localhost loopback addresses', () => {
    expect(validateServerUrl('http://localhost:3456/')).toEqual({
      ok: true,
      url: 'http://localhost:3456',
    });
    expect(validateServerUrl('http://127.0.0.1:3456')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:3456',
    });
    expect(validateServerUrl('http://[::1]:3456')).toEqual({
      ok: true,
      url: 'http://[::1]:3456',
    });
  });

  it('rejects plaintext http for remote hosts and non-http schemes', () => {
    const remoteHttp = validateServerUrl('http://rekindle.bigtimber.cloud');
    expect(remoteHttp.ok).toBe(false);
    if (!remoteHttp.ok) expect(remoteHttp.error).toContain('https://');

    expect(validateServerUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateServerUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateServerUrl('').ok).toBe(false);
    expect(validateServerUrl('not a url').ok).toBe(false);
  });
});
