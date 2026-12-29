import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function compareVersions(a, b) {
  const partsA = String(a).split('.').map(Number);
  const partsB = String(b).split('.').map(Number);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function requiresVersionBump(changedFiles) {
  return changedFiles.some(
    (file) =>
      file === 'scripts/build-extension.mjs' ||
      (file.startsWith('extension/') && !file.startsWith('extension/test/')),
  );
}

export function checkExtensionVersion({ changedFiles, baseVersion, headVersion }) {
  if (!requiresVersionBump(changedFiles)) {
    return { ok: true };
  }
  if (compareVersions(headVersion, baseVersion) > 0) {
    return { ok: true };
  }
  return {
    ok: false,
    error: `Extension files changed, so extension/manifest.json version must be bumped above ${baseVersion} (currently ${headVersion}).`,
  };
}

function main() {
  const baseRef = process.argv[2] || 'origin/main';
  const changedFiles = execFileSync('git', ['diff', '--name-only', `${baseRef}...HEAD`], {
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .filter(Boolean);

  const baseManifest = JSON.parse(
    execFileSync('git', ['show', `${baseRef}:extension/manifest.json`], { encoding: 'utf8' }),
  );
  const headManifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));

  const result = checkExtensionVersion({
    changedFiles,
    baseVersion: baseManifest.version,
    headVersion: headManifest.version,
  });

  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(`Extension version check passed (${baseManifest.version} -> ${headManifest.version}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
