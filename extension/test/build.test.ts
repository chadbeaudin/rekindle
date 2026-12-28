import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

it('never bundles the server API_TOKEN into the extension', () => {
  const outdir = mkdtempSync(join(tmpdir(), 'rekindle-ext-'));
  try {
    execFileSync('node', ['scripts/build-extension.mjs', outdir], {
      cwd: REPO_ROOT,
      env: { ...process.env, API_TOKEN: 'canary-admin-token', REKINDLE_SERVER_URL: 'https://rekindle.example.com' },
    });
    const bundles = readdirSync(outdir).map((file) => readFileSync(join(outdir, file), 'utf8'));
    expect(bundles).toHaveLength(2);
    for (const bundle of bundles) {
      expect(bundle).toContain('https://rekindle.example.com');
      expect(bundle).not.toContain('canary-admin-token');
    }
  } finally {
    rmSync(outdir, { recursive: true, force: true });
  }
});
