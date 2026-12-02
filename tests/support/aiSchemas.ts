import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-f]{24}$/);

const draftShape = z.strictObject({
  id: objectId,
  // A `needs_human` draft carries neutral values, so the title may be empty there.
  title: z.string().max(200),
  dueDate: z
    .string()
    .regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/)
    .nullable(),
  priority: z.enum(['low', 'medium', 'high']),
  tagIds: z.array(objectId).max(5),
  possibleDuplicateOf: objectId.nullable(),
  status: z.enum(['ready', 'needs_human', 'confirmed', 'discarded']),
  traceId: z.string().regex(/^[0-9a-f]{32}$/),
});

/** Response contract for POST /api/ai/quick-add (EP-AI-01) and POST .../discard (EP-AI-03): strict, so an owner or input text fails. */
export const draftSuccessSchema = z.strictObject({ draft: draftShape });

const feedbackRead = z.strictObject({
  verdict: z.enum(['good', 'bad']),
  correct: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
});

/** Response contract for GET /api/ai/drafts/:id (EP-AI-05). */
export const draftReadSchema = z.strictObject({
  draft: draftShape.extend({
    createdTaskId: objectId.nullable(),
    feedback: feedbackRead.nullable(),
  }),
});

/** Response contract for POST /api/ai/drafts/:id/feedback (EP-AI-04). */
export const feedbackSuccessSchema = z.strictObject({
  feedback: feedbackRead.extend({ id: objectId }),
});

export const aiValidationSchema = z.strictObject({
  error: z.strictObject({
    code: z.literal('VALIDATION'),
    message: z.literal('Validation failed'),
    fields: z.partialRecord(
      z.enum(['text', 'today', 'title', 'dueDate', 'priority', 'tagIds', 'verdict']),
      z.string().min(1),
    ),
  }),
});

export const draftNotFoundSchema = z.strictObject({
  error: z.strictObject({ code: z.literal('NOT_FOUND'), message: z.literal('Draft not found.') }),
});

export const conflictSchema = z.strictObject({
  error: z.strictObject({ code: z.literal('CONFLICT'), message: z.string().min(1) }),
});

export const aiRateLimitedSchema = z.strictObject({
  error: z.strictObject({
    code: z.literal('RATE_LIMITED'),
    message: z.literal("You're adding quickly. Try again in a minute."),
  }),
});
