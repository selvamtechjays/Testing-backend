// tier: concurrency
// requires: mongodb-memory-server (in-process, started by tests/integration/globalSetup.ts)
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { AiDraft } from '../../src/models/AiDraft.js';
import { AiFeedback } from '../../src/models/AiFeedback.js';
import { Session } from '../../src/models/Session.js';
import { Tag } from '../../src/models/Tag.js';
import { Task } from '../../src/models/Task.js';
import { User } from '../../src/models/User.js';
import { buildDraftRow } from '../support/builders.js';
import { createTestApp } from '../support/createTestApp.js';
import { SIGN_IN_TIME, signInAs, type TestUser } from '../support/signIn.js';

const NOW = new Date(SIGN_IN_TIME.getTime() + 60_000);
const app = createTestApp({ clock: () => NOW });
const ROUNDS = 5;

const act = (user: TestUser, id: string, action: 'confirm' | 'discard' | 'feedback') =>
  request(app)
    .post(`/api/ai/drafts/${id}/${action}`)
    .set('Cookie', user.cookie)
    .send(action === 'feedback' ? { verdict: 'good' } : {});

const statuses = (results: Array<{ status: number }>) => results.map((r) => r.status).sort();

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

describe('simultaneous confirms against a real database (AC-10, R-3)', () => {
  it('creates exactly one task when several confirms of one draft race', async () => {
    const user = await signInAs('priya');
    for (let round = 0; round < ROUNDS; round += 1) {
      const draft = await AiDraft.create(buildDraftRow(user.id, { title: `race ${round}` }));
      const results = await Promise.all(
        Array.from({ length: 6 }, () => act(user, draft.id, 'confirm')),
      );
      expect(statuses(results), `round ${round}`).toEqual([201, 409, 409, 409, 409, 409]);
      expect(await Task.countDocuments({ title: `race ${round}` }), `round ${round}`).toBe(1);
      const stored = await AiDraft.findById(draft.id).lean();
      expect(stored?.status).toBe('confirmed');
      expect(stored?.createdTaskId).toBeDefined();
    }
  });

  it('leaves one consistent outcome when a confirm and a discard race', async () => {
    const user = await signInAs('priya');
    for (let round = 0; round < ROUNDS; round += 1) {
      const draft = await AiDraft.create(buildDraftRow(user.id, { title: `mixed ${round}` }));
      const [confirmed, discarded] = await Promise.all([
        act(user, draft.id, 'confirm'),
        act(user, draft.id, 'discard'),
      ]);
      const stored = await AiDraft.findById(draft.id).lean();
      const tasks = await Task.countDocuments({ title: `mixed ${round}` });
      if (confirmed.status === 201) {
        expect([discarded.status, stored?.status, tasks], `round ${round}`).toEqual([
          409,
          'confirmed',
          1,
        ]);
      } else {
        expect(
          [confirmed.status, discarded.status, stored?.status, tasks],
          `round ${round}`,
        ).toEqual([409, 200, 'discarded', 0]);
      }
    }
  });
});

describe('simultaneous feedback and discards (AC-12, AC-31)', () => {
  it('stores one feedback row when two feedbacks for one draft race', async () => {
    const user = await signInAs('priya');
    const draft = await AiDraft.create(buildDraftRow(user.id, { status: 'confirmed' }));
    const results = await Promise.all([
      act(user, draft.id, 'feedback'),
      act(user, draft.id, 'feedback'),
    ]);
    expect(statuses(results)).toEqual([201, 409]);
    expect(await AiFeedback.countDocuments({ draftId: draft.id })).toBe(1);
  });

  it('lets exactly one of several discards win', async () => {
    const user = await signInAs('priya');
    const draft = await AiDraft.create(buildDraftRow(user.id));
    const results = await Promise.all(
      Array.from({ length: 4 }, () => act(user, draft.id, 'discard')),
    );
    expect(statuses(results)).toEqual([200, 409, 409, 409]);
  });
});
