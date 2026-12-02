import { Router } from 'express';
import { createRequireSession } from '../auth/requireSession.js';
import {
  AI_MESSAGES,
  createConfirmBodySchema,
  createFeedbackBodySchema,
  quickAddBodySchema,
} from '../lib/aiDraft.js';
import { ApiError } from '../lib/apiError.js';
import { asRecord } from '../lib/asRecord.js';
import { ownerOf } from '../lib/ownerOf.js';
import { parseBody } from '../lib/parseBody.js';
import { TASK_ID_PATTERN } from '../lib/taskId.js';
import type { FixedWindowCounter } from '../middleware/rateLimit.js';
import {
  confirmDraft,
  createQuickAddDraft,
  discardDraft,
  getDraft,
  recordFeedback,
  type QuickAddDeps,
} from '../services/aiDrafts.js';

/** Quick-adds allowed per user in one window (DEC-321); the counter itself is built by the app. */
export const QUICK_ADD_LIMIT_PER_MINUTE = 10;
export const QUICK_ADD_WINDOW_MS = 60_000;

export interface AiDeps extends QuickAddDeps {
  /** Counts quick-add calls per session user. */
  quickAddLimiter: FixedWindowCounter;
}

/** The `:id` path parameter. A malformed id is "not found", checked before any body so it cannot probe for ids. */
function draftIdOf(rawId: unknown): string {
  const draftId = String(rawId);
  if (!TASK_ID_PATTERN.test(draftId)) {
    throw new ApiError(404, 'NOT_FOUND', AI_MESSAGES.draftNotFound);
  }
  return draftId;
}

/** Refuses the call once the user has used the window's allowance; the call that reaches the max still passes. */
function enforceQuickAddLimit(deps: AiDeps, userId: string): void {
  const before = deps.quickAddLimiter.peek(userId);
  if (before.limited) {
    throw new ApiError(429, 'RATE_LIMITED', AI_MESSAGES.rateLimited).withRetryAfter(
      before.retryAfterSeconds,
    );
  }
  deps.quickAddLimiter.hit(userId);
}

/** AI quick-add routes. Each sits behind the session guard and is scoped to the signed-in owner; routes call services only. */
export function createAiRouter(deps: AiDeps): Router {
  const router = Router();
  const requireSession = createRequireSession({ clock: deps.now });
  router.post('/ai/quick-add', requireSession, async (req, res) => {
    const ownerId = ownerOf(res.locals.user);
    enforceQuickAddLimit(deps, ownerId);
    const body = parseBody(quickAddBodySchema, asRecord(req.body));
    res.status(200).json({ draft: await createQuickAddDraft(ownerId, body, deps) });
  });
  router.post('/ai/drafts/:id/confirm', requireSession, async (req, res) => {
    const draftId = draftIdOf(req.params.id);
    const now = deps.now();
    const body = parseBody(createConfirmBodySchema(now), asRecord(req.body), 'edits');
    const task = await confirmDraft(ownerOf(res.locals.user), draftId, body.edits, now);
    res.status(201).json({ task });
  });
  router.post('/ai/drafts/:id/discard', requireSession, async (req, res) => {
    const draftId = draftIdOf(req.params.id);
    const draft = await discardDraft(ownerOf(res.locals.user), draftId, deps.now());
    res.status(200).json({ draft });
  });
  router.post('/ai/drafts/:id/feedback', requireSession, async (req, res) => {
    const draftId = draftIdOf(req.params.id);
    const now = deps.now();
    const body = parseBody(createFeedbackBodySchema(now), asRecord(req.body), 'correct');
    const feedback = await recordFeedback(ownerOf(res.locals.user), draftId, body, now);
    res.status(201).json({ feedback });
  });
  router.get('/ai/drafts/:id', requireSession, async (req, res) => {
    const draftId = draftIdOf(req.params.id);
    res.status(200).json({ draft: await getDraft(ownerOf(res.locals.user), draftId) });
  });
  return router;
}
