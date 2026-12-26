import { describe, it, expect } from 'vitest';
import { QUESTIONS, SPOT_MISTAKE_QUESTIONS, WHICH_WORD_QUESTIONS } from './data.js';

const LEVELS = ['easy', 'medium', 'advance'];
const CATEGORIES = ['past', 'present', 'future'];
const byLevel = (lvl) => QUESTIONS.filter((q) => q.level === lvl);
const stripToken = (token) => token.replace(/^[^A-Za-z0-9']+|[^A-Za-z0-9']+$/g, '').toLowerCase();
const countByLevel = (pool) => pool.reduce((acc, q) => ({ ...acc, [q.level]: (acc[q.level] || 0) + 1 }), {});
const hasEveryCategoryPerLevel = (pool) =>
  LEVELS.every((lvl) => CATEGORIES.every((cat) => pool.some((q) => q.level === lvl && q.tenseCategory === cat)));

describe('QUESTIONS data integrity', () => {
  it('has 90 questions total (40 easy / 30 medium / 20 advance)', () => {
    expect(QUESTIONS).toHaveLength(90);
    expect(byLevel('easy')).toHaveLength(40);
    expect(byLevel('medium')).toHaveLength(30);
    expect(byLevel('advance')).toHaveLength(20);
  });

  it('every question has the required shape and valid missing token', () => {
    for (const q of QUESTIONS) {
      expect(typeof q.id).toBe('string');
      expect(typeof q.sentence).toBe('string');
      expect(q.sentence.includes('___')).toBe(true);
      expect(Array.isArray(q.options)).toBe(true);
      expect(q.options).toHaveLength(3);
      expect(q.options.every((o) => typeof o === 'string' && o.trim().length > 0)).toBe(true);
      expect(typeof q.correct).toBe('string');
      expect(LEVELS).toContain(q.level);
      expect(typeof q.explanation).toBe('string');
      expect(q.explanation.length).toBeGreaterThan(10);
      expect(['past', 'present', 'future']).toContain(q.tenseCategory);
    }
  });

  it('correct is always one of the options', () => {
    for (const q of QUESTIONS) {
      expect(q.options).toContain(q.correct);
    }
  });

  it('options are unique within a question', () => {
    for (const q of QUESTIONS) {
      expect(new Set(q.options).size).toBe(q.options.length);
    }
  });

  it('no duplicate sentence within a level', () => {
    for (const lvl of LEVELS) {
      const sentences = byLevel(lvl).map((q) => q.sentence);
      expect(new Set(sentences).size).toBe(sentences.length);
    }
  });
});

describe('SPOT_MISTAKE_QUESTIONS data integrity', () => {
  it('has 30 questions (12 easy / 10 medium / 8 advance)', () => {
    expect(SPOT_MISTAKE_QUESTIONS).toHaveLength(30);
    expect(countByLevel(SPOT_MISTAKE_QUESTIONS)).toEqual({ easy: 12, medium: 10, advance: 8 });
  });

  it('every item has the required shape and valid fields', () => {
    for (const q of SPOT_MISTAKE_QUESTIONS) {
      expect(typeof q.id).toBe('string');
      expect(LEVELS).toContain(q.level);
      expect(['past', 'present', 'future']).toContain(q.tenseCategory);
      expect(typeof q.sentence).toBe('string');
      expect(q.sentence.trim().length).toBeGreaterThan(0);
      expect(typeof q.wrongWord).toBe('string');
      expect(q.wrongWord.trim().length).toBeGreaterThan(0);
      expect(typeof q.correction).toBe('string');
      expect(q.correction.trim().length).toBeGreaterThan(0);
      expect(typeof q.fixedSentence).toBe('string');
      expect(typeof q.explanation).toBe('string');
      expect(q.explanation.length).toBeGreaterThan(10);
    }
  });

  it('wrongWord appears exactly once as a standalone token and differs from the correction', () => {
    for (const q of SPOT_MISTAKE_QUESTIONS) {
      const tokens = q.sentence.split(/\s+/);
      const hits = tokens.filter((token) => stripToken(token) === q.wrongWord.toLowerCase());
      expect(hits).toHaveLength(1);
      expect(q.wrongWord.toLowerCase()).not.toBe(q.correction.toLowerCase());
    }
  });

  it('fixedSentence is exactly the sentence with the wrong token replaced by the correction', () => {
    for (const q of SPOT_MISTAKE_QUESTIONS) {
      const tokens = q.sentence.split(/\s+/);
      const index = tokens.findIndex((token) => stripToken(token) === q.wrongWord.toLowerCase());
      const fixed = [...tokens];
      fixed[index] = q.correction;
      expect(fixed.join(' ')).toBe(q.fixedSentence);
      expect(q.fixedSentence).not.toBe(q.sentence);
    }
  });

  it('keeps unique ids, unique sentences and every tense category in every level', () => {
    expect(new Set(SPOT_MISTAKE_QUESTIONS.map((q) => q.id)).size).toBe(SPOT_MISTAKE_QUESTIONS.length);
    expect(new Set(SPOT_MISTAKE_QUESTIONS.map((q) => q.sentence)).size).toBe(SPOT_MISTAKE_QUESTIONS.length);
    expect(hasEveryCategoryPerLevel(SPOT_MISTAKE_QUESTIONS)).toBe(true);
  });
});

describe('WHICH_WORD_QUESTIONS data integrity', () => {
  it('has 39 questions (15 easy / 13 medium / 11 advance)', () => {
    expect(WHICH_WORD_QUESTIONS).toHaveLength(39);
    expect(countByLevel(WHICH_WORD_QUESTIONS)).toEqual({ easy: 15, medium: 13, advance: 11 });
  });

  it('every item is a two-option duel with a valid correct answer', () => {
    for (const q of WHICH_WORD_QUESTIONS) {
      expect(typeof q.id).toBe('string');
      expect(LEVELS).toContain(q.level);
      expect(['past', 'present', 'future', 'usage']).toContain(q.tenseCategory);
      expect(q.sentence.includes('___')).toBe(true);
      expect(Array.isArray(q.options)).toBe(true);
      expect(q.options).toHaveLength(2);
      expect(new Set(q.options).size).toBe(2);
      expect(q.options.every((option) => typeof option === 'string' && option.trim().length > 0)).toBe(true);
      expect(q.options).toContain(q.correct);
      expect(typeof q.explanation).toBe('string');
      expect(q.explanation.length).toBeGreaterThan(10);
    }
  });

  it('keeps unique ids, unique sentences and every tense category in every level', () => {
    expect(new Set(WHICH_WORD_QUESTIONS.map((q) => q.id)).size).toBe(WHICH_WORD_QUESTIONS.length);
    expect(new Set(WHICH_WORD_QUESTIONS.map((q) => q.sentence)).size).toBe(WHICH_WORD_QUESTIONS.length);
    expect(hasEveryCategoryPerLevel(WHICH_WORD_QUESTIONS)).toBe(true);
  });

  it('adds word-choice (homophone) items in every level, labelled as Word Choice insights', () => {
    for (const lvl of LEVELS) {
      const usage = WHICH_WORD_QUESTIONS.filter((q) => q.level === lvl && q.tenseCategory === 'usage');
      expect(usage.length).toBeGreaterThanOrEqual(3);
      for (const q of usage) {
        expect(q.explanation.startsWith('Word Choice:')).toBe(true);
        expect(q.options).toHaveLength(2);
        expect(q.options).toContain(q.correct);
      }
    }
  });

  it('does not reuse a classic question sentence or an id from another pool', () => {
    const classicSentences = new Set(QUESTIONS.map((q) => q.sentence));
    for (const q of WHICH_WORD_QUESTIONS) {
      expect(classicSentences.has(q.sentence)).toBe(false);
    }
    const allIds = [...QUESTIONS, ...SPOT_MISTAKE_QUESTIONS, ...WHICH_WORD_QUESTIONS].map((q) => q.id);
    expect(new Set(allIds).size).toBe(allIds.length);
  });
});
