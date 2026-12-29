import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

function readPngCornerAlpha(path: string): { width: number; height: number; colorType: number; topLeftAlpha: number } {
  const buf = readFileSync(path);
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    }
    offset += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(idatChunks));
  // First byte of scanline 0 is the PNG filter byte; bytes 1..4 are RGBA of pixel (0,0) when filter is 0/1/2/3/4
  const topLeftAlpha = raw[4];
  return { width, height, colorType, topLeftAlpha };
}

describe('logo and extension icons', () => {
  it.each([
    ['assets/logo.png', 512],
    ['extension/icons/icon-128.png', 128],
    ['extension/icons/icon-48.png', 48],
    ['extension/icons/icon-16.png', 16],
  ])('%s is a %dpx RGBA PNG with transparent corners', (relPath, expectedSize) => {
    const info = readPngCornerAlpha(resolve(REPO_ROOT, relPath));
    expect(info.width).toBe(expectedSize);
    expect(info.height).toBe(expectedSize);
    expect(info.colorType).toBe(6);
    expect(info.topLeftAlpha).toBe(0);
  });
});
