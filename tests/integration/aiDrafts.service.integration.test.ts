// tier: integration
// requires: mongodb-memory-server (in-process, started by tests/integration/globalSetup.ts)
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { Types } from 'mongoose';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRunSemaphore } from '../../src/ai/limits.js';
import { failedResult } from '../../src/ai/modelClient.js';
import { createTracing } from '../../src/ai/tracing.js';
import { createLogger } from '../../src/lib/logger.js';
import { AiDraft } from '../../src/models/AiDraft.js';
import { AiFeedback } from '../../src/models/AiFeedback.js';
import { Task } from '../../src/models/Task.js';
import { createQuickAddDraft, getDraft, recordFeedback } from '../../src/services/aiDrafts.js';
import { findSimilarPendingTasks } from '../../src/services/tasks.js';
import { draftOutput, okResult, stubModelClient } from '../support/aiStubs.js';
import { buildDraftRow, buildTaskRow } from '../support/builders.js';
import { createLogLines } from '../support/logLines.js';
import { signInAs } from '../support/signIn.js';

const NOW = new Date('2026-03-01T10:00:00.000Z');
const BODY = { text: 'pay rent friday', today: '2026-03-01' };

function depsWith(client: ReturnType<typeof stubModelClient>['client']) {
  const exporter = new InMemorySpanExporter();
  const lines = createLogLines();
  return {
    exporter,
    lines,
    deps: {
      client,
      tracer: createTracing({ aiTraceExporter: 'none', aiTraceFile: '' }, exporter).tracer,
      semaphore: createRunSemaphore(),
      now: () => NOW,
      logger: createLogger('info', lines.stream),
    },
  };
}

beforeAll(async () => {
  await Promise.all([Task.init(), AiDraft.init(), AiFeedback.init()]);
});

describe('findSimilarPendingTasks (DEC-330, AC-6)', () => {
  it('returns only the owner’s pending tasks that score 0.5 or more, best first, ids and titles only', async () => {
    const priya = await signInAs('priya');
    const sam = await signInAs('sam');
    await Task.insertMany([
      buildTaskRow(priya.id, { title: 'Pay rent home' }),
      buildTaskRow(priya.id, { title: 'Pay rent' }),
      buildTaskRow(priya.id, { title: 'Pay rent', status: 'completed' }),
      buildTaskRow(priya.id, { title: 'Buy milk' }),
      buildTaskRow(sam.id, { title: 'Pay rent' }),
    ]);
    const found = await findSimilarPendingTasks(priya.id, 'pay rent');
    expect(found.map((row) => row.title)).toEqual(['Pay rent', 'Pay rent home']);
    expect(Object.keys(found[0] ?? {}).sort()).toEqual(['id', 'title']);
  });

  it('returns at most 5', async () => {
    const user = await signInAs('priya');
    await Task.insertMany(
      Array.from({ length: 8 }, (_, i) =>
        buildTaskRow(user.id, { title: 'Pay rent', createdAt: new Date(NOW.getTime() + i) }),
      ),
    );
    expect(await findSimilarPendingTasks(user.id, 'pay rent')).toHaveLength(5);
  });

  it('returns nothing for an owner with no tasks', async () => {
    const user = await signInAs('priya');
    expect(await findSimilarPendingTasks(user.id, 'pay rent')).toEqual([]);
  });
});

describe('createQuickAddDraft (EP-AI-01, AC-16, AC-30, AC-34)', () => {
  it('stores a needs_human draft with neutral fields and no draft values when the agent fails', async () => {
    const user = await signInAs('priya');
    const { client } = stubModelClient(() => failedResult('cli-error', 1));
    const draft = await createQuickAddDraft(user.id, BODY, depsWith(client).deps);
    expect(draft).toMatchObject({
      status: 'needs_human',
      title: '',
      dueDate: null,
      priority: 'medium',
      tagIds: [],
      possibleDuplicateOf: null,
    });
    const stored = await AiDraft.findById(draft.id).lean();
    expect(stored?.title).toBeUndefined();
    expect(stored?.status).toBe('needs_human');
  });

  it('uses the draft id on the run span, so the stored draft and its trace line up (AC-30)', async () => {
    const user = await signInAs('priya');
    const { client } = stubModelClient(() => okResult(draftOutput()));
    const { deps, exporter } = depsWith(client);
    const draft = await createQuickAddDraft(user.id, BODY, deps);
    const run = exporter
      .getFinishedSpans()
      .find((span) => span.attributes['gen_ai.operation.name'] === 'invoke_agent');
    expect(run?.attributes['quickadd.draft_id']).toBe(draft.id);
    expect(run?.spanContext().traceId).toBe(draft.traceId);
    expect((await AiDraft.findOne({ traceId: draft.traceId }).lean())?._id.toString()).toBe(
      draft.id,
    );
  });

  it('logs only the draft id, trace id, status, latency and attempts', async () => {
    const user = await signInAs('priya');
    const { client } = stubModelClient(() => okResult(draftOutput()));
    const { deps, lines } = depsWith(client);
    await createQuickAddDraft(user.id, BODY, deps);
    expect(lines.raw()).not.toContain('pay rent');
    expect(lines.parsed()).toHaveLength(1);
  });
});

describe('getDraft and recordFeedback (EP-AI-04, EP-AI-05)', () => {
  it('reads the stored feedback with its correction as strings', async () => {
    const user = await signInAs('priya');
    const draft = await AiDraft.create(buildDraftRow(user.id, { status: 'discarded' }));
    const tagId = new Types.ObjectId().toString();
    await recordFeedback(
      user.id,
      draft.id,
      { verdict: 'bad', correct: { title: 'Right', tagIds: [tagId] } },
      NOW,
    );
    const read = await getDraft(user.id, draft.id);
    expect(read.feedback).toEqual({
      verdict: 'bad',
      correct: { title: 'Right', tagIds: [tagId] },
      createdAt: NOW.toISOString(),
    });
    expect(read.createdTaskId).toBeNull();
  });
});
