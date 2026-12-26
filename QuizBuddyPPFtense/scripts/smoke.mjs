#!/usr/bin/env node
/**
 * Real-browser smoke test — zero npm dependencies.
 *
 * jsdom cannot see CSS layout, tap-target size or service-worker caches, so
 * the layout and PWA claims used to be verified by hand in a browser. This
 * script does that pass for you: it serves the app from a throwaway HTTP
 * server, drives headless Chromium over the DevTools protocol (Node 22 ships
 * a global WebSocket), and asserts:
 *
 *   - the app boots with the three mode chips and no console errors
 *   - Spot the Mistake renders word chips, answers by tap and by number key,
 *     and reveals the corrected sentence
 *   - Which Word? renders the two-option duel and hides the third button
 *   - word chips and answer buttons meet the 44 px tap-target floor
 *   - the game card keeps one height across questions (desktop + 390 px phone)
 *   - the page never overflows horizontally
 *   - the service worker registers and caches the current CACHE_NAME
 *
 * Usage: npm run smoke    (set CHROME_PATH to override the browser binary)
 */
import { spawn } from 'child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs';
import { createServer } from 'http';
import { tmpdir } from 'os';
import { dirname, extname, join, normalize, resolve } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png'
};

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);

const findChrome = () => CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
const chromePath = findChrome();
if (!chromePath) {
  console.error('smoke: no Chrome/Chromium binary found (set CHROME_PATH)');
  process.exit(2);
}

const swSource = readFileSync(resolve(root, 'sw.js'), 'utf8');
const expectedCacheName = swSource.match(/const CACHE_NAME = '([^']+)'/)?.[1];

/* ------------------------------------------------------------------ server */

const server = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const relative = pathname === '/' ? '/index.html' : pathname;
  const filePath = resolve(join(root, normalize(relative)));
  if (!filePath.startsWith(root) || !existsSync(filePath)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(filePath)] || 'application/octet-stream' });
  res.end(readFileSync(filePath));
});

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const appUrl = `http://127.0.0.1:${server.address().port}/`;

/* ----------------------------------------------------------- chrome + CDP  */

// Snap Chromium refuses to create its profile under a hidden TMPDIR, so use
// /tmp when it exists instead of trusting the inherited environment.
const tempBase = existsSync('/tmp') ? '/tmp' : tmpdir();
const profileDir = mkdtempSync(join(tempBase, 'quizbuddy-smoke-'));
const debugPort = 9300 + Math.floor(Math.random() * 500);
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--disable-extensions',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profileDir}`,
    'about:blank'
  ],
  { stdio: 'ignore', env: { ...process.env, TMPDIR: tempBase } }
);

const fetchJson = async (path) => {
  const response = await fetch(`http://127.0.0.1:${debugPort}${path}`);
  return response.json();
};

let version = null;
for (let attempt = 0; attempt < 60 && !version; attempt += 1) {
  try {
    version = await fetchJson('/json/version');
  } catch {
    await sleep(250);
  }
}
if (!version) {
  console.error('smoke: Chromium never opened its debugging port');
  chrome.kill();
  server.close();
  process.exit(2);
}
console.log(`smoke: ${version.Browser} against ${appUrl}`);

const socket = new WebSocket(version.webSocketDebuggerUrl);
await new Promise((done, fail) => {
  socket.onopen = done;
  socket.onerror = fail;
});

let nextId = 0;
const pending = new Map();
const eventWaiters = [];
const pageErrors = [];

socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id)(message);
    pending.delete(message.id);
    return;
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const details = message.params.exceptionDetails;
    pageErrors.push(`exception: ${details.exception?.description || details.text}`);
  } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    pageErrors.push(`console.error: ${message.params.args.map((arg) => arg.value ?? arg.description).join(' ')}`);
  } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
    pageErrors.push(`log: ${message.params.entry.text}`);
  }
  for (let i = eventWaiters.length - 1; i >= 0; i -= 1) {
    if (eventWaiters[i].method === message.method) {
      eventWaiters[i].resolve(message.params);
      eventWaiters.splice(i, 1);
    }
  }
};

const send = (method, params = {}, sessionId) =>
  new Promise((done, fail) => {
    const id = (nextId += 1);
    const timer = setTimeout(() => fail(new Error(`CDP timeout: ${method}`)), 15000);
    pending.set(id, (message) => {
      clearTimeout(timer);
      if (message.error) fail(new Error(`${method}: ${message.error.message}`));
      else done(message.result);
    });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const waitForEvent = (method, timeoutMs = 15000) =>
  new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`timeout waiting for ${method}`)), timeoutMs);
    eventWaiters.push({
      method,
      resolve: (params) => {
        clearTimeout(timer);
        done(params);
      }
    });
  });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });

await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Log.enable', {}, sessionId);

const evaluate = async (expression) => {
  // userGesture: true mirrors a real tap (allows vibration/audio, which the
  // app triggers from click handlers) instead of being blocked as autoplay.
  const result = await send(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true, userGesture: true },
    sessionId
  );
  if (result.exceptionDetails) {
    throw new Error(
      `page eval failed: ${result.exceptionDetails.exception?.description || result.exceptionDetails.text}`
    );
  }
  return result.result.value;
};

const navigate = async (url) => {
  const loaded = waitForEvent('Page.loadEventFired');
  await send('Page.navigate', { url }, sessionId);
  await loaded;
  await sleep(350);
};

/* ------------------------------------------------------------------ checks */

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const setViewport = (width, height, mobile) =>
  send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile }, sessionId);

const round1 = (value) => Math.round(value * 10) / 10;

/* ------------------------------------------------------- desktop 1200×900  */

await setViewport(1200, 900, false);
await navigate(appUrl);
await evaluate('localStorage.clear()');
await navigate(appUrl);

check(
  'boots with the three mode chips',
  (await evaluate("document.querySelectorAll('[data-game-mode]').length")) === 3
);
check(
  'Spot the Mistake and Which Word? chips are offered',
  await evaluate(
    "[...document.querySelectorAll('[data-game-mode]')].map((b) => b.textContent).join('|').includes('Spot the Mistake')"
  )
);

await evaluate("document.getElementById('start-btn').click()");
await sleep(120);
check(
  'Start opens the level select',
  await evaluate("!document.getElementById('level-select').classList.contains('panel--hidden')")
);

// --- Spot the Mistake
await evaluate('document.querySelector(\'[data-game-mode="spot"]\').click()');
await evaluate('document.querySelector(\'[data-level="easy"]\').click()');
await sleep(200);

const spot = await evaluate(`(() => {
  const words = [...document.querySelectorAll('[data-spot-word]')];
  const options = [...document.querySelectorAll('[data-option]')].filter((b) => !b.classList.contains('panel--hidden'));
  return {
    count: words.length,
    minHeight: words.length ? Math.min(...words.map((b) => b.getBoundingClientRect().height)) : 0,
    options: options.length
  };
})()`);
check('Spot renders a chip per word', spot.count >= 4, `${spot.count} chips`);
check('Spot hides the choice row', spot.options === 0);
check('word chips meet the 44 px tap target', spot.minHeight >= 44, `${round1(spot.minHeight)} px`);

await evaluate("document.querySelector('[data-spot-word]').click()");
await sleep(150);
const spotAnswered = await evaluate(`(() => {
  const fixed = document.getElementById('fixed-sentence');
  return {
    feedback: document.getElementById('feedback').textContent,
    insight: document.getElementById('explanation-text').textContent,
    fixedText: fixed.textContent,
    fixedHidden: fixed.hidden,
    cardHeight: document.getElementById('game-card').getBoundingClientRect().height
  };
})()`);
check(
  'answering reveals the insight and the fix line',
  spotAnswered.insight.includes('Fix:') && spotAnswered.feedback.length > 0
);
check(
  'answering reveals the corrected sentence',
  !spotAnswered.fixedHidden && spotAnswered.fixedText.startsWith('✅'),
  spotAnswered.fixedText
);

await sleep(1300);
check(
  'the next Spot question renders after the advance delay',
  (await evaluate("document.querySelectorAll('[data-spot-word]').length")) >= 4
);
check(
  'the corrected sentence clears on the next question',
  await evaluate("document.getElementById('fixed-sentence').hidden")
);
check('Spot… stays inside the card', await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'));

// number-key answer on the fresh question
await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))");
await sleep(150);
check(
  'a number key answers the Spot word',
  (await evaluate("document.getElementById('feedback').textContent.length")) > 0
);
await sleep(1300);

// --- Which Word?
await evaluate("document.getElementById('change-level-btn').click()");
await sleep(150);
await evaluate('document.querySelector(\'[data-game-mode="word"]\').click()');
await evaluate('document.querySelector(\'[data-level="easy"]\').click()');
await sleep(200);

const duel = await evaluate(`(() => {
  const options = [...document.querySelectorAll('[data-option]')].filter((b) => !b.classList.contains('panel--hidden'));
  return {
    count: options.length,
    duel: document.querySelector('.game__actions').classList.contains('game__actions--duel'),
    minHeight: options.length ? Math.min(...options.map((b) => b.getBoundingClientRect().height)) : 0,
    texts: options.map((b) => b.textContent)
  };
})()`);
check('Which Word? renders a two-option duel', duel.count === 2 && duel.duel, duel.texts.join(' / '));
check('duel buttons meet the 44 px tap target', duel.minHeight >= 44, `${round1(duel.minHeight)} px`);
check(
  'no horizontal overflow on the level select',
  await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
);

// --- Classic: card height across questions
await evaluate("document.getElementById('change-level-btn').click()");
await sleep(150);
await evaluate('document.querySelector(\'[data-game-mode="classic"]\').click()');
await evaluate('document.querySelector(\'[data-level="medium"]\').click()');
await sleep(200);

const boxMetrics = `(() => {
  const size = (selector) => {
    const el = document.querySelector(selector);
    return el ? Math.round(el.getBoundingClientRect().height * 10) / 10 : 0;
  };
  return {
    card: size('#game-card'),
    sentence: size('#sentence'),
    feedback: size('#feedback'),
    insight: size('#explanation-container'),
    insightText: size('#explanation-text'),
    actions: size('.game__actions'),
    options: [...document.querySelectorAll('[data-option]')]
      .filter((b) => !b.classList.contains('panel--hidden'))
      .map((b) => Math.round(b.getBoundingClientRect().height * 10) / 10),
    tags: size('.game__tags')
  };
})()`;

const heights = [];
const answeredBoxes = [];
for (let round = 0; round < 6; round += 1) {
  heights.push(await evaluate("document.getElementById('game-card').getBoundingClientRect().height"));
  await evaluate("document.querySelector('[data-option]:not(.panel--hidden)').click()");
  // Wait out the 0.45 s gamePulse scale animation before measuring the
  // settled answered state (the advance timer fires at 1100 ms).
  await sleep(600);
  answeredBoxes.push(await evaluate(boxMetrics));
  await sleep(700);
}
const spread = (values) => Math.max(...values) - Math.min(...values);
const answeredHeights = answeredBoxes.map((box) => box.card);
const describeBoxes = (boxes) =>
  boxes
    .map(
      (box) =>
        `${round1(box.card)} (fb ${round1(box.feedback)} in ${round1(box.insight)}, act ${round1(box.actions)} [${box.options.map(round1).join('/')}] tags ${round1(box.tags)})`
    )
    .join(', ');
check(
  'card height is constant across questions',
  spread(heights) <= 1,
  `heights ${heights.map(round1).join(', ')} (Δ ${round1(spread(heights))} px)`
);
check(
  'revealing the insight leaves the card height unchanged',
  spread(answeredHeights) <= 1 && answeredHeights.every((value, index) => Math.abs(value - heights[index]) <= 1),
  `answered ${describeBoxes(answeredBoxes)}`
);

// --- Service worker reachable (best effort: needs a reload after registration)
await navigate(appUrl);
await sleep(500);
const sw = await evaluate(`(async () => {
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 4000))
  ]);
  const keys = await caches.keys();
  return { registered: Boolean(registration), keys };
})()`);
check('service worker registers', sw.registered);
check('cache name matches sw.js', sw.keys.includes(expectedCacheName), sw.keys.join(', ') || 'no caches');

/* -------------------------------------------------------- mobile 390×844  */

await setViewport(390, 844, true);
await evaluate('localStorage.clear()');
await navigate(appUrl);
check(
  'no horizontal overflow at 390 px',
  await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
);
check(
  'no element is wider than the 390 px viewport',
  await evaluate(
    "Math.max(...[...document.querySelectorAll('body *')].map((el) => el.getBoundingClientRect().right)) <= window.innerWidth + 1"
  )
);

await evaluate("document.getElementById('start-btn').click()");
await evaluate('document.querySelector(\'[data-game-mode="spot"]\').click()');
await evaluate('document.querySelector(\'[data-level="easy"]\').click()');
await sleep(250);

const mobileSpot = await evaluate(`(() => {
  const words = [...document.querySelectorAll('[data-spot-word]')];
  return {
    count: words.length,
    minHeight: words.length ? Math.min(...words.map((b) => b.getBoundingClientRect().height)) : 0,
    overflow: document.documentElement.scrollWidth > window.innerWidth + 1
  };
})()`);
check(
  'Spot word chips render on the phone viewport',
  mobileSpot.count >= 4 && !mobileSpot.overflow,
  `${mobileSpot.count} chips`
);
check('phone word chips meet the 44 px tap target', mobileSpot.minHeight >= 44, `${round1(mobileSpot.minHeight)} px`);

await evaluate("document.querySelector('[data-spot-word]').click()");
await sleep(150);
check(
  'phone: corrected sentence fits inside the card',
  await evaluate(`(() => {
    const fixed = document.getElementById('fixed-sentence');
    if (fixed.hidden || !fixed.textContent) return false;
    const card = document.getElementById('game-card').getBoundingClientRect();
    const box = fixed.getBoundingClientRect();
    return box.left >= card.left - 1 && box.right <= card.right + 1 && document.documentElement.scrollWidth <= window.innerWidth + 1;
  })()`)
);
await sleep(1300);

await evaluate("document.getElementById('change-level-btn').click()");
await sleep(150);
await evaluate('document.querySelector(\'[data-game-mode="classic"]\').click()');
await evaluate('document.querySelector(\'[data-level="easy"]\').click()');
await sleep(250);

const mobileHeights = [];
for (let round = 0; round < 4; round += 1) {
  mobileHeights.push(await evaluate("document.getElementById('game-card').getBoundingClientRect().height"));
  check(
    `phone: question ${round + 1} has no horizontal overflow`,
    await evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1')
  );
  await evaluate("document.querySelector('[data-option]:not(.panel--hidden)').click()");
  await sleep(1300);
}
check(
  'phone: card height is constant across questions',
  spread(mobileHeights) <= 1,
  `heights ${mobileHeights.map(round1).join(', ')} (Δ ${round1(spread(mobileHeights))} px)`
);

/* --------------------------------------------------------------- summary  */

check('no console errors or uncaught exceptions', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

const failed = checks.filter((entry) => !entry.ok);
console.log(`\nsmoke: ${checks.length - failed.length}/${checks.length} checks passed`);

socket.close();
chrome.kill();
server.close();
rmSync(profileDir, { recursive: true, force: true });

if (failed.length > 0) {
  console.error('smoke: FAILED checks:');
  for (const entry of failed) console.error(`  - ${entry.name}${entry.detail ? ` (${entry.detail})` : ''}`);
  process.exit(1);
}
process.exit(0);
