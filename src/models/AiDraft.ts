import { model, Schema, type Types } from 'mongoose';
import { DRAFT_STATUSES, QUICK_ADD_TEXT_MAX, type DraftStatus } from '../lib/aiDraft.js';
import { PRIORITIES, type TaskPriority } from '../lib/taskFields.js';

/** Drafts without feedback are deleted this long after creation (DEC-322). */
export const DRAFT_RETENTION_DAYS = 90;

export interface AiDraftDoc {
  ownerId: Types.ObjectId;
  /** The user's sentence. Personal data: never logged (redacted) and never put in a span. */
  inputText: string;
  today: string;
  title?: string;
  dueDate?: string;
  priority?: TaskPriority;
  tagIds?: Types.ObjectId[];
  possibleDuplicateOf?: Types.ObjectId;
  status: DraftStatus;
  traceId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  attempts: number;
  /** Counts only, never the data given to the agent (DEC-331). */
  contextCounts: { tags: number; similarTasks: number };
  createdTaskId?: Types.ObjectId;
  /** Absent once feedback is stored, so a draft with feedback is kept (DEC-322). */
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const draftSchema = new Schema<AiDraftDoc>(
  {
    // The privacy boundary: set from the session only, and every query filters on it.
    ownerId: { type: Schema.Types.ObjectId, required: true },
    inputText: { type: String, required: true, maxlength: QUICK_ADD_TEXT_MAX },
    today: { type: String, required: true },
    title: { type: String },
    dueDate: { type: String },
    priority: { type: String, enum: PRIORITIES },
    tagIds: { type: [Schema.Types.ObjectId], default: undefined },
    possibleDuplicateOf: { type: Schema.Types.ObjectId },
    status: { type: String, enum: DRAFT_STATUSES, required: true },
    traceId: { type: String, required: true },
    model: { type: String, required: true },
    inputTokens: { type: Number, required: true, default: 0 },
    outputTokens: { type: Number, required: true, default: 0 },
    latencyMs: { type: Number, required: true, default: 0 },
    // 0 when no model call was made (every run slot was busy).
    attempts: { type: Number, required: true, min: 0, max: 2 },
    contextCounts: {
      type: {
        tags: { type: Number, required: true },
        similarTasks: { type: Number, required: true },
      },
      required: true,
      _id: false,
    },
    createdTaskId: { type: Schema.Types.ObjectId },
    expiresAt: { type: Date },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  // Named explicitly so the collection never depends on pluralisation; no Mongoose `timestamps` (injected clock).
  { collection: 'ai_drafts' },
);

draftSchema.index({ ownerId: 1, createdAt: -1 });
draftSchema.index({ traceId: 1 });
// MongoDB removes the draft once `expiresAt` passes; feedback unsets the field to keep the row (DEC-322).
draftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AiDraft = model<AiDraftDoc>('AiDraft', draftSchema);
