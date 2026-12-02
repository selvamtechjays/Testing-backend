// tier: unit
// requires: nothing (validate and index metadata run in memory; no DB, no network)
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AiDraft } from '../../src/models/AiDraft.js';
import { AiFeedback } from '../../src/models/AiFeedback.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const buildDraft = (overrides: Record<string, unknown> = {}) =>
  new AiDraft({
    ownerId: new Types.ObjectId(),
    inputText: 'pay rent friday',
    today: '2026-12-02',
    status: 'ready',
    traceId: 'a'.repeat(32),
    model: 'claude-haiku-5-5',
    attempts: 1,
    contextCounts: { tags: 2, similarTasks: 0 },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
const buildFeedback = (overrides: Record<string, unknown> = {}) =>
  new AiFeedback({
    draftId: new Types.ObjectId(),
    ownerId: new Types.ObjectId(),
    verdict: 'good',
    traceId: 'a'.repeat(32),
    createdAt: NOW,
    ...overrides,
  });

describe('the ai_drafts model (ENT-AI-01, AC-16, AC-31)', () => {
  it('stores in the explicitly named collection with the three indexes', () => {
    expect(AiDraft.collection.name).toBe('ai_drafts');
    const indexes = AiDraft.schema.indexes();
    expect(indexes).toContainEqual([{ ownerId: 1, createdAt: -1 }, expect.anything()]);
    expect(indexes).toContainEqual([{ traceId: 1 }, expect.anything()]);
    expect(indexes).toContainEqual([{ expiresAt: 1 }, { expireAfterSeconds: 0 }]);
  });

  it('accepts a ready draft and defaults the token counts to 0', () => {
    const draft = buildDraft();
    expect(draft.validateSync()).toBeUndefined();
    expect(draft.inputTokens).toBe(0);
    expect(draft.outputTokens).toBe(0);
  });

  it('refuses an unknown status, attempts outside 0-2 and a sentence over 500', () => {
    for (const overrides of [
      { status: 'weird' },
      { attempts: 3 },
      { inputText: 'x'.repeat(501) },
    ]) {
      expect(buildDraft(overrides).validateSync(), JSON.stringify(overrides)).toBeDefined();
    }
  });

  it('allows 0 attempts for a run that made no model call', () => {
    expect(buildDraft({ attempts: 0 }).validateSync()).toBeUndefined();
  });

  it('requires an owner, a trace id and the context counts', () => {
    const error = buildDraft({
      ownerId: undefined,
      traceId: undefined,
      contextCounts: undefined,
    }).validateSync();
    expect(Object.keys(error?.errors ?? {}).sort()).toEqual(
      ['contextCounts', 'ownerId', 'traceId'].sort(),
    );
  });
});

describe('the ai_feedback model (ENT-AI-02, AC-31)', () => {
  it('stores in the named collection with a unique draft index and a review index', () => {
    expect(AiFeedback.collection.name).toBe('ai_feedback');
    const indexes = AiFeedback.schema.indexes();
    expect(indexes).toContainEqual([{ draftId: 1 }, expect.objectContaining({ unique: true })]);
    expect(indexes).toContainEqual([{ reviewed: 1, verdict: 1 }, expect.anything()]);
  });

  it('defaults reviewed and addedToGoldenSet to false and accepts a correction', () => {
    const feedback = buildFeedback({ verdict: 'bad', correct: { title: 'Pay rent' } });
    expect(feedback.validateSync()).toBeUndefined();
    expect(feedback.reviewed).toBe(false);
    expect(feedback.addedToGoldenSet).toBe(false);
  });

  it('refuses a verdict other than good or bad', () => {
    expect(buildFeedback({ verdict: 'meh' }).validateSync()).toBeDefined();
  });
});
