import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const START_SCRIPT = join(REPO_ROOT, 'start.sh');

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('start.sh', () => {
  const dirsToClean: string[] = [];
  const pidsToKill: number[] = [];

  afterEach(() => {
    for (const pid of pidsToKill.splice(0)) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // already stopped
      }
    }
    for (const dir of dirsToClean.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('starts the server, writes logs, and replaces an existing instance on restart', { timeout: 30_000 }, async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rekindle-start-'));
    dirsToClean.push(tmp);

    const pidFile = join(tmp, 'rekindle.pid');
    const logFile = join(tmp, 'rekindle.log');
    const dbPath = join(tmp, 'test.db');
    const env = {
      ...process.env,
      PORT: '0',
      DB_PATH: dbPath,
      DATA_DIR: tmp,
      PID_FILE: pidFile,
      LOG_FILE: logFile,
      API_TOKEN: 'start-script-test-token',
    };

    const out1 = execFileSync(START_SCRIPT, { env, encoding: 'utf8' });
    expect(out1).toContain('Rekindle started');
    const pid1 = Number(readFileSync(pidFile, 'utf8').trim());
    pidsToKill.push(pid1);
    expect(isRunning(pid1)).toBe(true);

    await expect
      .poll(() => readFileSync(logFile, 'utf8'), { timeout: 10_000 })
      .toContain('[rekindle] listening');

    const out2 = execFileSync(START_SCRIPT, { env, encoding: 'utf8' });
    expect(out2).toContain('Rekindle started');
    const pid2 = Number(readFileSync(pidFile, 'utf8').trim());
    pidsToKill.push(pid2);

    expect(pid2).not.toBe(pid1);
    expect(isRunning(pid1)).toBe(false);
    expect(isRunning(pid2)).toBe(true);
  });
});
