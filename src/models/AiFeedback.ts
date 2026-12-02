import { model, Schema, type Types } from 'mongoose';
import { PRIORITIES, type TaskPriority } from '../lib/taskFields.js';

export type FeedbackVerdict = 'good' | 'bad';

export interface AiFeedbackDoc {
  draftId: Types.ObjectId;
  ownerId: Types.ObjectId;
  verdict: FeedbackVerdict;
  correct?: {
    title?: string;
    dueDate?: string | null;
    priority?: TaskPriority;
    tagIds?: Types.ObjectId[];
  };
  traceId: string;
  /** Set by the promote CLI after a maintainer looked at a `bad` row. */
  reviewed: boolean;
  addedToGoldenSet: boolean;
  createdAt: Date;
}

const feedbackSchema = new Schema<AiFeedbackDoc>(
  {
    draftId: { type: Schema.Types.ObjectId, required: true },
    ownerId: { type: Schema.Types.ObjectId, required: true },
    verdict: { type: String, enum: ['good', 'bad'], required: true },
    correct: {
      type: {
        title: { type: String },
        dueDate: { type: String },
        priority: { type: String, enum: PRIORITIES },
        tagIds: { type: [Schema.Types.ObjectId], default: undefined },
      },
      default: undefined,
      _id: false,
    },
    traceId: { type: String, required: true },
    reviewed: { type: Boolean, required: true, default: false },
    addedToGoldenSet: { type: Boolean, required: true, default: false },
    createdAt: { type: Date, required: true },
  },
  { collection: 'ai_feedback' },
);

// One feedback per draft: the second insert fails on this index (DEC-333).
feedbackSchema.index({ draftId: 1 }, { unique: true });
feedbackSchema.index({ reviewed: 1, verdict: 1 });

export const AiFeedback = model<AiFeedbackDoc>('AiFeedback', feedbackSchema);
