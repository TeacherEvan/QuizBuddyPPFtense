import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import { resolve } from 'path';

// Guards the service worker's cache-version discipline. The SW serves
// precached assets cache-first, so a change to index.html / css / js is
// invisible to returning visitors until CACHE_NAME changes. The cache name
// therefore embeds a short digest of the precached asset bytes; if the
// assets change, this test fails until the cache name is bumped.
const root = resolve(__dirname, '..');
const swSource = readFileSync(resolve(root, 'sw.js'), 'utf8');
const cacheName = swSource.match(/const CACHE_NAME = '([^']+)'/)?.[1] ?? '';
const staticAssetsBlock = swSource.match(/const STATIC_ASSETS = \[([\s\S]*?)\];/)?.[1] ?? '';
const assetPaths = [...staticAssetsBlock.matchAll(/'(\.\/[^']+)'/g)]
  .map((match) => match[1])
  .filter((path) => path !== './');

const assetDigest = () => {
  const hash = createHash('sha256');
  for (const asset of assetPaths) {
    hash.update(asset);
    hash.update(readFileSync(resolve(root, asset)));
  }
  return hash.digest('hex').slice(0, 8);
};

describe('service worker cache contract', () => {
  it('precaches every listed asset and every local script/css referenced by index.html', () => {
    expect(assetPaths.length).toBeGreaterThan(5);
    for (const asset of assetPaths) {
      expect(existsSync(resolve(root, asset))).toBe(true);
    }

    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    const referenced = [
      ...[...html.matchAll(/(?:href|src)="((?:css|js)\/[^"]+|manifest\.webmanifest)"/g)].map((match) => `./${match[1]}`)
    ];
    expect(referenced.length).toBeGreaterThan(0);
    for (const ref of referenced) {
      expect(assetPaths).toContain(ref);
    }
  });

  it('embeds the current asset digest in CACHE_NAME so a stale cache fails the gate', () => {
    expect(cacheName).toMatch(/^quizbuddy-cache-v\d+-[0-9a-f]{8}$/);
    expect(cacheName.endsWith(`-${assetDigest()}`)).toBe(true);
  });
});
