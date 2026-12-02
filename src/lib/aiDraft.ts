import { z } from 'zod';
import { isCalendarDate } from './calendarDate.js';
import { tagIdsSchema } from './tagIds.js';
import { dueDateSchema, prioritySchema } from './taskFields.js';
import { TASK_ID_PATTERN } from './taskId.js';
import { taskTitleSchema } from './taskTitle.js';

export const QUICK_ADD_TEXT_MAX = 500;

/** Draft lifecycle: ready -> confirming -> confirmed, or ready -> discarded; needs_human is terminal. */
export const DRAFT_STATUSES = [
  'ready',
  'needs_human',
  'confirming',
  'confirmed',
  'discarded',
] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

// Messages are shared verbatim with the UI.
export const AI_MESSAGES = {
  text: 'Type a sentence of 1 to 500 characters.',
  today: "Send today's date as YYYY-MM-DD.",
  rateLimited: "You're adding quickly. Try again in a minute.",
  draftNotFound: 'Draft not found.',
  draftConflict: 'That draft was already added or discarded.',
  feedbackNotAllowed: 'Feedback can only be sent after a draft is added or discarded.',
  feedbackExists: 'Feedback was already sent for this draft.',
  verdict: 'Verdict must be good or bad.',
} as const;

/** The body of POST /api/ai/quick-add: the sentence (1-500 after trim) and the client's local date. */
export const quickAddBodySchema = z.object({
  text: z
    .string({ error: AI_MESSAGES.text })
    .trim()
    .min(1, AI_MESSAGES.text)
    .max(QUICK_ADD_TEXT_MAX, AI_MESSAGES.text),
  today: z
    .string({ error: AI_MESSAGES.today })
    .refine(isCalendarDate, { message: AI_MESSAGES.today }),
});
export type QuickAddBody = z.infer<typeof quickAddBodySchema>;

/** The JSON Schema handed to the CLI for the draft the agent must answer with. */
export const DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'dueDate', 'priority', 'tagIds', 'possibleDuplicateOf'],
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 200 },
    dueDate: { type: ['string', 'null'], pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
    priority: { type: 'string', enum: ['low', 'medium', 'high'] },
    tagIds: { type: 'array', items: { type: 'string' }, maxItems: 5 },
    possibleDuplicateOf: { type: ['string', 'null'] },
  },
} as const;

const duplicateIdSchema = z
  .string()
  .regex(TASK_ID_PATTERN, 'possibleDuplicateOf must be an id from the similar tasks, or null.')
  .nullable()
  .default(null);

/**
 * What the model may answer with. The due date follows the create-task rule (clock injected), the priority
 * defaults to medium, and missing tags mean none. Unknown keys are stripped.
 */
export function createModelDraftSchema(now: Date) {
  return z.object({
    title: taskTitleSchema,
    dueDate: dueDateSchema(now).nullable().default(null),
    priority: prioritySchema.default('medium'),
    tagIds: tagIdsSchema.transform((ids) => ids ?? []),
    possibleDuplicateOf: duplicateIdSchema,
  });
}
export type ModelDraft = z.infer<ReturnType<typeof createModelDraftSchema>>;

/** The only ids the answer may reference: the tags and similar tasks the server gave the agent. */
export interface DraftContext {
  tagIds: ReadonlySet<string>;
  similarTaskIds: ReadonlySet<string>;
}

export type Refinement = { ok: true; draft: ModelDraft } | { ok: false; errors: string[] };

/** Rejects a tag id or duplicate id that was not in the context given to the agent (AC-6, AC-29). */
export function refineAgainstContext(draft: ModelDraft, context: DraftContext): Refinement {
  const errors: string[] = [];
  for (const id of draft.tagIds) {
    if (!context.tagIds.has(id.toLowerCase()))
      errors.push(`tagIds contains an id that was not given: ${id}`);
  }
  const duplicate = draft.possibleDuplicateOf;
  if (duplicate !== null && !context.similarTaskIds.has(duplicate.toLowerCase())) {
    errors.push(`possibleDuplicateOf is not one of the similar tasks given: ${duplicate}`);
  }
  return errors.length === 0 ? { ok: true, draft } : { ok: false, errors };
}

/** The editable draft fields, each with the create-task rule; every one is optional. */
function editableFields(now: Date) {
  return {
    title: taskTitleSchema.optional(),
    dueDate: dueDateSchema(now).nullable().optional(),
    priority: prioritySchema.optional(),
    tagIds: tagIdsSchema,
  };
}

/** The body of POST /api/ai/drafts/:id/confirm; a missing edit keeps the draft's value. */
export function createConfirmBodySchema(now: Date) {
  return z.object({ edits: z.object(editableFields(now)).optional() });
}
export type ConfirmBody = z.infer<ReturnType<typeof createConfirmBodySchema>>;

/** The body of POST /api/ai/drafts/:id/feedback. */
export function createFeedbackBodySchema(now: Date) {
  return z.object({
    verdict: z.enum(['good', 'bad'], { error: AI_MESSAGES.verdict }),
    correct: z.object(editableFields(now)).optional(),
  });
}
export type FeedbackBody = z.infer<ReturnType<typeof createFeedbackBodySchema>>;
