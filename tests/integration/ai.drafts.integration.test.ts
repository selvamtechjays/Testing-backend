// tier: integration
// requires: mongodb-memory-server (in-process, started by tests/integration/globalSetup.ts)
import mongoose from 'mongoose';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AiDraft } from '../../src/models/AiDraft.js';
import { AiFeedback } from '../../src/models/AiFeedback.js';
import { Session } from '../../src/models/Session.js';
import { Tag } from '../../src/models/Tag.js';
import { Task } from '../../src/models/Task.js';
import { User } from '../../src/models/User.js';
import {
  aiValidationSchema,
  conflictSchema,
  draftNotFoundSchema,
  draftReadSchema,
  draftSuccessSchema,
  feedbackSuccessSchema,
} from '../support/aiSchemas.js';
import { buildDraftRow, buildTagRow, type DraftRowOverrides } from '../support/builders.js';
import { expectMatchesSchema } from '../support/contract.js';
import { createTestApp } from '../support/createTestApp.js';
import { SIGN_IN_TIME, signInAs, type TestUser } from '../support/signIn.js';
import { createTaskSuccessSchema, createTaskValidationSchema } from '../support/taskSchemas.js';

const NOW = new Date(SIGN_IN_TIME.getTime() + 60_000);
const app = () => createTestApp({ clock: () => NOW });
const GHOST = 'a'.repeat(24);

const insertDraft = async (user: TestUser, overrides: Partial<DraftRowOverrides> = {}) =>
  (await AiDraft.create(buildDraftRow(user.id, overrides))).id as string;

const post = (user: TestUser, path: string, body: object = {}) =>
  request(app()).post(path).set('Cookie', user.cookie).send(body);
const confirm = (user: TestUser, id: string, body: object = {}) =>
  post(user, `/api/ai/drafts/${id}/confirm`, body);
const discard = (user: TestUser, id: string) => post(user, `/api/ai/drafts/${id}/discard`);
const feedback = (user: TestUser, id: string, body: object) =>
  post(user, `/api/ai/drafts/${id}/feedback`, body);
const read = (user: TestUser, id: string) =>
  request(app()).get(`/api/ai/drafts/${id}`).set('Cookie', user.cookie);
const statusOf = async (id: string) => (await AiDraft.findById(id).lean())?.status;

beforeAll(async () => {
  await Promise.all([
    User.init(),
    Session.init(),
    Task.init(),
    Tag.init(),
    AiDraft.init(),
    AiFeedback.init(),
  ]);
});

describe('POST /api/ai/drafts/:id/confirm (EP-AI-02, AC-10, AC-11)', () => {
  it('creates the task from the draft values through the normal create path and marks the draft confirmed', async () => {
    const user = await signInAs('priya');
    const [tag] = await Tag.insertMany([buildTagRow(user.id, { name: 'home', slot: 0 })]);
    const id = await insertDraft(user, {
      title: 'Pay rent',
      dueDate: '2026-03-06',
      priority: 'high',
      tagIds: [new mongoose.Types.ObjectId(tag?.id)],
    });
    const res = await confirm(user, id).expect(201);
    const { task } = expectMatchesSchema(createTaskSuccessSchema, res.body);
    expect(task).toMatchObject({
      title: 'Pay rent',
      status: 'pending',
      dueDate: '2026-03-06',
      priority: 'high',
      tags: [{ id: tag?.id, name: 'home', colour: 'gray' }],
    });
    const stored = await AiDraft.findById(id).lean();
    expect(stored?.status).toBe('confirmed');
    expect(stored?.createdTaskId?.toString()).toBe(task.id);
    expect(await Task.countDocuments()).toBe(1);
    expect((await Task.findById(task.id).lean())?.ownerId.toString()).toBe(user.id);
  });

  it('overlays the edits and keeps the draft value for a field that was not sent', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, {
      title: 'Pay rent',
      dueDate: '2026-03-06',
      priority: 'low',
    });
    const res = await confirm(user, id, {
      edits: { title: 'Pay the rent', priority: 'high' },
    }).expect(201);
    expect(res.body.task).toMatchObject({
      title: 'Pay the rent',
      priority: 'high',
      dueDate: '2026-03-06',
    });
  });

  it('removes the due date when the edit sends null, and replaces the tags when it sends a list', async () => {
    const user = await signInAs('priya');
    const [a, b] = await Tag.insertMany([
      buildTagRow(user.id, { name: 'a', slot: 0 }),
      buildTagRow(user.id, { name: 'b', slot: 1 }),
    ]);
    const id = await insertDraft(user, {
      dueDate: '2026-03-06',
      tagIds: [new mongoose.Types.ObjectId(a?.id)],
    });
    const res = await confirm(user, id, { edits: { dueDate: null, tagIds: [b?.id] } }).expect(201);
    expect(res.body.task.dueDate).toBeNull();
    expect(res.body.task.tags.map((t: { id: string }) => t.id)).toEqual([b?.id]);
  });

  it('refuses an invalid edit with 400 naming the field and leaves the draft ready', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user);
    const res = await confirm(user, id, {
      edits: { title: '', priority: 'urgent', dueDate: '2026-02-30' },
    }).expect(400);
    const parsed = expectMatchesSchema(aiValidationSchema, res.body);
    expect(Object.keys(parsed.error.fields).sort()).toEqual(['dueDate', 'priority', 'title']);
    expect(await statusOf(id)).toBe('ready');
    expect(await Task.countDocuments()).toBe(0);
  });

  it('reverts the claim when the create fails because a draft tag was deleted, and can be confirmed again (AC-10)', async () => {
    const user = await signInAs('priya');
    const [tag] = await Tag.insertMany([buildTagRow(user.id, { name: 'gone', slot: 0 })]);
    const id = await insertDraft(user, { tagIds: [new mongoose.Types.ObjectId(tag?.id)] });
    await Tag.deleteOne({ _id: tag?.id });
    const failed = await confirm(user, id);
    expect(failed.status).toBe(400);
    expectMatchesSchema(createTaskValidationSchema, failed.body);
    expect(await statusOf(id)).toBe('ready');
    expect(await Task.countDocuments()).toBe(0);
    await confirm(user, id, { edits: { tagIds: [] } }).expect(201);
    expect(await statusOf(id)).toBe('confirmed');
  });
});

describe('POST /api/ai/drafts/:id/discard (EP-AI-03, AC-11)', () => {
  it('discards a ready draft and creates nothing', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user);
    const res = await discard(user, id).expect(200);
    expect(expectMatchesSchema(draftSuccessSchema, res.body).draft.status).toBe('discarded');
    expect(await statusOf(id)).toBe('discarded');
    expect(await Task.countDocuments()).toBe(0);
  });
});

describe('every refused transition is a 409 CONFLICT (AC-12, AC-31)', () => {
  const states = ['confirmed', 'discarded', 'needs_human'] as const;

  it.each(states)('confirm and discard refuse a %s draft and change nothing', async (status) => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, { status });
    for (const res of [await confirm(user, id), await discard(user, id)]) {
      expect(res.status).toBe(409);
      expectMatchesSchema(conflictSchema, res.body);
    }
    expect(await statusOf(id)).toBe(status);
    expect(await Task.countDocuments()).toBe(0);
  });

  it.each(['ready', 'needs_human'] as const)('feedback refuses a %s draft', async (status) => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, { status });
    const res = await feedback(user, id, { verdict: 'good' }).expect(409);
    expectMatchesSchema(conflictSchema, res.body);
    expect(await AiFeedback.countDocuments()).toBe(0);
  });
});

describe('another user, an unknown id and a malformed id are all 404 (AC-13, AC-14)', () => {
  it('answers 404 on all five operations for another user without changing the draft', async () => {
    const priya = await signInAs('priya');
    const sam = await signInAs('sam');
    const id = await insertDraft(priya);
    const refusals = [
      await confirm(sam, id),
      await discard(sam, id),
      await feedback(sam, id, { verdict: 'good' }),
      await read(sam, id),
    ];
    for (const res of refusals) {
      expect(res.status).toBe(404);
      expectMatchesSchema(draftNotFoundSchema, res.body);
    }
    expect(await statusOf(id)).toBe('ready');
    expect(await Task.countDocuments()).toBe(0);
  });

  it('answers the same 404 for an unknown id and a malformed id', async () => {
    const user = await signInAs('priya');
    for (const id of [GHOST, 'not-an-id', '12345']) {
      for (const res of [
        await confirm(user, id),
        await discard(user, id),
        await feedback(user, id, { verdict: 'good' }),
        await read(user, id),
      ]) {
        expect(res.status, id).toBe(404);
        expectMatchesSchema(draftNotFoundSchema, res.body);
      }
    }
  });
});

describe('POST /api/ai/drafts/:id/feedback and GET /api/ai/drafts/:id (EP-AI-04, EP-AI-05, AC-14, AC-31)', () => {
  it('stores feedback on a confirmed draft, unsets the expiry and answers 201', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user);
    await AiDraft.updateOne({ _id: id }, { $set: { status: 'confirmed', expiresAt: NOW } });
    const res = await feedback(user, id, { verdict: 'good' }).expect(201);
    const { feedback: body } = expectMatchesSchema(feedbackSuccessSchema, res.body);
    expect(body).toMatchObject({ verdict: 'good', correct: null });
    const rawDraft = await AiDraft.collection.findOne({ _id: new mongoose.Types.ObjectId(id) });
    expect(rawDraft).not.toHaveProperty('expiresAt');
    const stored = await AiFeedback.findOne({ draftId: id }).lean();
    expect(stored).toMatchObject({ verdict: 'good', reviewed: false, addedToGoldenSet: false });
    expect(stored?.traceId).toBe('f'.repeat(32));
  });

  it('stores a correction on a discarded draft', async () => {
    const user = await signInAs('priya');
    const [tag] = await Tag.insertMany([buildTagRow(user.id, { name: 'home', slot: 0 })]);
    const id = await insertDraft(user, { status: 'discarded' });
    const correct = {
      title: 'Pay rent',
      dueDate: '2026-03-06',
      priority: 'high',
      tagIds: [tag?.id],
    };
    const res = await feedback(user, id, { verdict: 'bad', correct }).expect(201);
    expect(res.body.feedback.correct).toEqual(correct);
  });

  it('refuses a second feedback for the same draft with 409 and keeps the first', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, { status: 'confirmed' });
    await feedback(user, id, { verdict: 'good' }).expect(201);
    const second = await feedback(user, id, { verdict: 'bad' }).expect(409);
    expectMatchesSchema(conflictSchema, second.body);
    expect(await AiFeedback.countDocuments()).toBe(1);
    expect((await AiFeedback.findOne({ draftId: id }).lean())?.verdict).toBe('good');
  });

  it('refuses a bad verdict or an invalid correction with 400', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, { status: 'confirmed' });
    const res = await feedback(user, id, {
      verdict: 'meh',
      correct: { priority: 'urgent' },
    }).expect(400);
    const parsed = expectMatchesSchema(aiValidationSchema, res.body);
    expect(Object.keys(parsed.error.fields)).toEqual(expect.arrayContaining(['verdict']));
    expect(await AiFeedback.countDocuments()).toBe(0);
  });

  it('reads a draft with no task and no feedback, then with both', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user);
    const before = expectMatchesSchema(draftReadSchema, (await read(user, id).expect(200)).body);
    expect(before.draft).toMatchObject({ createdTaskId: null, feedback: null, status: 'ready' });
    const created = await confirm(user, id).expect(201);
    await feedback(user, id, { verdict: 'good' }).expect(201);
    const after = expectMatchesSchema(draftReadSchema, (await read(user, id).expect(200)).body);
    expect(after.draft.createdTaskId).toBe(created.body.task.id);
    expect(after.draft.status).toBe('confirmed');
    expect(after.draft.feedback).toMatchObject({ verdict: 'good', correct: null });
  });

  it('never exposes the owner or the input sentence', async () => {
    const user = await signInAs('priya');
    const id = await insertDraft(user, { inputText: 'secret sentence' });
    const text = JSON.stringify((await read(user, id).expect(200)).body);
    expect(text).not.toContain('secret sentence');
    expect(text).not.toContain(user.id);
  });
});
