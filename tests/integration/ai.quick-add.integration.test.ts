// tier: integration
// requires: mongodb-memory-server (in-process, started by tests/integration/globalSetup.ts)
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRunSemaphore } from '../../src/ai/limits.js';
import { failedResult } from '../../src/ai/modelClient.js';
import { createLogger } from '../../src/lib/logger.js';
import { AiDraft } from '../../src/models/AiDraft.js';
import { AiFeedback } from '../../src/models/AiFeedback.js';
import { createFixedWindowCounter } from '../../src/middleware/rateLimit.js';
import { Session } from '../../src/models/Session.js';
import { Tag } from '../../src/models/Tag.js';
import { Task } from '../../src/models/Task.js';
import { User } from '../../src/models/User.js';
import {
  aiRateLimitedSchema,
  aiValidationSchema,
  draftSuccessSchema,
} from '../support/aiSchemas.js';
import { draftOutput, okResult, stubModelClient } from '../support/aiStubs.js';
import { buildTagRow, buildTaskRow } from '../support/builders.js';
import { expectMatchesSchema } from '../support/contract.js';
import { createTestApp } from '../support/createTestApp.js';
import { createLogLines } from '../support/logLines.js';
import { SIGN_IN_TIME, signInAs, type TestUser } from '../support/signIn.js';
import { unauthenticatedSchema } from '../support/authSchemas.js';

const NOW = new Date(SIGN_IN_TIME.getTime() + 60_000);
const TODAY = '2026-03-01';
const SENTENCE = 'pay rent friday high priority zebra-marker-7731';
const DAY_MS = 86_400_000;

type AppOverrides = Parameters<typeof createTestApp>[0];
const appWith = (overrides: AppOverrides = {}) => createTestApp({ clock: () => NOW, ...overrides });

const quickAddAs = (app: ReturnType<typeof appWith>, user: TestUser, body: unknown) =>
  request(app)
    .post('/api/ai/quick-add')
    .set('Cookie', user.cookie)
    .send(body as object);

const sentence = (text: string = SENTENCE) => ({ text, today: TODAY });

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

describe('POST /api/ai/quick-add: a ready draft (EP-AI-01, AC-1, AC-16, AC-31)', () => {
  it('returns the draft in the contract shape, stores trace, tokens, attempts and counts, and creates no task', async () => {
    const user = await signInAs('priya');
    const [tag] = await Tag.insertMany([buildTagRow(user.id, { name: 'home', slot: 0 })]);
    const { client } = stubModelClient(() =>
      okResult(draftOutput({ tagIds: [tag?.id], priority: 'high' })),
    );
    const res = await quickAddAs(appWith({ modelClient: client }), user, sentence()).expect(200);
    const { draft } = expectMatchesSchema(draftSuccessSchema, res.body);
    expect(draft).toMatchObject({
      status: 'ready',
      title: 'Pay rent',
      dueDate: '2026-03-06',
      priority: 'high',
      tagIds: [tag?.id],
      possibleDuplicateOf: null,
    });
    const stored = await AiDraft.findById(draft.id).lean();
    expect(stored).toMatchObject({
      status: 'ready',
      traceId: draft.traceId,
      model: 'claude-haiku-5-5',
      inputTokens: 120,
      outputTokens: 30,
      attempts: 1,
      contextCounts: { tags: 1, similarTasks: 0 },
      inputText: SENTENCE,
      today: TODAY,
    });
    expect(stored?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(await Task.countDocuments()).toBe(0);
  });

  it('stores an expiry 90 days after creation (AC-31)', async () => {
    const user = await signInAs('priya');
    const { client } = stubModelClient(() => okResult(draftOutput()));
    const res = await quickAddAs(appWith({ modelClient: client }), user, sentence()).expect(200);
    const stored = await AiDraft.findById(res.body.draft.id).lean();
    expect(stored?.expiresAt?.getTime()).toBe(NOW.getTime() + 90 * DAY_MS);
  });

  it('gives the agent only this owner and only pending similar tasks (AC-6, AC-29)', async () => {
    const priya = await signInAs('priya');
    const sam = await signInAs('sam');
    await Tag.insertMany([
      buildTagRow(priya.id, { name: 'home', slot: 0 }),
      buildTagRow(sam.id, { name: 'secret-tag-of-sam', slot: 0 }),
    ]);
    const [mine, done, theirs] = await Task.insertMany([
      buildTaskRow(priya.id, { title: 'Pay rent' }),
      buildTaskRow(priya.id, { title: 'Pay rent', status: 'completed' }),
      buildTaskRow(sam.id, { title: 'Pay rent' }),
    ]);
    const { client, requests } = stubModelClient(() => okResult(draftOutput()));
    await quickAddAs(appWith({ modelClient: client }), priya, sentence('pay rent')).expect(200);
    const prompt = requests[0]?.prompt ?? '';
    expect(prompt).toContain('|home');
    expect(prompt).not.toContain('secret-tag-of-sam');
    expect(prompt).toContain(mine?.id);
    expect(prompt).not.toContain(done?.id);
    expect(prompt).not.toContain(theirs?.id);
    const stored = await AiDraft.findOne({ ownerId: priya.id }).lean();
    expect(stored?.contextCounts).toEqual({ tags: 1, similarTasks: 1 });
  });

  it('flags a duplicate only from the similar tasks it was given (AC-6)', async () => {
    const user = await signInAs('priya');
    const [existing] = await Task.insertMany([buildTaskRow(user.id, { title: 'Pay rent' })]);
    const { client } = stubModelClient(() =>
      okResult(draftOutput({ possibleDuplicateOf: existing?.id })),
    );
    const res = await quickAddAs(
      appWith({ modelClient: client }),
      user,
      sentence('pay rent'),
    ).expect(200);
    expect(res.body.draft.possibleDuplicateOf).toBe(existing?.id);
  });
});

describe('POST /api/ai/quick-add: needs_human is a 200, never a 5xx (AC-8, AC-9, AC-28, AC-33)', () => {
  const expectNeedsHuman = async (app: ReturnType<typeof appWith>, attempts: number) => {
    const user = await signInAs('priya');
    const res = await quickAddAs(app, user, sentence()).expect(200);
    const { draft } = expectMatchesSchema(draftSuccessSchema, res.body);
    expect(draft.status).toBe('needs_human');
    const stored = await AiDraft.findById(draft.id).lean();
    expect(stored?.attempts).toBe(attempts);
    expect(await Task.countDocuments()).toBe(0);
  };

  it('when the CLI returns an error result', async () => {
    const { client } = stubModelClient(() => failedResult('cli-error', 3));
    await expectNeedsHuman(appWith({ modelClient: client }), 1);
  });

  it('when the call is aborted at the deadline', async () => {
    const { client } = stubModelClient(() => failedResult('aborted', 30_000));
    await expectNeedsHuman(appWith({ modelClient: client }), 1);
  });

  it('when the answer stays invalid after the one retry', async () => {
    const { client, requests } = stubModelClient(() =>
      okResult(draftOutput({ priority: 'urgent' })),
    );
    await expectNeedsHuman(appWith({ modelClient: client }), 2);
    expect(requests).toHaveLength(2);
  });

  it('when every run slot is taken, without calling the model', async () => {
    const { client, requests } = stubModelClient(() => okResult(draftOutput()));
    await expectNeedsHuman(
      appWith({ modelClient: client, runSemaphore: createRunSemaphore(0) }),
      0,
    );
    expect(requests).toHaveLength(0);
  });

  it('when no model client is configured (the missing-token case)', async () => {
    await expectNeedsHuman(appWith(), 1);
  });

  it('when the model answers a tag id it was not given', async () => {
    const foreign = 'd'.repeat(24);
    const { client } = stubModelClient(() => okResult(draftOutput({ tagIds: [foreign] })));
    await expectNeedsHuman(appWith({ modelClient: client }), 2);
  });
});

describe('POST /api/ai/quick-add: refusals (EP-AI-01, AC-7)', () => {
  it('refuses a caller with no session using the 401 envelope', async () => {
    const res = await request(appWith()).post('/api/ai/quick-add').send(sentence()).expect(401);
    expectMatchesSchema(unauthenticatedSchema, res.body);
  });

  it.each([
    ['empty text', { text: '', today: TODAY }, 'text'],
    ['whitespace-only text', { text: '   ', today: TODAY }, 'text'],
    ['501 characters', { text: 'x'.repeat(501), today: TODAY }, 'text'],
    ['missing text', { today: TODAY }, 'text'],
    ['an impossible date', { text: 'x', today: '2026-02-30' }, 'today'],
    ['a missing date', { text: 'x' }, 'today'],
  ])('refuses %s with 400 naming the field and calls no model', async (_name, body, field) => {
    const user = await signInAs('priya');
    const { client, requests } = stubModelClient(() => okResult(draftOutput()));
    const res = await quickAddAs(appWith({ modelClient: client }), user, body).expect(400);
    const parsed = expectMatchesSchema(aiValidationSchema, res.body);
    expect(Object.keys(parsed.error.fields)).toContain(field);
    expect(requests).toHaveLength(0);
    expect(await AiDraft.countDocuments()).toBe(0);
  });

  it('accepts exactly 500 characters', async () => {
    const user = await signInAs('priya');
    const { client } = stubModelClient(() => okResult(draftOutput()));
    await quickAddAs(appWith({ modelClient: client }), user, sentence('x'.repeat(500))).expect(200);
  });
});

describe('POST /api/ai/quick-add: the per-user limit (EP-AI-01, AC-1, DEC-321)', () => {
  it('allows 10 in a minute and answers the 11th with 429 and Retry-After, per user', async () => {
    const priya = await signInAs('priya');
    const sam = await signInAs('sam');
    const limiter = createFixedWindowCounter({
      windowMs: 60_000,
      max: 10,
      now: () => NOW.getTime(),
    });
    const { client } = stubModelClient(() => okResult(draftOutput()));
    const app = appWith({ modelClient: client, quickAddLimiter: limiter });
    for (let call = 1; call <= 10; call += 1) {
      await quickAddAs(app, priya, sentence()).expect(200);
    }
    const refused = await quickAddAs(app, priya, sentence()).expect(429);
    expectMatchesSchema(aiRateLimitedSchema, refused.body);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(await AiDraft.countDocuments({ ownerId: priya.id })).toBe(10);
    await quickAddAs(app, sam, sentence()).expect(200);
  });

  it('keys the limit by the session user, not by the address', async () => {
    const priya = await signInAs('priya');
    const limiter = createFixedWindowCounter({
      windowMs: 60_000,
      max: 10,
      now: () => NOW.getTime(),
    });
    const { client } = stubModelClient(() => okResult(draftOutput()));
    await quickAddAs(appWith({ modelClient: client, quickAddLimiter: limiter }), priya, sentence());
    expect(limiter.keys()).toEqual([priya.id]);
  });
});

describe('the sentence never reaches a log (AC-34, DEC-339)', () => {
  it('writes no log line containing the sentence, at debug level, for success, failure and refusal', async () => {
    const lines = createLogLines();
    const logger = createLogger('debug', lines.stream);
    const user = await signInAs('priya');
    const ok = stubModelClient(() => okResult(draftOutput()));
    const bad = stubModelClient(() => failedResult('cli-error', 1));
    await quickAddAs(appWith({ modelClient: ok.client, logger }), user, sentence()).expect(200);
    await quickAddAs(appWith({ modelClient: bad.client, logger }), user, sentence()).expect(200);
    await quickAddAs(appWith({ logger }), user, { text: SENTENCE, today: 'nope' }).expect(400);
    const everything = lines.raw();
    expect(everything).not.toContain('zebra-marker-7731');
    const draftLines = lines.parsed().filter((line) => line.msg === 'quick-add draft');
    expect(draftLines).toHaveLength(2);
    const keys = Object.keys(draftLines[0] ?? {});
    expect(keys).toEqual(
      expect.arrayContaining(['draftId', 'traceId', 'status', 'latencyMs', 'attempts']),
    );
    expect(keys).not.toContain('text');
    expect(keys).not.toContain('inputText');
  });

  it('redacts a field named text or inputText wherever it is logged', () => {
    const lines = createLogLines();
    const logger = createLogger('info', lines.stream);
    logger.info({ text: 'secret-a', inputText: 'secret-b', nested: { text: 'secret-c' } }, 'x');
    expect(lines.raw()).not.toMatch(/secret-[abc]/);
  });
});
