import type { Tracer } from '@opentelemetry/api';
import { Types } from 'mongoose';
import type { RunSemaphore } from '../ai/limits.js';
import type { ModelClient } from '../ai/modelClient.js';
import type { ContextSource } from '../ai/quickAddContext.js';
import { runQuickAdd, type QuickAddResult } from '../ai/quickAddAgent.js';
import {
  AI_MESSAGES,
  type ConfirmBody,
  type DraftStatus,
  type FeedbackBody,
  type QuickAddBody,
} from '../lib/aiDraft.js';
import { ApiError } from '../lib/apiError.js';
import type { Logger } from '../lib/logger.js';
import type { TaskPriority } from '../lib/taskFields.js';
import { AiDraft, DRAFT_RETENTION_DAYS, type AiDraftDoc } from '../models/AiDraft.js';
import { AiFeedback, type AiFeedbackDoc } from '../models/AiFeedback.js';
import { listTags } from './tags.js';
import { createTask, findSimilarPendingTasks, type TaskDto } from './tasks.js';

const MS_PER_DAY = 86_400_000;

/** What the quick-add run needs from the app; every field is injected so tests control it. */
export interface QuickAddDeps {
  client: ModelClient;
  tracer: Tracer;
  semaphore: RunSemaphore;
  now: () => Date;
  logger: Logger;
}

/** The wire shape of a draft: no owner, no input text. A `needs_human` draft carries neutral field values. */
export interface DraftDto {
  id: string;
  title: string;
  dueDate: string | null;
  priority: TaskPriority;
  tagIds: string[];
  possibleDuplicateOf: string | null;
  status: DraftStatus;
  traceId: string;
}

export interface FeedbackDto {
  id: string;
  verdict: 'good' | 'bad';
  correct: Record<string, unknown> | null;
  createdAt: string;
}

export interface DraftReadDto extends DraftDto {
  createdTaskId: string | null;
  feedback: Omit<FeedbackDto, 'id'> | null;
}

type DraftRow = AiDraftDoc & { _id: Types.ObjectId };
type FeedbackRow = AiFeedbackDoc & { _id: Types.ObjectId };

function draftNotFound(): ApiError {
  return new ApiError(404, 'NOT_FOUND', AI_MESSAGES.draftNotFound);
}

function draftConflict(): ApiError {
  return new ApiError(409, 'CONFLICT', AI_MESSAGES.draftConflict);
}

function toDraftDto(row: DraftRow): DraftDto {
  return {
    id: row._id.toString(),
    title: row.title ?? '',
    dueDate: row.dueDate ?? null,
    priority: row.priority ?? 'medium',
    tagIds: (row.tagIds ?? []).map(String),
    possibleDuplicateOf: row.possibleDuplicateOf?.toString() ?? null,
    status: row.status,
    traceId: row.traceId,
  };
}

function toCorrect(correct: AiFeedbackDoc['correct']): Record<string, unknown> | null {
  if (!correct) return null;
  const { tagIds, ...rest } = correct;
  return { ...rest, ...(tagIds ? { tagIds: tagIds.map(String) } : {}) };
}

function toFeedbackDto(row: FeedbackRow): FeedbackDto {
  return {
    id: row._id.toString(),
    verdict: row.verdict,
    correct: toCorrect(row.correct),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The agent's read access, bound to one owner so it cannot reach anyone else's tags or tasks. */
function contextSourceFor(ownerId: string): ContextSource {
  return {
    listTags: async () => (await listTags(ownerId)).tags.map(({ id, name }) => ({ id, name })),
    findSimilarTasks: (text) => findSimilarPendingTasks(ownerId, text),
  };
}

function draftFields(result: QuickAddResult): Partial<AiDraftDoc> {
  const draft = result.draft;
  if (!draft) return {};
  return {
    title: draft.title,
    priority: draft.priority,
    tagIds: draft.tagIds.map((id) => new Types.ObjectId(id)),
    ...(draft.dueDate ? { dueDate: draft.dueDate } : {}),
    ...(draft.possibleDuplicateOf
      ? { possibleDuplicateOf: new Types.ObjectId(draft.possibleDuplicateOf) }
      : {}),
  };
}

/**
 * Runs the agent for one sentence and stores the draft with its trace id, model, tokens, latency, attempts and
 * context counts. Never creates a task. Logs the draft id, trace id, status, latency and attempts only: never the
 * sentence (DEC-339).
 */
export async function createQuickAddDraft(
  ownerId: string,
  body: QuickAddBody,
  deps: QuickAddDeps,
): Promise<DraftDto> {
  const draftId = new Types.ObjectId();
  const result = await runQuickAdd({
    text: body.text,
    today: body.today,
    draftId: draftId.toString(),
    client: deps.client,
    contextSource: contextSourceFor(ownerId),
    tracer: deps.tracer,
    semaphore: deps.semaphore,
    now: deps.now,
  });
  const createdAt = deps.now();
  const created = await AiDraft.create({
    _id: draftId,
    ownerId: new Types.ObjectId(ownerId),
    inputText: body.text,
    today: body.today,
    ...draftFields(result),
    status: result.status,
    traceId: result.traceId,
    model: result.model,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    latencyMs: result.latencyMs,
    attempts: result.attempts,
    contextCounts: result.contextCounts,
    expiresAt: new Date(createdAt.getTime() + DRAFT_RETENTION_DAYS * MS_PER_DAY),
    createdAt,
    updatedAt: createdAt,
  });
  deps.logger.info(
    {
      draftId: draftId.toString(),
      traceId: result.traceId,
      status: result.status,
      latencyMs: result.latencyMs,
      attempts: result.attempts,
    },
    'quick-add draft',
  );
  return toDraftDto(created.toObject() as DraftRow);
}

function draftFilter(ownerId: string, draftId: string) {
  return { _id: new Types.ObjectId(draftId), ownerId: new Types.ObjectId(ownerId) };
}

/** The owner's draft with its feedback; another user's or an unknown id is 404 (EP-AI-05). */
export async function getDraft(ownerId: string, draftId: string): Promise<DraftReadDto> {
  const row = await AiDraft.findOne(draftFilter(ownerId, draftId)).lean();
  if (!row) throw draftNotFound();
  const feedback = await AiFeedback.findOne({ draftId: row._id }).lean();
  return {
    ...toDraftDto(row),
    createdTaskId: row.createdTaskId?.toString() ?? null,
    feedback: feedback
      ? {
          verdict: feedback.verdict,
          correct: toCorrect(feedback.correct),
          createdAt: feedback.createdAt.toISOString(),
        }
      : null,
  };
}

/** A claim that found nothing is a conflict when the draft exists for this owner and a 404 when it does not. */
async function refuseUnclaimed(ownerId: string, draftId: string): Promise<never> {
  const exists = await AiDraft.exists(draftFilter(ownerId, draftId));
  throw exists ? draftConflict() : draftNotFound();
}

/** The entries of `values` that were actually sent: a `null` due date is a value, an absent field is not. */
function sentOnly<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

/** The draft's values overlaid by the edits the user sent; a missing edit keeps the draft value. */
function taskInputFor(claimed: DraftRow, edits: ConfirmBody['edits']) {
  const fromDraft = {
    title: claimed.title ?? '',
    dueDate: claimed.dueDate ?? null,
    priority: claimed.priority ?? 'medium',
    tagIds: (claimed.tagIds ?? []).map(String),
  };
  return { ...fromDraft, ...sentOnly(edits ?? {}) };
}

/**
 * Confirms a ready draft at most once (DEC-332): an atomic claim `ready -> confirming`, then the normal task
 * create with the draft values overlaid by `edits`, then `confirmed` with the new task id. If the create
 * fails the claim is reverted to `ready` and the error is rethrown, so the draft can be tried again.
 */
export async function confirmDraft(
  ownerId: string,
  draftId: string,
  edits: ConfirmBody['edits'],
  now: Date,
): Promise<TaskDto> {
  const filter = draftFilter(ownerId, draftId);
  const claimed = await AiDraft.findOneAndUpdate(
    { ...filter, status: 'ready' },
    { $set: { status: 'confirming', updatedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!claimed) return refuseUnclaimed(ownerId, draftId);
  let task: TaskDto;
  try {
    task = await createTask(ownerId, taskInputFor(claimed, edits), now);
  } catch (error) {
    await AiDraft.updateOne({ ...filter, status: 'confirming' }, { $set: { status: 'ready' } });
    throw error;
  }
  await AiDraft.updateOne(filter, {
    $set: { status: 'confirmed', createdTaskId: new Types.ObjectId(task.id), updatedAt: now },
  });
  return task;
}

/** Discards a ready draft; any other state is 409, an unknown or foreign id is 404. Creates nothing. */
export async function discardDraft(ownerId: string, draftId: string, now: Date): Promise<DraftDto> {
  const discarded = await AiDraft.findOneAndUpdate(
    { ...draftFilter(ownerId, draftId), status: 'ready' },
    { $set: { status: 'discarded', updatedAt: now } },
    { returnDocument: 'after' },
  ).lean();
  if (!discarded) return refuseUnclaimed(ownerId, draftId);
  return toDraftDto(discarded);
}

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

function feedbackDoc(draft: DraftRow, body: FeedbackBody, now: Date): AiFeedbackDoc {
  const correct = body.correct;
  return {
    draftId: draft._id,
    ownerId: draft.ownerId,
    verdict: body.verdict,
    ...(correct
      ? {
          correct: {
            ...correct,
            tagIds: correct.tagIds?.map((id) => new Types.ObjectId(id)),
          },
        }
      : {}),
    traceId: draft.traceId,
    reviewed: false,
    addedToGoldenSet: false,
    createdAt: now,
  };
}

/**
 * Stores one feedback row for a confirmed or discarded draft (DEC-333) and unsets the draft's expiry so rows
 * with feedback are kept (DEC-322). A draft in another state, or one that already has feedback, is 409.
 */
export async function recordFeedback(
  ownerId: string,
  draftId: string,
  body: FeedbackBody,
  now: Date,
): Promise<FeedbackDto> {
  const draft = await AiDraft.findOne(draftFilter(ownerId, draftId)).lean();
  if (!draft) throw draftNotFound();
  if (draft.status !== 'confirmed' && draft.status !== 'discarded') {
    throw new ApiError(409, 'CONFLICT', AI_MESSAGES.feedbackNotAllowed);
  }
  let stored: FeedbackRow;
  try {
    stored = (await AiFeedback.create(feedbackDoc(draft, body, now))).toObject() as FeedbackRow;
  } catch (error) {
    if (isDuplicateKey(error)) throw new ApiError(409, 'CONFLICT', AI_MESSAGES.feedbackExists);
    throw error;
  }
  await AiDraft.updateOne({ _id: draft._id }, { $unset: { expiresAt: '' } });
  return toFeedbackDto(stored);
}
