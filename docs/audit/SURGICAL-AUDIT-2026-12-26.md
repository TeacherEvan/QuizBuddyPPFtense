# Surgical Audit Report: QuizBuddyPPFtense (2026-12-26)

| Audit Metadata | Specification |
| :--- | :--- |
| **Audit Date** | 2026-12-26 |
| **Audited Scope** | `QuizBuddyPPFtense/` — 7 implementation files (`js/app.js`, `js/state.js`, `js/data.js`, `js/audio.js`, `sw.js`, `css/style.css`, `index.html`), 4 test files, repo docs — 2,823 effective LOC + 158 inline HTML lines |
| **Tech Stack & Runtime** | Vanilla ES Modules (ES2024), no framework, no build step; jsdom + vitest 3.x; PWA service worker; static hosting (Vercel rewrite) |
| **Pre/Post Audit SHA-256** | `a7dd6a1edc5009ce…` / `a7dd6a1edc5009ce…` (VERIFIED ZERO MUTATION) |
| **Deterministic Health Score** | **`82 / 100`** (`D_raw = 21`, `P_test = 5.625`, `M_kill = 62.5%` = 25/40) |
| **Vibe-Debt Risk Level** | **`MODERATE`** |

> **How to read this score.** The formula weights a P1 at −8 and a P3 at −1, so a
> codebase with one deployment-hygiene defect and seven nit-level items lands
> in the mid-80s even though the app itself is in good shape: 45/45 tests green,
> lint clean, prettier clean, zero `innerHTML` sinks, zero console errors, and
> no P0. The single P1 is not a gameplay bug — it is the service worker's
> cache-version discipline, which silently defeats **any** future deploy.

---

## 1. Executive Architecture & Vibe-Debt Triage

QuizBuddyPPFtense is a small, disciplined, framework-free PWA. State lives in
one module singleton (`js/state.js`) with a defensive `safeParse` boundary;
`js/app.js` renders from the persisted state and owns all timers through a
single `pendingAdvanceTimer` handle and an `AbortController` registry. That is
the right architecture for a 90-question quiz. The remaining debt is
concentrated in three places: (1) the service worker is precache-first with a
hard-coded cache name, so shipping new JS/CSS without bumping it leaves
returning learners on the old app forever; (2) `js/app.js` is a 663-LOC God
module whose `setupEvents()` is a 247-LOC, CC-26 block, and whose
module-scope round snapshot (`activeQuestions` / `activeOptionOrder`) has to be
kept in lock-step with `state.currentIndex` by hand; (3) small validation and
documentation gaps (mistake records not checked against their option list,
`loadScores()` leaving stale `bestStreaks` in memory when storage is empty,
missing `prefers-contrast` / `forced-colors` media queries).

| Severity Tier | Count | Deduction Weight | Primary Failure Domains |
| :--- | :--- | :--- | :--- |
| **P0 — Critical (Crash / Data Loss / Security / Leak)** | `0` | `-18 pts ea` | None found. No `innerHTML`/`eval` sinks; storage parse is guarded; links carry `rel="noopener noreferrer"`. |
| **P1 — High (Frame-Budget / Race / Logic Bug)** | `1` | `-8 pts ea` | `sw.js` cache-first precache with static `CACHE_NAME` — unversioned asset change is never picked up by returning clients. |
| **P2 — Medium (God File / Split-Brain State / Debt)** | `2` | `-3 pts ea` | `js/app.js` God module (`setupEvents` 247 LOC); module-scope round snapshot vs `state.currentIndex` split-brain. |
| **P3 — Low (Magic Constants / DX / Portability)** | `7` | `-1 pt ea` | Missing contrast/forced-colors queries; incomplete empty-storage reset; mistake validator gap; duplicated magic numbers; README drift; dead export; redundant focus reset. |

### High-Risk File Telemetry Hotspots

| File Path | Effective LOC | Est. CC / Branch Density | Silent Catches | Primary Debt Signature |
| :--- | :--- | :--- | :--- | :--- |
| `QuizBuddyPPFtense/js/app.js` | 663 | CC 26, density 0.0377 | 0 | God module; `setupEvents()` 247 LOC; render/event/scoring/easter-egg mix; module-scope round snapshot |
| `QuizBuddyPPFtense/js/state.js` | 331 | CC 10+, density — | 0 | Mutable singleton (clean boundary) but incomplete resets and validator gaps |
| `QuizBuddyPPFtense/js/data.js` | 818 | CC 1 | 0 | Data-only God file (90 questions) — acceptable, split per mode when the new pools land |
| `QuizBuddyPPFtense/sw.js` | 68 | — | 0 | Precache-first fetch; static `CACHE_NAME = 'quizbuddy-cache-v3'` |
| `QuizBuddyPPFtense/css/style.css` | 1,322 (raw) | — | — | Compositor-only motion; reserved HUD widths; missing contrast/forced-colors blocks |
| `QuizBuddyPPFtense/index.html` | 158 | — | — | Semantic, ARIA-labelled shell; 3 fixed answer buttons assumption |

---

## 2. The 10-Principal-Engineer Deep Audit

### Lens 1 — Systems Architect

- **[P2-01] `js/app.js` is a God module; `setupEvents()` is a 247-LOC, CC-26 block** — `QuizBuddyPPFtense/js/app.js:L467-L713`
  - **Root Cause Mechanism:** one function wires 14 unrelated listeners (level select, chips, speed run, review, audio, keyboard buffer, footer easter egg, chrono-warp easter egg) and closes over 18 DOM lookups at once. Any new feature is forced into this block, which is how it grew from ~120 LOC.
  - **Deterministic Trigger & Failure Mode:** adding a feature without touching `setupEvents()` leaves the feature unwired (no test asserts wiring); touching it risks aborting the shared `AbortController` or re-querying a stale element.
  - **Surgical Fix Specification:** split into `wireLevelSelect()`, `wireModeSelect()`, `wireSpeedRun()`, `wireMistakeReview()`, `wireSettings()`, `wireKeyboard()` each taking `{signal}`; keep `setupEvents()` as a 15-line composition root.
- **[P2-02] Module-scope round snapshot vs `state.currentIndex` split-brain** — `QuizBuddyPPFtense/js/app.js:L51-L72`, `:L273`, `:L306`
  - **Root Cause Mechanism:** `activeQuestions` / `activeOptionOrder` are parallel arrays in module scope while the cursor lives in `state`; `renderQuestion()` reads `activeOptionOrder[state.currentIndex] || [0,1,2]`, silently falling back to the unshuffled order.
  - **Deterministic Trigger & Failure Mode:** any transition that moves `currentIndex` or switches the pool without calling `buildActiveQuestions()` (the historical stale-instance bug) answers with the wrong question bank or shows options in unshuffled order.
  - **Surgical Fix Specification:** collapse into one module object `activeRound = { questions, optionOrder }` rebuilt only through `prepareRound(pool, level)`; make `renderQuestion` derive nothing from fallbacks.

### Lens 2 — Frame-Budget & Performance

- **N/A — no defect.** Render path is ≤ 3 button writes; `shuffle` is O(n) on ≤40 items; no per-frame loops, no hot-loop allocations. `updateHud()` calls `querySelectorAll('[data-category]')` on a 4-node set per question — negligible. No `setInterval` faster than 1 Hz.
- CSS motion is compositor-only (`transform`/`opacity`) per `css/style.css:L4-L13`; no layout-thrashing transitions found.

### Lens 3 — Mathematical, Physics & Algorithmic

- **N/A — no defect.** Fisher–Yates (`app.js:L42-L49`) is unbiased and injectable (`__setRng`); streak/scoring arithmetic (`state.js:L255-L279`) is integral and clamped; `setProgress` clamps negative/non-finite input; timer floor at 0.

### Lens 4 — Concurrency, Async & Determinism

- **N/A — no defect.** `pendingAdvanceTimer` is cancelled on change-level, reset, speed-run completion, and `__teardown()`; `speedRunInterval` is cleared in `stopSpeedRunTimer()` at the top of `startSpeedRunLoop()` and `setupEvents()`. The tick-to-zero path sets `speedRunActive = false` inside `decrementSpeedRunTimer()` **before** `handleSpeedRunComplete()` runs, so a click racing the tick cannot double-score.

### Lens 5 — Memory & Resource Lifecycle

- **N/A — no defect.** `eventsControllers` aborts every prior controller on re-setup and teardown; `AbortSignal` removes all listeners; audio nodes disconnect via `autoDisconnect()`; no RAF/intervals outside the two tracked handles.

### Lens 6 — Security & Trust-Boundary

- **No defect.** All rendering uses `textContent`; zero `innerHTML`/`insertAdjacentHTML`/`eval` (verified by grep). `localStorage` parse is try/catch-wrapped and schema-validated. Support link is `rel="noopener noreferrer"`. No secrets in repo. *Defence-in-depth note (informational, not counted):* the static host sets no CSP; a `default-src 'self'` meta policy would be a cheap hardening addition if a build step ever appears.

### Lens 7 — Reliability & Fault Tolerance

- **[P1-01] Service worker cache-first precache with a hard-coded cache name defeats every asset deploy** — `QuizBuddyPPFtense/sw.js:L1-L12`, `:L44-L66`
  - **Root Cause Mechanism:** `CACHE_NAME = 'quizbuddy-cache-v3'` and `STATIC_ASSETS` pin HTML/CSS/JS; the `fetch` handler returns `caches.match()` first. Browsers refetch `sw.js` itself but **not** the precached assets; if `sw.js` bytes are unchanged, no `install` runs and the old app shell is served indefinitely.
  - **Deterministic Trigger & Failure Mode:** ship any change to `js/app.js`, `js/state.js` or `css/style.css` without editing `sw.js` → returning users (and installed PWAs) keep the previous build forever while the network shows the new one. A reviewer testing in a fresh incognito window sees the new build and signs it off.
  - **Surgical Fix Specification:** bump `CACHE_NAME` in the same commit as any precached-asset change (v4 for this release), and add a data test that hashes the `STATIC_ASSETS` files and asserts the cache name embeds a matching short hash (or at minimum asserts the version was bumped whenever asset content changes — a comment-anchored manifest digest).
- **[P3-02] `loadScores()` empty-storage branch does not reset `bestStreaks` (nor speed-run fields)** — `QuizBuddyPPFtense/js/state.js:L151-L165`
  - **Root Cause Mechanism:** the `!stored` branch resets scores/progress/level/index/streak/mistakes/prefs but omits `state.bestStreaks`, `state.speedRunActive`, `state.speedRunTimeLeft`, `state.speedRunScore`. Only the module-initial defaults mask this at boot.
  - **Deterministic Trigger & Failure Mode:** call `loadScores()` after storage has been cleared/shrunk (another tab clearing storage, private-mode switch, test order) → best streaks from the previous in-memory session survive a "fresh" profile.
  - **Surgical Fix Specification:** extract `applyDefaults()` that resets **all** keys, and call it from both the `!stored` branch and `resetScores()`.

### Lens 8 — Type Systems, Schema & Contracts

- **[P3-03] Mistake normalizer accepts records whose `correct` is not in `options`** — `QuizBuddyPPFtense/js/state.js:L46-L66`
  - **Root Cause Mechanism:** validation checks `options.length >= 1` and non-empty `correct` independently; it never asserts `options.includes(correct)`.
  - **Deterministic Trigger & Failure Mode:** poisoned/hand-edited `localStorage.mistakes[]` entry → review mode renders a question for which no button can ever compare equal to `question.correct`; the learner can never resolve it and no "correct" button is revealed.
  - **Surgical Fix Specification:** for choice modes require `options.includes(correct)`; for the new spot mode require a unique `wrongWord` token inside `sentence`.
- **[P3-06] Dead value export `saveScores`** — `QuizBuddyPPFtense/js/state.js:L185` (dead_export_sweep: 1 dead value export)
  - **Root Cause Mechanism:** `saveScores` is exported but only called from inside `state.js`.
  - **Surgical Fix Specification:** drop the `export` keyword (keep the function) or delete once unused.

### Lens 9 — Platform, Viewport & Portability

- **[P3-01] No `prefers-contrast: more` or `forced-colors: active` support** — `QuizBuddyPPFtense/css/style.css:L1270-L1322` (plastic-surgery `preflight_visual_lint.py` LOW)
  - **Root Cause Mechanism:** only `prefers-reduced-motion` and a manual `.theme-high-contrast` class exist; the OS-level contrast/forced-colors preference is ignored.
  - **Surgical Fix Specification:** add `@media (prefers-contrast: more)` (raise border/edge alpha, disable translucency) and `@media (forced-colors: active)` (force `ButtonText`/`ButtonFace`, keep the focus ring visible).
- **[P3-07] Redundant focus reset keeps the visual preflight gate red** — `QuizBuddyPPFtense/css/style.css:L196-L198` (scanner HIGH `WCAG_OUTLINE_NONE_WITHOUT_REPLACEMENT`)
  - **Root Cause Mechanism:** `.btn:focus:not(:focus-visible) { outline: none; }` is redundant in modern browsers (UA heuristics already suppress the ring for pointer focus) and is flagged by the static scanner as outline removal without replacement; the global `:focus-visible` ring at `L190-L193` is the actual replacement.
  - **Surgical Fix Specification:** delete the rule (the global ring remains); re-run `preflight_visual_lint.py --fail-on high`.

### Lens 10 — Cognitive Load & AI Maintainability

- **[P3-04] Duplicated magic numbers** — `QuizBuddyPPFtense/js/state.js:L32,L286,L389` (`60`), `QuizBuddyPPFtense/js/app.js:L33` (`1100`), `:L103-L108` (streak tiers)
  - **Surgical Fix Specification:** export `SPEED_RUN_SECONDS = 60` from `state.js`; name `ADVANCE_DELAY_MS` and `STREAK_TIERS` in `app.js` top table.
- **[P3-05] README structure list omits `js/audio.js` / `js/audio.test.js` and the new mode documentation** — `QuizBuddyPPFtense/README.md:L83-L90`
  - **Surgical Fix Specification:** bring the structure and feature table in sync while documenting the new modes (done in this release).

---

## 3. Existing Test Suite Comparison & Mutation Truth Table

- **Test-to-Code File Ratio:** `4 / 7` (0.57) — 45 assertions-carrying tests: `app.test.js` 17, `state.test.js` 19, `data.test.js` 5, `audio.test.js` 4.
- **Estimated Mutation Kill Score ($M_{\text{kill}}$):** **`62.5%`** (`25/40` mental mutants; 45 tests, 9 negative/boundary test cases across 3 files — storage quota, storage SecurityError, poisoned mistake payloads, NaN progress, malformed JSON — 2 mocked surfaces (`Storage.prototype`), 1 unpaired critical module: `sw.js`)

| Implementation Module | Critical Functions / Branches | Paired Test File | Pathologies Detected | Mental Mutants Killed (M1–M4) | High-Priority Missing Assertions |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `js/data.js` | 90-question schema | `data.test.js` | none — strong schema table | 5/5 | mode pools (new), cross-level sentence uniqueness |
| `js/state.js` | `addPoint`, `safeParse`, `loadScores`, `recordMistake`, `startReviewMode` | `state.test.js` | none; boundary tests present | 6/8 | empty-storage full reset (P3-02), `correct ∈ options` (P3-03), new `gameMode` persistence |
| `js/app.js` (render) | `renderQuestion`, `handleAnswer`, `updateHud` | `app.test.js` | Result-Only (text asserts, no class-order assert) | 5/8 | option-count rendering, hidden 3rd button in 2-option mode, keyboard in spot mode |
| `js/app.js` (events) | `setupEvents`, speed run, review, easter eggs | `app.test.js` | Happy-Path Tunnel Vision on mode switching | 4/8 | new mode chip wiring, teardown of new listeners |
| `js/app.js` (timers) | `pendingAdvanceTimer`, `speedRunInterval` | `app.test.js` (fake timers) | none | 3/6 | speed-run restart × mode, completion disables word buttons |
| `js/audio.js` | theme/volume/haptic/playSound | `audio.test.js` | Mock-Mirror (no real AudioContext) | 2/3 | — (acceptable for procedural audio) |
| `sw.js` | precache list, cache name, fetch fallback | **NONE** | Unpaired critical module | 0/1 | cache version matches asset digest (P1-01) |
| `css/style.css` | reduced-motion, contrast, focus | none (static) | — | 0/1 | `preflight_visual_lint.py` gate in `verify` |

### Why Existing Tests Missed Discovered P0/P1 Defects

- **P1-01 (SW staleness):** no test reads `sw.js` at all; jsdom never registers service workers, and a fresh test context always bypasses the SW cache by definition.
- **P3-02 (empty-storage reset):** every test calls `resetScores()` (which resets `bestStreaks`) before `loadScores()`, so the missing reset in the `!stored` branch is masked by test order.
- **P3-03 (misplaced `correct`):** the poisoned-payload test includes `correct: ''` and missing `options`, but never a non-empty `correct` that is absent from `options`.

### Minimal Viable Test Harness (MVTH) Specifications

1. **`data.test.js` (Tier 1):** for each new pool — exact per-level counts, unique ids, `wrongWord` occurs exactly once as a punctuation-stripped token of `sentence`, `fixedSentence` equals the token-replaced sentence, `summarised options.length === 2`, `correct ∈ options`, `sentence.includes('___')`, category coverage per level, no sentence collides with `QUESTIONS`.
2. **`state.test.js` (Tier 1):** `gameMode` defaults to `'classic'`, rejects invalid, round-trips through `saveScores`/`loadScores`, resets on `resetScores`; spot mistake round-trip stores `wrongWord`/`correction`/`fixedSentence`; `loadScores()` with empty storage zeroes `bestStreaks`; `normalizeMistake` rejects `correct ∉ options`.
3. **`app.test.js` (Tier 2, jsdom + fake timers):** mode chips set state; Spot renders one button per word and no visible option buttons; tapping the wrong word shows error feedback and records a mistake; tapping the right word awards a point; Which Word renders exactly 2 visible option buttons and a duel grid class; review mode renders a spot mistake as a word grid; number-key shortcut answers a spot word.
4. **`sw.test.js` (Tier 0, node):** asserts `sw.js` `CACHE_NAME` contains the current short digest of the precached asset set (guards P1-01).

---

## 4. Surgical Refactoring Blueprints (Zero-Mutation Drafts)

### Refactor [R1]: Single round object instead of two parallel module arrays

- **Target Scope:** `QuizBuddyPPFtense/js/app.js:L51-L72`, `:L306`
- **Engineering ROI:** one source of truth for "what is on screen"; removes the silent `|| [0,1,2]` fallback and makes adding two question pools mechanical.

**Current Pattern (Audited Code):**

```js
let activeQuestions = [];
let activeOptionOrder = [];
// ...
const order = activeOptionOrder[state.currentIndex] || [0, 1, 2];
```

**Target Pattern (Surgical Blueprint):**

```js
let activeRound = { questions: [], optionOrder: [] };
const optionOrderFor = (q) => (q.mode === 'spot' ? [] : shuffle(q.options.map((_, i) => i)));
const orderFor = (q, index) => activeRound.optionOrder[index] ?? optionOrderFor(q);
```

### Refactor [R2]: Mode-aware question adapter

- **Target Scope:** `QuizBuddyPPFtense/js/app.js` render layer + new `SPOT_MISTAKE_QUESTIONS` / `WHICH_WORD_QUESTIONS` pools
- **Engineering ROI:** one `renderQuestion()` dispatch by `question.mode` (`classic` | `word` | `spot`); classic and word share the choice renderer with `options.length` buttons; spot renders a word-button grid. Review Mistakes replays each mistake in its original mode.

**Target Pattern (Surgical Blueprint):**

```js
const MODE_POOLS = {
  classic: QUESTIONS.map((q) => ({ ...q, mode: 'classic' })),
  word: WHICH_WORD_QUESTIONS.map((q) => ({ ...q, mode: 'word' })),
  spot: SPOT_MISTAKE_QUESTIONS.map((q) => ({ ...q, mode: 'spot' }))
};
const modeOf = (q) => q.mode || 'classic';
```

---

## 5. Phased Execution Roadmap & Scoped Agent Prompts

1. **Phase 1 — Containment & Safety Lock (`P1`):** bump `sw.js` cache version alongside the feature release; add cache-digest test.
2. **Phase 2 — Feature Delivery (`Spot the Mistake` + `Which Word is Correct`):** new data pools, `gameMode` state, mode chips, mode-aware renderer, spot word-grid with delegated clicks, duel grid for 2-option mode, review-mode replay per mode, styles + contrast/forced-colors/reduced-motion coverage.
3. **Phase 3 — Structural & Hygiene (`P2/P3`):** single `activeRound` object, `applyDefaults()` full reset, mistake validator hardening, magic constants, dead export, README sync, audit fix ledger.

### Copy-Paste Surgical Prompts for Coding Agents

> **Prompt [P1-01] (`sw.js`, `js/sw.test.js`):**
> "Strictly scope edits to `QuizBuddyPPFtense/sw.js` and a new `QuizBuddyPPFtense/js/sw.test.js`. Bump `CACHE_NAME` and add a test asserting the cache name embeds a short digest of the concatenated precached asset contents so any future asset change fails the gate until the cache name is bumped. Do not modify any other files."
>
> **Prompt [P2-01/02] (`js/app.js`):**
> "Scope edits to `QuizBuddyPPFtense/js/app.js`. Replace the two parallel module arrays with one `activeRound` object and split `setupEvents()` into small wiring helpers composed by a 15-line root. Preserve every existing DOM id, data attribute and listener semantics; re-run `npm run verify`."

---

## 6. Remediation Ledger (2026-12-26 feature release)

Recorded after the Spot the Mistake / Which Word? release; verification was a
full local gate run (`npm run verify` — format, lint, 71/71 tests),
`preflight_visual_lint.py --fail-on high --strict` (100/100, 0 defects), and a
Chromium pass at 780 px and 390 px (desktop + emulated phone).

| Finding | Status | Evidence |
| :--- | :--- | :--- |
| **P1-01** SW cache version | **FIXED** | `sw.js` cache name `quizbuddy-cache-v4-b70dc23d`; `js/sw.test.js` recomputes the sha256 digest of every precached asset and fails when it drifts. |
| **P2-01** `setupEvents()` God block | **OPEN (deferred)** | Mode-chip + word-grid wiring added inside the existing block; the 15-line-root split remains queued. |
| **P2-02** Round split-brain | **FIXED** | `app.js` now uses one `activeRound = { questions, optionOrder }`; `optionOrderFor()` replaces the silent `|| [0,1,2]` fallback. |
| **P3-01** Contrast/forced-colors | **FIXED** | `css/style.css` §13 adds `prefers-contrast: more` and `forced-colors: active`; visually emulated in Chromium (backdrop `none`, 2 px panel border). |
| **P3-02** Empty-storage reset | **FIXED** | `applyDefaults()` in `state.js` resets every key, incl. `bestStreaks`, `speedRunActive`, `gameMode`; regression test in `state.test.js`. |
| **P3-03** Mistake validator gap | **FIXED** | `normalizeMistake` now requires `options.includes(correct)` for choice modes and spot-field validation for spot mode; poisoned-payload test added. |
| **P3-04** Magic numbers | **FIXED** | `SPEED_RUN_SECONDS = 60` exported from `state.js`; streak tiers named in `app.js`. |
| **P3-05** README drift | **FIXED** | README documents modes, 150-question split, pool schemas, `audio.js`/`sw.test.js`. |
| **P3-06** Dead `saveScores` export | **FIXED** | `saveScores` is module-private again (dead_export_sweep: 0 dead value exports). |
| **P3-07** Redundant focus reset | **FIXED** | Removed `.btn:focus:not(:focus-visible)`; the global `:focus-visible` ring is the single indicator. |
| **New** HUD lag after answering | **FIXED** | `finalizeAnswer()` calls `updateHud()` so `Score`/`Streak`/mistake badge update in the same frame as the feedback line. |
| **New** Spot / Which Word modes | **SHIPPED** | 30 spot + 30 word items (12/10/8 per pool, every tense category per level); mode chips, mode-aware renderer, 2-option duel grid, word-grid tap targets (44 px), keyboard 1–9, review-mode replay per mode, Speed Run honours the selected mode. |

---

## 7. Follow-up (same day): P2-01 closed, browser gate added

Written after the post-build review question "was this the best you can do?".
The reviewer's two recommendations and both suggestions from §6 are now done.

| Item | Status | Evidence |
| :--- | :--- | :--- |
| **P2-01** `setupEvents()` God block | **FIXED** | `setupEvents()` is a 24-line composition root; 12 `wire*({ signal })` helpers each own one control group (`wireWelcome`, `wireLevelSelect`, `wireFilterChips`, `wireWordGrid`, `wireSpeedRun`, `wireMistakeReview`, `wireSettings`, `wireAnswerButtons`, `wireGameNavigation`, `wireReplay`, `wireEasterEggs`, `wireKeyboard`), with `handleGameHotkey()` and `maybeTriggerSecretCode()` extracted from the keydown listener. Every DOM lookup happens inside the helper (none at module scope) and all helpers share the run's `AbortSignal`. |
| **Rec 2** real-browser smoke test | **SHIPPED** | `scripts/smoke.mjs` — zero npm dependencies: serves the app on 127.0.0.1, drives headless Chromium over CDP (Node 22 global `WebSocket`), 30 checks at 1200×900 and emulated 390×844. Wired as `npm run smoke` and as a CI step in `.github/workflows/ci.yml`. |
| **Suggestion** surface `fixedSentence` | **SHIPPED** | `#fixed-sentence` inside the reserved explanation slot: a Spot answer reveals `✅ <fixedSentence>` and the next question clears it. `app.test.js` asserts reveal and clear. |
| **Suggestion** homophones in Which Word? | **SHIPPED** | 9 `usage`-tagged word-choice items (3 per level — its/it's, your/you're, their/there, to/too, there/their, whose/who's, affect/effect, weather/whether, loose/lose) → Which Word? 39 items (15/13/11). Badge reads `WORD CHOICE`; `state.js` keeps `usage` across reload (`CATEGORY_TAGS`) and refuses it as a Tense Focus filter. |
| **New** SW cache bump helper | **ADDED** | `scripts/bump-sw-cache.mjs` (`npm run sw:bump`) hashes the precached assets exactly as `js/sw.test.js` does and increments `CACHE_NAME`. |
| **New** dead `fixedSentence` data | **FIXED** | Every Spot item already carried a validated `fixedSentence` the UI never rendered. |

**Verification of this follow-up**

- `npm run verify` — format ✓ lint ✓ **74/74 tests** (3 new: Spot fixed-sentence reveal/clear, WORD CHOICE badge walk over the easy pool, `usage` tag across reload + filter rejection).
- `npm run smoke` — **30/30 checks**: card height constant across 6 questions at 1200 px and 4 at 390 px (Δ 0 px, answered state included), no horizontal overflow (document and every element), word chips 44 px on both viewports, Which Word? two-button duel, number-key answer in Spot, service worker registers and `caches.keys()` holds the `CACHE_NAME` read from `sw.js`.
- `sw.js` → `quizbuddy-cache-v6-009cef38` via `npm run sw:bump`.
- Pushed to `main` → Vercel auto-deploy; live URL reloaded and re-checked (3 mode chips, `WORD CHOICE` badge, `v6` cache name).
