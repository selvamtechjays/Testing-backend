import type { GoldenCase } from './metrics.js';

export interface CandidateDraft {
  inputText: string;
  today: string;
  title?: string;
  dueDate?: string;
  priority?: 'low' | 'medium' | 'high';
  tagIds?: Array<{ toString(): string }>;
}

export interface CandidateCorrection {
  title?: string;
  dueDate?: string | null;
  priority?: 'low' | 'medium' | 'high';
  tagIds?: Array<{ toString(): string }>;
}

export type PromoteChoice = 'confirm' | 'reject' | 'skip';

/** Placeholder id the maintainer replaces when pasting the line into the golden file. */
export const CANDIDATE_ID = 'QA-NEW';

/**
 * A candidate golden case from a `bad` feedback row. Each corrected field wins; a field the user left alone was
 * right, so the draft's value is kept. `tags` and `pendingTasks` are empty on purpose: a draft stores neither, and
 * the maintainer completes them by hand (DEC-324, DEC-331).
 */
export function buildCandidate(
  draft: CandidateDraft,
  correct: CandidateCorrection = {},
): GoldenCase {
  return {
    id: CANDIDATE_ID,
    category: 'mixed',
    text: draft.inputText,
    today: draft.today,
    tags: [],
    pendingTasks: [],
    expected: {
      dueDate: 'dueDate' in correct ? (correct.dueDate ?? null) : (draft.dueDate ?? null),
      priority: correct.priority ?? draft.priority ?? 'medium',
      tagIds: (correct.tagIds ?? draft.tagIds ?? []).map(String),
      possibleDuplicateOf: null,
    },
  };
}

/** One JSONL line, ready to paste into `evals/golden/quick-add.jsonl`. */
export function formatCandidateLine(candidate: GoldenCase): string {
  return JSON.stringify(candidate);
}

/** The fields to set on the feedback row for a maintainer's choice, or `null` for skip (nothing is written). */
export function feedbackUpdateFor(choice: PromoteChoice): Record<string, boolean> | null {
  if (choice === 'confirm') return { reviewed: true, addedToGoldenSet: true };
  if (choice === 'reject') return { reviewed: true };
  return null;
}

/** Maps a typed answer to a choice; anything unrecognised is skip, so a stray key never writes. */
export function parseChoice(answer: string): PromoteChoice {
  const first = answer.trim().toLowerCase().charAt(0);
  if (first === 'c') return 'confirm';
  if (first === 'r') return 'reject';
  return 'skip';
}
