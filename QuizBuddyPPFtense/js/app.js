import { QUESTIONS, SPOT_MISTAKE_QUESTIONS, WHICH_WORD_QUESTIONS } from './data.js';
import { playSound, toggleSound, isSoundEnabled, getSoundTheme, setSoundTheme } from './audio.js';
import {
  addPoint,
  decrementSpeedRunTimer,
  getState,
  incrementIndex,
  loadScores,
  resetCurrentIndexOnly,
  resetIndex,
  resetScores,
  resetStreak,
  setLevel,
  setProgress,
  startSpeedRun,
  stopSpeedRun,
  recordMistake,
  resolveMistake,
  startReviewMode,
  exitReviewMode,
  setCategoryFilter,
  setGameMode,
  toggleHighContrast,
  setSoundTheme as setStoreSoundTheme
} from './state.js';

const LEVEL_LABELS = {
  easy: 'Easy',
  medium: 'Medium',
  advance: 'Advance'
};

// `usage` marks Which Word items that test word choice (their/there, its/it's)
// rather than a tense; the badge says so instead of inventing a tense name.
const CATEGORY_BADGES = {
  present: 'PRESENT TENSE',
  past: 'PAST TENSE',
  future: 'FUTURE TENSE',
  usage: 'WORD CHOICE'
};

const SECRET_CODES = ['tense', '88mph'];
const ADVANCE_DELAY_MS = 1100;
const STREAK_TIER_GOLD = 10;
const STREAK_TIER_VIOLET = 6;
const STREAK_TIER_MINT = 3;

// Every question pool is tagged with the mode it belongs to, so a single
// renderer can dispatch per question — including inside Review Mistakes,
// where classic, word and spot questions can be mixed.
const MODE_POOLS = {
  classic: QUESTIONS.map((question) => ({ ...question, mode: 'classic' })),
  word: WHICH_WORD_QUESTIONS.map((question) => ({ ...question, mode: 'word' })),
  spot: SPOT_MISTAKE_QUESTIONS.map((question) => ({ ...question, mode: 'spot' }))
};

// Fisher–Yates shuffle with injectable rng for deterministic test execution
let rng = Math.random;

export const __setRng = (fn) => {
  rng = fn;
};

const shuffle = (arr) => {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

// One round object instead of two parallel arrays: the questions on screen
// and their per-question option order are always rebuilt together.
let activeRound = { questions: [], optionOrder: [] };

const modeOf = (question) => question?.mode || 'classic';

const normalizeToken = (token) => token.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '').toLowerCase();

/** Option display order for one question. Spot questions have no options. */
const shuffleOptions = (question) => {
  if (modeOf(question) === 'spot' || !Array.isArray(question.options)) return [];
  return shuffle(question.options.map((_, index) => index));
};

const buildActiveQuestions = (level) => {
  const state = getState();
  if (state.reviewMode) {
    const questions = shuffle([...state.mistakes]);
    activeRound = { questions, optionOrder: questions.map(shuffleOptions) };
    return;
  }

  const pool = MODE_POOLS[state.gameMode] || MODE_POOLS.classic;
  let base = pool.filter((question) => question.level === level);
  if (state.activeCategoryFilter && state.activeCategoryFilter !== 'all') {
    const filtered = base.filter((q) => q.tenseCategory === state.activeCategoryFilter);
    if (filtered.length > 0) base = filtered;
  }

  const questions = shuffle(base);
  activeRound = { questions, optionOrder: questions.map(shuffleOptions) };
};

const getQuestionsForCurrentLevel = () => activeRound.questions;

const optionOrderFor = (question, index) => {
  const expected = Array.isArray(question.options) ? question.options.length : 0;
  const order = activeRound.optionOrder[index];
  if (Array.isArray(order) && order.length === expected && expected > 0) return order;
  return Array.from({ length: expected }, (_, i) => i);
};

const pluralize = (count, singular) => `${count} ${singular}${count === 1 ? '' : 's'}`;

let pendingAdvanceTimer = null;
let speedRunInterval = null;
let eventsController = null;
let lastEndedSpeedRun = false;
// Every controller this module instance has ever created. Abort ALL of them on
// teardown: a single leaked controller keeps a stale keydown listener on
// `window`, and a stale instance answers with its own question bank.
const eventsControllers = new Set();
let keyBuffer = '';
let footerClicks = 0;

const cancelPendingAdvance = () => {
  if (pendingAdvanceTimer !== null) {
    window.clearTimeout(pendingAdvanceTimer);
    pendingAdvanceTimer = null;
  }
};

const stopSpeedRunTimer = () => {
  if (speedRunInterval !== null) {
    window.clearInterval(speedRunInterval);
    speedRunInterval = null;
  }
};

const getStreakTier = (streak) => {
  if (streak >= STREAK_TIER_GOLD) return '3';
  if (streak >= STREAK_TIER_VIOLET) return '2';
  if (streak >= STREAK_TIER_MINT) return '1';
  return '0';
};

const updateLeaderboardStats = () => {
  const state = getState();
  const bestEasy = document.getElementById('best-easy');
  const bestMed = document.getElementById('best-medium');
  const bestAdv = document.getElementById('best-advance');
  const reviewMistakesBtn = document.getElementById('review-mistakes-btn');
  const mistakesCount = document.getElementById('mistakes-count');
  const contrastBtn = document.getElementById('contrast-toggle-btn');
  const audioThemeBtn = document.getElementById('audio-theme-btn');

  if (bestEasy) bestEasy.textContent = String(state.bestStreaks.easy || 0);
  if (bestMed) bestMed.textContent = String(state.bestStreaks.medium || 0);
  if (bestAdv) bestAdv.textContent = String(state.bestStreaks.advance || 0);

  if (reviewMistakesBtn && mistakesCount) {
    mistakesCount.textContent = String(state.mistakes.length);
    if (state.mistakes.length > 0) {
      reviewMistakesBtn.classList.remove('panel--hidden');
    } else {
      reviewMistakesBtn.classList.add('panel--hidden');
    }
  }

  const activeCat = state.activeCategoryFilter || 'all';
  document.querySelectorAll('[data-category]').forEach((chip) => {
    chip.classList.toggle('btn--chip-active', chip.dataset.category === activeCat);
  });

  const activeMode = state.gameMode || 'classic';
  document.querySelectorAll('[data-game-mode]').forEach((chip) => {
    chip.classList.toggle('btn--chip-active', chip.dataset.gameMode === activeMode);
  });

  if (contrastBtn) {
    contrastBtn.textContent = state.highContrast ? '👁️ Contrast: High' : '👁️ Contrast: Normal';
  }

  if (audioThemeBtn) {
    audioThemeBtn.textContent = `🎵 Theme: ${getSoundTheme() === '8bit' ? '8-Bit' : 'Neo'}`;
  }

  document.body.classList.toggle('theme-high-contrast', state.highContrast);
};

const updateHud = () => {
  const levelLabelEl = document.getElementById('level-label');
  const questionCounterEl = document.getElementById('question-counter');
  const scoreCounterEl = document.getElementById('score-counter');
  const streakCounterEl = document.getElementById('streak-counter');
  const bestStreakCounterEl = document.getElementById('best-streak-counter');
  const timerCounterEl = document.getElementById('timer-counter');
  const soundToggleBtn = document.getElementById('sound-toggle-btn');
  const gameCard = document.getElementById('game-card');

  const state = getState();
  const questions = getQuestionsForCurrentLevel();
  const displayIndex = Math.min(state.currentIndex + 1, Math.max(1, questions.length));

  if (levelLabelEl) {
    const modeSuffix =
      state.gameMode === 'spot' ? ' · Spot the Mistake' : state.gameMode === 'word' ? ' · Which Word?' : '';
    if (state.reviewMode) {
      levelLabelEl.textContent = 'Mode: Review';
    } else if (state.speedRunActive) {
      levelLabelEl.textContent = `Mode: Speed Run (${LEVEL_LABELS[state.currentLevel]})`;
    } else {
      const catSuffix = state.activeCategoryFilter !== 'all' ? ` [${state.activeCategoryFilter.toUpperCase()}]` : '';
      levelLabelEl.textContent = `Level: ${LEVEL_LABELS[state.currentLevel]}${modeSuffix}${catSuffix}`;
    }
  }

  if (questionCounterEl) {
    questionCounterEl.textContent = state.speedRunActive
      ? `Speed Score: ${state.speedRunScore}`
      : `Question: ${displayIndex}/${questions.length}`;
  }

  if (scoreCounterEl) {
    scoreCounterEl.textContent = state.speedRunActive
      ? `Score: ${state.speedRunScore}`
      : `Score: ${state.scores[state.currentLevel]}`;
  }

  if (streakCounterEl) streakCounterEl.textContent = `Streak: ${state.currentStreak}`;
  if (bestStreakCounterEl) {
    const levelBest = state.bestStreaks[state.currentLevel] || 0;
    bestStreakCounterEl.textContent = `Best Streak: ${levelBest} (Global: ${state.bestStreak})`;
  }

  if (timerCounterEl) {
    if (state.speedRunActive) {
      timerCounterEl.classList.remove('panel--hidden');
      timerCounterEl.textContent = `Time: ${state.speedRunTimeLeft}s`;
    } else {
      timerCounterEl.classList.add('panel--hidden');
    }
  }

  if (soundToggleBtn) {
    soundToggleBtn.textContent = isSoundEnabled() ? '🔊 Audio' : '🔇 Muted';
    soundToggleBtn.classList.toggle('sound--muted', !isSoundEnabled());
  }

  if (gameCard) {
    gameCard.dataset.streakTier = getStreakTier(state.currentStreak);
  }

  updateLeaderboardStats();
};

const clearFeedbackState = () => {
  const gameCard = document.getElementById('game-card');
  const feedbackEl = document.getElementById('feedback');
  const replayBtn = document.getElementById('replay-btn');
  const explContainer = document.getElementById('explanation-container');
  const explText = document.getElementById('explanation-text');
  const fixedSentenceEl = document.getElementById('fixed-sentence');

  gameCard?.classList.remove('game--correct', 'game--incorrect');
  feedbackEl?.classList.remove('feedback--success', 'feedback--error');
  explContainer?.classList.add('panel--hidden');
  // Drop the previous insight so the reserved slot never shows stale text.
  explText?.replaceChildren();
  // The corrected sentence only exists for Spot the Mistake questions.
  fixedSentenceEl?.replaceChildren();
  if (fixedSentenceEl) fixedSentenceEl.hidden = true;
  replayBtn?.classList.add('panel--hidden');
  document.querySelectorAll('[data-option]').forEach((button) => {
    button.classList.remove('btn--is-correct', 'btn--is-wrong', 'btn--is-locked');
  });
};

const disableAllAnswerControls = () => {
  document.querySelectorAll('[data-option], [data-spot-word]').forEach((button) => {
    button.disabled = true;
    button.classList.add('btn--is-locked');
  });
};

const renderSentenceWithBlank = (sentence) => {
  const sentenceEl = document.getElementById('sentence');
  if (sentenceEl) sentenceEl.textContent = sentence;
};

/**
 * Fill the three fixed answer buttons from an ordered option list.
 * A two-option duel (Which Word) hides the third button; a spot question
 * passes an empty list and hides the whole answer row.
 */
const renderChoiceButtons = (options) => {
  const answerButtons = Array.from(document.querySelectorAll('[data-option]'));
  answerButtons.forEach((button, index) => {
    const option = options[index];
    if (option === undefined) {
      button.textContent = '';
      button.dataset.option = '';
      button.disabled = true;
      button.removeAttribute('aria-label');
      button.classList.add('panel--hidden');
      button.classList.add('btn--is-locked');
      return;
    }
    button.classList.remove('panel--hidden', 'btn--is-correct', 'btn--is-wrong', 'btn--is-locked');
    button.textContent = option;
    button.dataset.option = option;
    // The keycap pseudo-element is decorative: keep the accessible name
    // equal to the visible option text.
    button.setAttribute('aria-label', option);
    button.disabled = false;
  });
};

const renderChoiceQuestion = (question, index) => {
  const actionsEl = document.querySelector('.game__actions');
  const wordsEl = document.getElementById('spot-words');
  const order = optionOrderFor(question, index);
  const options = order.map((optionIndex) => question.options?.[optionIndex]).filter((option) => option !== undefined);

  wordsEl?.classList.add('panel--hidden');
  wordsEl?.replaceChildren();
  actionsEl?.classList.remove('panel--hidden');
  actionsEl?.classList.toggle('game__actions--duel', options.length === 2);
  actionsEl?.setAttribute(
    'aria-label',
    options.length === 2
      ? 'Select the correct word from the two options below'
      : 'Select the missing word from the options below'
  );

  renderSentenceWithBlank(question.sentence);
  renderChoiceButtons(options);
};

const renderSpotQuestion = (question) => {
  const sentenceEl = document.getElementById('sentence');
  const actionsEl = document.querySelector('.game__actions');
  const wordsEl = document.getElementById('spot-words');

  actionsEl?.classList.add('panel--hidden');
  actionsEl?.classList.remove('game__actions--duel');
  renderChoiceButtons([]);

  if (sentenceEl) sentenceEl.textContent = 'Tap the word that makes this sentence wrong.';
  if (!wordsEl) return;

  wordsEl.replaceChildren();
  question.sentence.split(/\s+/).forEach((token, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--word';
    button.dataset.spotWord = String(index);
    button.textContent = token;
    button.setAttribute('aria-label', `Word ${index + 1}: ${token}`);
    wordsEl.append(button);
  });
  wordsEl.classList.remove('panel--hidden');
};

const handleSpeedRunComplete = () => {
  cancelPendingAdvance();
  stopSpeedRunTimer();
  const finalScore = stopSpeedRun();
  lastEndedSpeedRun = true;
  playSound('milestone');

  const sentenceEl = document.getElementById('sentence');
  const feedbackEl = document.getElementById('feedback');
  const replayBtn = document.getElementById('replay-btn');

  if (sentenceEl) sentenceEl.textContent = '⏱️ Time is UP! Speed Run Complete!';
  if (feedbackEl) {
    feedbackEl.textContent = `Spectacular sprint! Final Speed Run Score: ${finalScore} points.`;
    feedbackEl.classList.add('feedback--success');
  }
  disableAllAnswerControls();
  replayBtn?.classList.remove('panel--hidden');
  updateHud();
};

const renderQuestion = () => {
  clearFeedbackState();

  const sentenceEl = document.getElementById('sentence');
  const feedbackEl = document.getElementById('feedback');
  const replayBtn = document.getElementById('replay-btn');
  const changeLevelBtn = document.getElementById('change-level-btn');
  const tenseBadge = document.getElementById('tense-badge');
  const keyboardHint = document.getElementById('keyboard-hint');

  const state = getState();
  const questions = getQuestionsForCurrentLevel();
  const question = questions[state.currentIndex];

  if (!question) {
    if (state.speedRunActive) {
      buildActiveQuestions(state.currentLevel);
      resetCurrentIndexOnly();
      renderQuestion();
      return;
    }
    playSound('milestone');
    if (sentenceEl) {
      sentenceEl.textContent = state.reviewMode
        ? '🎉 Excellent work! All recorded mistakes have been reviewed!'
        : `Great work! You completed the ${LEVEL_LABELS[state.currentLevel]} level.`;
    }
    if (feedbackEl) feedbackEl.textContent = 'Practice again or pick another level to keep going.';
    disableAllAnswerControls();
    replayBtn?.classList.remove('panel--hidden');
    changeLevelBtn?.focus();
    updateHud();
    return;
  }

  if (tenseBadge) {
    tenseBadge.textContent = CATEGORY_BADGES[question.tenseCategory] || 'TENSE';
  }
  if (keyboardHint) {
    keyboardHint.textContent =
      modeOf(question) === 'spot'
        ? 'Keys: 1–9 or tap a word'
        : modeOf(question) === 'word'
          ? 'Keys: 1, 2 or A, B'
          : 'Keys: 1, 2, 3 or A, B, C';
  }

  if (feedbackEl) feedbackEl.textContent = '';

  if (modeOf(question) === 'spot') {
    renderSpotQuestion(question);
  } else {
    renderChoiceQuestion(question, state.currentIndex);
  }

  updateHud();
};

/** Move focus to the first live control of whatever mode is on screen. */
const focusFirstControl = () => {
  const spotWord = document.querySelector('[data-spot-word]');
  if (spotWord && !spotWord.disabled) {
    spotWord.focus();
    return;
  }
  const choice = Array.from(document.querySelectorAll('[data-option]')).find(
    (button) => !button.disabled && !button.classList.contains('panel--hidden')
  );
  (choice || document.getElementById('change-level-btn'))?.focus();
};

const showGame = () => {
  const levelSelect = document.getElementById('level-select');
  const game = document.getElementById('game');

  levelSelect?.classList.add('panel--hidden');
  game?.classList.remove('panel--hidden');
  renderQuestion();
  focusFirstControl();
};

const showLevelSelect = () => {
  stopSpeedRunTimer();
  stopSpeedRun();
  exitReviewMode();
  const levelSelect = document.getElementById('level-select');
  const game = document.getElementById('game');

  game?.classList.add('panel--hidden');
  levelSelect?.classList.remove('panel--hidden');
  updateLeaderboardStats();
};

const checkMilestoneEasterEgg = (streak, score) => {
  if (streak === 10) {
    playSound('milestone');
    return ' 🌌 [10-Streak Master!]';
  }
  if (streak === 7) {
    playSound('milestone');
    return ' ⏳ [7-Streak Achieved!]';
  }
  if (score === 42) {
    playSound('milestone');
    return ' ✨ [42 is the Answer!]';
  }
  return '';
};

/**
 * Shared scoring + feedback + advance path for every game mode.
 * The caller has already disabled its controls, cleared feedback and
 * revealed the answer; this applies the reward or penalty and schedules
 * the next question.
 */
const finalizeAnswer = ({ question, isCorrect, correctMessage, wrongMessage }) => {
  const gameCard = document.getElementById('game-card');
  const feedbackEl = document.getElementById('feedback');
  const state = getState();
  const questions = getQuestionsForCurrentLevel();

  if (isCorrect) {
    playSound('correct');
    const reward = addPoint();
    gameCard?.classList.add('game--correct');
    feedbackEl?.classList.add('feedback--success');
    // Compact detail string: every modifier still lands, but the line stays
    // short enough to fit the reserved feedback box on narrow screens.
    const details = [`${pluralize(reward.earned, 'point')}`];
    if (reward.bonus) details.push('1 bonus');
    if (reward.multiplier > 1) details.push(`${reward.multiplier}x multiplier`);
    const milestoneEgg = checkMilestoneEasterEgg(reward.streak, getState().scores[state.currentLevel]);
    if (feedbackEl) {
      feedbackEl.textContent = `${correctMessage} (${details.join(', ')}) Streak ${reward.streak}.${milestoneEgg}`;
    }
    if (state.reviewMode) {
      resolveMistake(question.sentence, modeOf(question));
    }
  } else {
    playSound('incorrect');
    resetStreak();
    recordMistake(question);
    gameCard?.classList.add('game--incorrect');
    feedbackEl?.classList.add('feedback--error');
    if (feedbackEl) feedbackEl.textContent = wrongMessage;
  }

  if (!state.speedRunActive && !state.reviewMode) {
    const nextIndex = state.currentIndex + 1;
    const progressToSave = nextIndex >= questions.length ? 0 : nextIndex;
    setProgress(state.currentLevel, progressToSave);
  }

  // Reflect the score/streak immediately, not only when the next question
  // renders a second later.
  updateHud();

  pendingAdvanceTimer = window.setTimeout(() => {
    pendingAdvanceTimer = null;
    incrementIndex();
    renderQuestion();
  }, ADVANCE_DELAY_MS);
};

const handleAnswer = (selectedOption) => {
  playSound('click');
  const answerButtons = Array.from(document.querySelectorAll('[data-option]'));
  const gameCard = document.getElementById('game-card');
  const explContainer = document.getElementById('explanation-container');
  const explText = document.getElementById('explanation-text');

  const state = getState();
  const questions = getQuestionsForCurrentLevel();
  const question = questions[state.currentIndex];

  answerButtons.forEach((button) => {
    button.disabled = true;
  });

  if (!question || modeOf(question) === 'spot') {
    return;
  }

  cancelPendingAdvance();
  clearFeedbackState();
  if (gameCard) void gameCard.offsetWidth;

  if (question.explanation && explContainer && explText) {
    // Reveal the slot first so the live region announces the new insight.
    explContainer.classList.remove('panel--hidden');
    explText.textContent = `💡 Grammar Insight: ${question.explanation}`;
  }

  const isCorrect = selectedOption === question.correct;
  answerButtons.forEach((button) => {
    if (button.classList.contains('panel--hidden')) return;
    if (button.dataset.option === question.correct) {
      button.classList.add('btn--is-correct');
    } else if (!isCorrect && button.dataset.option === selectedOption) {
      button.classList.add('btn--is-wrong');
    }
  });

  const isWordMode = modeOf(question) === 'word';
  const correctMessage = isWordMode
    ? `Correct! "${question.correct}" is the right word.`
    : `Correct! "${question.correct}" fits the sentence.`;
  const wrongMessage = isWordMode
    ? `Not quite. The right word is "${question.correct}".`
    : `Not quite. The correct missing word is "${question.correct}".`;

  finalizeAnswer({ question, isCorrect, correctMessage, wrongMessage });
};

const handleSpotAnswer = (wordIndex) => {
  playSound('click');
  const state = getState();
  const questions = getQuestionsForCurrentLevel();
  const question = questions[state.currentIndex];
  if (!question || modeOf(question) !== 'spot') return;

  const wordButtons = Array.from(document.querySelectorAll('[data-spot-word]'));
  if (wordButtons.length === 0 || wordButtons.some((button) => button.disabled)) return;

  const gameCard = document.getElementById('game-card');
  const explContainer = document.getElementById('explanation-container');
  const explText = document.getElementById('explanation-text');

  const tokens = question.sentence.split(/\s+/);
  const wrongIndex = tokens.findIndex((token) => normalizeToken(token) === String(question.wrongWord).toLowerCase());

  cancelPendingAdvance();
  wordButtons.forEach((button) => {
    button.disabled = true;
  });
  clearFeedbackState();
  if (gameCard) void gameCard.offsetWidth;

  if (explContainer && explText) {
    explContainer.classList.remove('panel--hidden');
    explText.textContent = `💡 Fix: “${question.wrongWord}” → “${question.correction}”. ${question.explanation}`;
  }
  // Show the whole corrected sentence, not just the swapped word.
  const fixedSentenceEl = document.getElementById('fixed-sentence');
  if (fixedSentenceEl && question.fixedSentence) {
    fixedSentenceEl.textContent = `✅ ${question.fixedSentence}`;
    fixedSentenceEl.hidden = false;
  }

  const isCorrect = wordIndex === wrongIndex;
  wordButtons.forEach((button, index) => {
    if (index === wrongIndex) {
      button.classList.add('btn--is-correct');
    } else if (!isCorrect && index === wordIndex) {
      button.classList.add('btn--is-wrong');
    }
  });

  finalizeAnswer({
    question,
    isCorrect,
    correctMessage: `Correct! "${question.wrongWord}" should be "${question.correction}".`,
    wrongMessage: `Not quite. The mistake is "${question.wrongWord}" — it should be "${question.correction}".`
  });
};

const startSpeedRunLoop = () => {
  stopSpeedRunTimer();
  startSpeedRun();
  buildActiveQuestions(getState().currentLevel);
  showGame();
  updateHud();

  speedRunInterval = window.setInterval(() => {
    const timeLeft = decrementSpeedRunTimer();
    if (timeLeft <= 5 && timeLeft > 0) {
      playSound('countdown');
    }
    updateHud();
    if (timeLeft <= 0) {
      handleSpeedRunComplete();
    }
  }, 1000);
};

/* --------------------------------------------------------------------------
   Event wiring. `setupEvents()` is a composition root only; each helper owns
   one control group and shares the run's AbortSignal so teardown stays a
   single abort. Never query DOM nodes at module scope — every lookup happens
   inside the helper, after the document exists.
   -------------------------------------------------------------------------- */

const byId = (id) => document.getElementById(id);

const on = (target, type, handler, signal) => {
  target?.addEventListener(type, handler, { signal });
};

const firstLevelButton = () => document.querySelector('[data-level]');

const wireWelcome = ({ signal }) => {
  const welcomeModal = byId('welcome-modal');
  on(
    byId('start-btn'),
    'click',
    () => {
      playSound('click');
      welcomeModal?.classList.remove('modal--visible');
      welcomeModal?.setAttribute('inert', '');
      welcomeModal?.setAttribute('aria-hidden', 'true');
      byId('level-select')?.classList.remove('panel--hidden');
      updateLeaderboardStats();
      firstLevelButton()?.focus();
    },
    signal
  );
};

const wireLevelSelect = ({ signal }) => {
  document.querySelectorAll('[data-level]').forEach((button) => {
    on(
      button,
      'click',
      () => {
        playSound('click');
        const level = button.dataset.level;
        setLevel(level);
        buildActiveQuestions(level);
        showGame();
      },
      signal
    );
  });
};

/** Tense Focus chips + game-mode chips both live on the level select. */
const wireFilterChips = ({ signal }) => {
  document.querySelectorAll('[data-category]').forEach((chip) => {
    on(
      chip,
      'click',
      () => {
        playSound('click');
        setCategoryFilter(chip.dataset.category);
        updateLeaderboardStats();
      },
      signal
    );
  });

  document.querySelectorAll('[data-game-mode]').forEach((chip) => {
    on(
      chip,
      'click',
      () => {
        playSound('click');
        setGameMode(chip.dataset.gameMode);
        updateLeaderboardStats();
      },
      signal
    );
  });
};

const wireWordGrid = ({ signal }) => {
  const spotWords = byId('spot-words');
  // Word buttons are rebuilt on every Spot question, so answers are
  // delegated from the stable grid container instead of bound per button.
  on(
    spotWords,
    'click',
    (event) => {
      const button = event.target?.closest?.('[data-spot-word]');
      if (!button || !spotWords.contains(button)) return;
      handleSpotAnswer(Number(button.dataset.spotWord));
    },
    signal
  );
};

const wireSpeedRun = ({ signal }) => {
  on(
    byId('speedrun-btn'),
    'click',
    () => {
      playSound('click');
      startSpeedRunLoop();
    },
    signal
  );
};

const wireMistakeReview = ({ signal }) => {
  on(
    byId('review-mistakes-btn'),
    'click',
    () => {
      playSound('click');
      if (startReviewMode()) {
        buildActiveQuestions(getState().currentLevel);
        showGame();
      }
    },
    signal
  );
};

/** Contrast, audio theme, sound mute and the score reset. */
const wireSettings = ({ signal }) => {
  on(
    byId('contrast-toggle-btn'),
    'click',
    () => {
      playSound('click');
      toggleHighContrast();
      updateLeaderboardStats();
    },
    signal
  );

  on(
    byId('audio-theme-btn'),
    'click',
    () => {
      playSound('click');
      const newTheme = getSoundTheme() === 'neo' ? '8bit' : 'neo';
      setSoundTheme(newTheme);
      setStoreSoundTheme(newTheme);
      playSound('milestone');
      updateLeaderboardStats();
    },
    signal
  );

  on(
    byId('sound-toggle-btn'),
    'click',
    () => {
      toggleSound();
      playSound('click');
      updateHud();
    },
    signal
  );

  on(
    byId('reset-scores-btn'),
    'click',
    () => {
      playSound('click');
      cancelPendingAdvance();
      stopSpeedRunTimer();
      const level = getState().currentLevel;
      resetScores();
      buildActiveQuestions(level);
      renderQuestion();
      const feedbackEl = byId('feedback');
      if (feedbackEl) {
        feedbackEl.textContent = 'Scores have been reset.';
        feedbackEl.classList.remove('feedback--error');
        feedbackEl.classList.add('feedback--success');
      }
    },
    signal
  );
};

const wireAnswerButtons = ({ signal }) => {
  document.querySelectorAll('[data-option]').forEach((button) => {
    on(button, 'click', () => handleAnswer(button.dataset.option), signal);
  });
};

const wireGameNavigation = ({ signal }) => {
  on(
    byId('change-level-btn'),
    'click',
    () => {
      playSound('click');
      cancelPendingAdvance();
      stopSpeedRunTimer();
      stopSpeedRun();
      if (getState().speedRunActive || getState().reviewMode) {
        resetCurrentIndexOnly();
      } else {
        resetIndex();
      }
      showLevelSelect();
      const feedbackEl = byId('feedback');
      if (feedbackEl) feedbackEl.textContent = '';
      firstLevelButton()?.focus();
    },
    signal
  );
};

const wireReplay = ({ signal }) => {
  on(
    byId('replay-btn'),
    'click',
    () => {
      playSound('click');
      cancelPendingAdvance();
      if (getState().speedRunActive || lastEndedSpeedRun) {
        lastEndedSpeedRun = false;
        startSpeedRunLoop();
      } else if (getState().reviewMode) {
        if (startReviewMode()) {
          buildActiveQuestions(getState().currentLevel);
          showGame();
        } else {
          showLevelSelect();
        }
      } else {
        const level = getState().currentLevel;
        setLevel(level);
        buildActiveQuestions(level);
        showGame();
      }
    },
    signal
  );
};

/** Hidden toys: 5 footer clicks, and the typed "tense" / "88mph" codes. */
const wireEasterEggs = ({ signal }) => {
  const footer = document.querySelector('.modal__footer');
  on(
    footer,
    'click',
    () => {
      footerClicks += 1;
      playSound('click');
      if (footerClicks >= 5) {
        playSound('milestone');
        footer.textContent = "🍎 Teacher Evan's Honor Roll: 'Time flies like an arrow; fruit flies like a banana!'";
        document.body.classList.add('easter--scholar');
      }
    },
    signal
  );
};

const maybeTriggerSecretCode = (key) => {
  if (typeof key !== 'string' || key.length !== 1) return;
  keyBuffer = (keyBuffer + key.toLowerCase()).slice(-8);
  if (!SECRET_CODES.some((code) => keyBuffer.endsWith(code))) return;
  keyBuffer = '';
  playSound('warp');
  document.body.classList.add('easter--chrono-warp');
  const currentFeedback = byId('feedback');
  if (currentFeedback) {
    currentFeedback.textContent = '⚡ 1.21 GIGAWATTS! Past, Present & Future timelines synchronized!';
  }
};

/**
 * Answer hotkeys for whichever surface is on screen: 1–9 picks a Spot word,
 * 1–3 / A–C picks a choice answer. Returns true when the key was consumed.
 */
const handleGameHotkey = (event) => {
  const game = byId('game');
  if (!game || game.classList.contains('panel--hidden')) return false;

  const key = typeof event.key === 'string' ? event.key : '';

  const spotButtons = Array.from(document.querySelectorAll('[data-spot-word]'));
  if (spotButtons.length > 0) {
    if (!/^[1-9]$/.test(key)) return false;
    const idx = parseInt(key, 10) - 1;
    if (!spotButtons[idx] || spotButtons[idx].disabled) return false;
    event.preventDefault();
    handleSpotAnswer(idx);
    return true;
  }

  const buttons = Array.from(document.querySelectorAll('[data-option]')).filter(
    (button) => !button.classList.contains('panel--hidden')
  );
  const letterIdx = { a: 0, b: 1, c: 2 }[key.toLowerCase()];
  const isNumber = ['1', '2', '3'].includes(key);
  if (!isNumber && letterIdx === undefined) return false;
  const idx = isNumber ? parseInt(key, 10) - 1 : letterIdx;
  if (!buttons[idx] || buttons[idx].disabled) return false;
  event.preventDefault();
  handleAnswer(buttons[idx].dataset.option);
  return true;
};

const wireKeyboard = ({ signal }) => {
  window.addEventListener(
    'keydown',
    (event) => {
      if (handleGameHotkey(event)) return;
      maybeTriggerSecretCode(event.key);
    },
    { signal }
  );
};

const setupEvents = () => {
  eventsControllers.forEach((controller) => controller.abort());
  eventsControllers.clear();
  stopSpeedRunTimer();
  const Controller = (typeof window !== 'undefined' && window.AbortController) || AbortController;
  eventsController = new Controller();
  eventsControllers.add(eventsController);
  const { signal } = eventsController;
  keyBuffer = '';
  footerClicks = 0;

  wireWelcome({ signal });
  wireLevelSelect({ signal });
  wireFilterChips({ signal });
  wireWordGrid({ signal });
  wireSpeedRun({ signal });
  wireMistakeReview({ signal });
  wireSettings({ signal });
  wireAnswerButtons({ signal });
  wireGameNavigation({ signal });
  wireReplay({ signal });
  wireEasterEggs({ signal });
  wireKeyboard({ signal });
};

export const init = () => {
  loadScores();
  const st = getState();
  setSoundTheme(st.soundTheme);
  setupEvents();
  updateHud();
  const state = getState();
  const welcomeModal = document.getElementById('welcome-modal');
  if (state.currentIndex > 0) {
    buildActiveQuestions(state.currentLevel);
    if (state.currentIndex < activeRound.questions.length) {
      welcomeModal?.classList.remove('modal--visible');
      welcomeModal?.setAttribute('inert', '');
      welcomeModal?.setAttribute('aria-hidden', 'true');
      showGame();
      return;
    }
    resetIndex();
  }
  if (welcomeModal && !welcomeModal.classList.contains('modal--visible')) {
    welcomeModal.setAttribute('inert', '');
    welcomeModal.setAttribute('aria-hidden', 'true');
  }
};

/**
 * Test-support hook: fully detach this module instance.
 *
 * Every test re-imports app.js, which leaves the previous instance's
 * window listeners (and its pending advance timer) attached to the shared
 * document. A stale instance would then answer the current question with
 * its own question bank, which made the keyboard-shortcut test flaky.
 * `__teardown()` guarantees a clean slate between test cases.
 */
export const __teardown = () => {
  cancelPendingAdvance();
  stopSpeedRunTimer();
  eventsControllers.forEach((controller) => controller.abort());
  eventsControllers.clear();
  eventsController = null;
  document.removeEventListener('DOMContentLoaded', init);
};

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}
