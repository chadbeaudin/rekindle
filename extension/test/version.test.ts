import { describe, expect, it } from 'vitest';
import {
  checkExtensionVersion,
  compareVersions,
  requiresVersionBump,
} from '../../scripts/check-extension-version.mjs';

describe('check-extension-version', () => {
  it('compares dotted numeric versions accurately', () => {
    expect(compareVersions('0.1.1', '0.1.0')).toBe(1);
    expect(compareVersions('0.1.10', '0.1.9')).toBe(1);
    expect(compareVersions('0.2.0', '0.1.9')).toBe(1);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.1.0', '0.1.1')).toBe(-1);
  });

  it('requires a bump only when runtime extension files or build script change', () => {
    expect(requiresVersionBump(['server/src/app.ts', 'README.md'])).toBe(false);
    expect(requiresVersionBump(['extension/test/url.test.ts'])).toBe(false);
    expect(requiresVersionBump(['extension/src/popup.ts'])).toBe(true);
    expect(requiresVersionBump(['extension/popup.html'])).toBe(true);
    expect(requiresVersionBump(['scripts/build-extension.mjs'])).toBe(true);
  });

  it('fails when extension files change without bumping manifest version and passes when bumped', () => {
    const failed = checkExtensionVersion({
      changedFiles: ['extension/src/popup.ts'],
      baseVersion: '0.1.0',
      headVersion: '0.1.0',
    });
    expect(failed.ok).toBe(false);

    const passed = checkExtensionVersion({
      changedFiles: ['extension/src/popup.ts', 'extension/manifest.json'],
      baseVersion: '0.1.0',
      headVersion: '0.1.1',
    });
    expect(passed.ok).toBe(true);

    const serverOnly = checkExtensionVersion({
      changedFiles: ['server/src/app.ts'],
      baseVersion: '0.1.0',
      headVersion: '0.1.0',
    });
    expect(serverOnly.ok).toBe(true);
  });
});
