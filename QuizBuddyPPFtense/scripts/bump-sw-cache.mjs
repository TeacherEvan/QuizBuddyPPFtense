#!/usr/bin/env node
/**
 * Recompute the service-worker cache digest after a precached asset changes.
 *
 * sw.js serves its precache list cache-first, so an edit to index.html, the
 * CSS or the JS is invisible to returning visitors until CACHE_NAME changes.
 * This script hashes the precached assets exactly the way js/sw.test.js does,
 * bumps the version counter and rewrites CACHE_NAME in place.
 *
 * Usage: npm run sw:bump
 */
import { createHash } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const swPath = resolve(root, 'sw.js');
const swSource = readFileSync(swPath, 'utf8');

const nameMatch = swSource.match(/const CACHE_NAME = 'quizbuddy-cache-v(\d+)-([0-9a-f]{8})'/);
if (!nameMatch) throw new Error('CACHE_NAME not found in sw.js (expected quizbuddy-cache-vN-xxxxxxxx)');

const assetsBlock = swSource.match(/const STATIC_ASSETS = \[([\s\S]*?)\];/)?.[1] ?? '';
const assetPaths = [...assetsBlock.matchAll(/'(\.[^']+)'/g)].map((m) => m[1]).filter((path) => path !== './');
if (assetPaths.length === 0) throw new Error('STATIC_ASSETS list not found in sw.js');

const hash = createHash('sha256');
for (const asset of assetPaths) {
  hash.update(asset);
  hash.update(readFileSync(resolve(root, asset)));
}
const digest = hash.digest('hex').slice(0, 8);
const nextName = `quizbuddy-cache-v${Number(nameMatch[1]) + 1}-${digest}`;
const previousName = `quizbuddy-cache-v${nameMatch[1]}-${nameMatch[2]}`;

writeFileSync(swPath, swSource.replace(previousName, nextName));
console.log(`sw cache: ${previousName} -> ${nextName}`);
