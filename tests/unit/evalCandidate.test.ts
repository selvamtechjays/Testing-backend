// tier: unit
// requires: nothing
import { describe, expect, it } from 'vitest';
import {
  buildCandidate,
  CANDIDATE_ID,
  feedbackUpdateFor,
  formatCandidateLine,
  parseChoice,
} from '../../evals/candidate.js';

const draft = {
  inputText: 'pay rent friday',
  today: '2026-12-02',
  title: 'Pay rent',
  dueDate: '2026-12-04',
  priority: 'low' as const,
  tagIds: ['a'.repeat(24)],
};

describe('buildCandidate (AC-26, DEC-324)', () => {
  it('uses the correction where given and the draft value for a field the user left alone', () => {
    const candidate = buildCandidate(draft, { priority: 'high' });
    expect(candidate.expected).toEqual({
      dueDate: '2026-12-04',
      priority: 'high',
      tagIds: ['a'.repeat(24)],
      possibleDuplicateOf: null,
    });
  });

  it('treats a null corrected date as "no due date" and an empty corrected tag list as no tags', () => {
    const candidate = buildCandidate(draft, { dueDate: null, tagIds: [] });
    expect(candidate.expected.dueDate).toBeNull();
    expect(candidate.expected.tagIds).toEqual([]);
  });

  it('leaves tags and pendingTasks empty for the maintainer, with a placeholder id', () => {
    const candidate = buildCandidate(draft);
    expect(candidate).toMatchObject({
      id: CANDIDATE_ID,
      text: 'pay rent friday',
      today: '2026-12-02',
      tags: [],
      pendingTasks: [],
    });
  });

  it('defaults a draft with no values to no date, medium and no tags', () => {
    const candidate = buildCandidate({ inputText: 'x', today: '2026-12-02' });
    expect(candidate.expected).toEqual({
      dueDate: null,
      priority: 'medium',
      tagIds: [],
      possibleDuplicateOf: null,
    });
  });

  it('prints one JSON line that parses back to the candidate', () => {
    const candidate = buildCandidate(draft);
    const line = formatCandidateLine(candidate);
    expect(line.includes('\n')).toBe(false);
    expect(JSON.parse(line)).toEqual(candidate);
  });
});

describe('the maintainer’s choice (AC-26)', () => {
  it('confirm sets reviewed and addedToGoldenSet, reject sets only reviewed, skip writes nothing', () => {
    expect(feedbackUpdateFor('confirm')).toEqual({ reviewed: true, addedToGoldenSet: true });
    expect(feedbackUpdateFor('reject')).toEqual({ reviewed: true });
    expect(feedbackUpdateFor('skip')).toBeNull();
  });

  it('reads c and r by their first letter and treats anything else as skip', () => {
    expect(parseChoice('c')).toBe('confirm');
    expect(parseChoice(' Confirm ')).toBe('confirm');
    expect(parseChoice('R')).toBe('reject');
    expect(parseChoice('')).toBe('skip');
    expect(parseChoice('x')).toBe('skip');
  });
});
