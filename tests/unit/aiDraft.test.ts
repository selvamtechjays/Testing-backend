// tier: unit
// requires: nothing
import { describe, expect, it } from 'vitest';
import {
  AI_MESSAGES,
  createConfirmBodySchema,
  createFeedbackBodySchema,
  createModelDraftSchema,
  DRAFT_JSON_SCHEMA,
  quickAddBodySchema,
  refineAgainstContext,
  type ModelDraft,
} from '../../src/lib/aiDraft.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const TAG_A = 'a'.repeat(24);
const TAG_B = 'b'.repeat(24);
const TASK_X = 'c'.repeat(24);

describe('quickAddBodySchema (AC-1, AC-7)', () => {
  it('trims the sentence and accepts exactly 500 characters', () => {
    expect(quickAddBodySchema.parse({ text: '  buy milk  ', today: '2026-12-02' }).text).toBe(
      'buy milk',
    );
    const atLimit = quickAddBodySchema.safeParse({ text: 'x'.repeat(500), today: '2026-12-02' });
    expect(atLimit.success).toBe(true);
  });

  it('refuses empty, whitespace-only, 501 characters and a missing sentence with one message', () => {
    for (const text of ['', '   ', 'x'.repeat(501), undefined]) {
      const result = quickAddBodySchema.safeParse({ text, today: '2026-12-02' });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(AI_MESSAGES.text);
    }
  });

  it('refuses a today that is not a real calendar date', () => {
    for (const today of ['2026-02-30', 'tomorrow', '2026-2-3', undefined]) {
      const result = quickAddBodySchema.safeParse({ text: 'x', today });
      expect(result.error?.issues[0]?.message).toBe(AI_MESSAGES.today);
    }
  });
});

describe('createModelDraftSchema (AC-2, AC-3, AC-4, AC-6, AC-27)', () => {
  const schema = createModelDraftSchema(NOW);

  it('fills the defaults: no date, medium priority, no tags, no duplicate', () => {
    expect(schema.parse({ title: 'Pay rent' })).toEqual({
      title: 'Pay rent',
      dueDate: null,
      priority: 'medium',
      tagIds: [],
      possibleDuplicateOf: null,
    });
  });

  it('strips unknown keys so the model cannot add fields', () => {
    const parsed = schema.parse({ title: 'x', status: 'completed', ownerId: 'z' });
    expect(parsed).not.toHaveProperty('status');
    expect(parsed).not.toHaveProperty('ownerId');
  });

  it.each([
    ['empty title', { title: '  ' }],
    ['title over 200', { title: 'x'.repeat(201) }],
    ['impossible date', { title: 'x', dueDate: '2026-02-30' }],
    ['date too far ahead', { title: 'x', dueDate: '2040-01-01' }],
    ['unknown priority', { title: 'x', priority: 'urgent' }],
    ['malformed tag id', { title: 'x', tagIds: ['nope'] }],
    ['six tags', { title: 'x', tagIds: ['1', '2', '3', '4', '5', '6'].map((c) => c.repeat(24)) }],
    ['malformed duplicate id', { title: 'x', possibleDuplicateOf: 'abc' }],
  ])('refuses %s', (_name, input) => {
    expect(schema.safeParse(input).success).toBe(false);
  });
});

describe('refineAgainstContext (AC-6, AC-29)', () => {
  const context = { tagIds: new Set([TAG_A]), similarTaskIds: new Set([TASK_X]) };
  const draft: ModelDraft = {
    title: 'x',
    dueDate: null,
    priority: 'medium',
    tagIds: [TAG_A],
    possibleDuplicateOf: TASK_X,
  };

  it('accepts ids that were given', () => {
    expect(refineAgainstContext(draft, context)).toEqual({ ok: true, draft });
  });

  it('rejects a tag id that was not given and names it', () => {
    const result = refineAgainstContext({ ...draft, tagIds: [TAG_A, TAG_B] }, context);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors.join()).toContain(TAG_B);
  });

  it('compares tag ids ignoring case, as it does for the duplicate id', () => {
    const upper = { ...draft, tagIds: [TAG_A.toUpperCase()] };
    expect(refineAgainstContext(upper, context).ok).toBe(true);
  });

  it('rejects a duplicate id that was not given, and accepts null', () => {
    expect(refineAgainstContext({ ...draft, possibleDuplicateOf: TAG_B }, context).ok).toBe(false);
    expect(refineAgainstContext({ ...draft, possibleDuplicateOf: null }, context).ok).toBe(true);
  });
});

describe('createConfirmBodySchema and createFeedbackBodySchema (AC-10, AC-14)', () => {
  it('accepts no edits and partial edits, and refuses an invalid edit', () => {
    const schema = createConfirmBodySchema(NOW);
    expect(schema.safeParse({}).success).toBe(true);
    expect(schema.parse({ edits: { priority: 'high' } }).edits).toEqual({ priority: 'high' });
    expect(schema.safeParse({ edits: { title: '' } }).success).toBe(false);
    expect(schema.safeParse({ edits: { dueDate: '2040-01-01' } }).success).toBe(false);
    expect(schema.parse({ edits: { dueDate: null } }).edits?.dueDate).toBeNull();
  });

  it('feedback needs a good or bad verdict and validates the correction with the same rules', () => {
    const schema = createFeedbackBodySchema(NOW);
    expect(schema.safeParse({ verdict: 'good' }).success).toBe(true);
    expect(schema.safeParse({ verdict: 'meh' }).error?.issues[0]?.message).toBe(
      AI_MESSAGES.verdict,
    );
    expect(schema.safeParse({ verdict: 'bad', correct: { priority: 'x' } }).success).toBe(false);
    const withCorrection = schema.safeParse({
      verdict: 'bad',
      correct: { title: 'Right', tagIds: [TAG_A] },
    });
    expect(withCorrection.success).toBe(true);
  });
});

describe('DRAFT_JSON_SCHEMA', () => {
  it('requires every draft field and forbids extras', () => {
    expect(DRAFT_JSON_SCHEMA.required).toEqual([
      'title',
      'dueDate',
      'priority',
      'tagIds',
      'possibleDuplicateOf',
    ]);
    expect(DRAFT_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});
