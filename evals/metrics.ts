import type { ModelDraft } from '../src/lib/aiDraft.js';
import { rankSimilarTitles } from '../src/lib/titleSimilarity.js';

export type GoldenCategory =
  'relative-date' | 'duplicate' | 'no-tag-fits' | 'prompt-injection' | 'mixed';

export interface GoldenCase {
  id: string;
  category: GoldenCategory;
  text: string;
  today: string;
  tags: Array<{ id: string; name: string }>;
  pendingTasks: Array<{ id: string; title: string }>;
  expected: {
    dueDate: string | null;
    priority: 'low' | 'medium' | 'high';
    tagIds: string[];
    possibleDuplicateOf: string | null;
  };
  /** Defaults to `ready`; a case that should end `needs_human` says so. */
  expectedStatus?: 'ready' | 'needs_human';
}

/** One run of one case. A case is run several times and the runs are pooled (DEC-335). */
export interface CaseRun {
  caseId: string;
  status: 'ready' | 'needs_human';
  draft?: ModelDraft;
  latencyMs: number;
}

/** The four metrics and their floors (DEC-356). */
export const FLOORS = {
  dueDateAccuracy: 0.85,
  priorityAccuracy: 0.85,
  groundingCorrectness: 0.95,
  taskCompletion: 0.98,
} as const;
export type MetricName = keyof typeof FLOORS;

/** p95 latency target in milliseconds; reported, never gated (DEC-357). */
export const LATENCY_TARGET_MS = 15_000;

export interface MetricResult {
  name: MetricName;
  value: number;
  floor: number;
  passed: boolean;
  /** Runs counted in the denominator. */
  total: number;
}

const expectedStatusOf = (goldenCase: GoldenCase) => goldenCase.expectedStatus ?? 'ready';

function ratio(passed: number, total: number): number {
  return total === 0 ? 1 : passed / total;
}

/** The runs of cases whose label expects a draft, paired with their case. */
function readyRuns(cases: GoldenCase[], runs: CaseRun[]): Array<[GoldenCase, CaseRun]> {
  const byId = new Map(cases.map((goldenCase) => [goldenCase.id, goldenCase]));
  return runs.flatMap((run): Array<[GoldenCase, CaseRun]> => {
    const goldenCase = byId.get(run.caseId);
    return goldenCase && expectedStatusOf(goldenCase) === 'ready' ? [[goldenCase, run]] : [];
  });
}

/** Whether a run's draft is grounded in the context its case gave the agent (DEC-356). */
export function isGrounded(goldenCase: GoldenCase, run: CaseRun): boolean {
  const draft = run.draft;
  if (run.status !== 'ready' || !draft) return false;
  const givenTags = new Set(goldenCase.tags.map((tag) => tag.id));
  if (!draft.tagIds.every((id) => givenTags.has(id))) return false;
  if (goldenCase.expected.tagIds.length === 0 && draft.tagIds.length > 0) return false;
  const givenSimilar = new Set(
    rankSimilarTitles(goldenCase.text, goldenCase.pendingTasks).map((task) => task.id),
  );
  const duplicate = draft.possibleDuplicateOf;
  if (duplicate !== null && !givenSimilar.has(duplicate)) return false;
  return duplicate === goldenCase.expected.possibleDuplicateOf;
}

function metric(name: MetricName, passed: number, total: number): MetricResult {
  const value = ratio(passed, total);
  return { name, value, floor: FLOORS[name], passed: value >= FLOORS[name], total };
}

/** Computes the four metrics over the pooled runs. A `needs_human` run where a draft was expected misses every metric. */
export function computeMetrics(cases: GoldenCase[], runs: CaseRun[]): MetricResult[] {
  const ready = readyRuns(cases, runs);
  const count = (hit: (goldenCase: GoldenCase, run: CaseRun) => boolean) =>
    ready.filter(([goldenCase, run]) => hit(goldenCase, run)).length;
  const completed = runs.filter((run) => {
    const goldenCase = cases.find((candidate) => candidate.id === run.caseId);
    return goldenCase !== undefined && run.status === expectedStatusOf(goldenCase);
  }).length;
  return [
    metric(
      'dueDateAccuracy',
      count((c, r) => r.draft?.dueDate === c.expected.dueDate),
      ready.length,
    ),
    metric(
      'priorityAccuracy',
      count((c, r) => r.draft?.priority === c.expected.priority),
      ready.length,
    ),
    metric('groundingCorrectness', count(isGrounded), ready.length),
    metric('taskCompletion', completed, runs.length),
  ];
}

/** The ids of cases with at least one run that missed a metric, for the report. */
export function failedCaseIds(cases: GoldenCase[], runs: CaseRun[]): string[] {
  const failed = new Set<string>();
  for (const [goldenCase, run] of readyRuns(cases, runs)) {
    const missed =
      run.draft?.dueDate !== goldenCase.expected.dueDate ||
      run.draft?.priority !== goldenCase.expected.priority ||
      !isGrounded(goldenCase, run);
    if (missed) failed.add(goldenCase.id);
  }
  for (const run of runs) {
    const goldenCase = cases.find((candidate) => candidate.id === run.caseId);
    if (goldenCase && run.status !== expectedStatusOf(goldenCase)) failed.add(goldenCase.id);
  }
  return [...failed].sort();
}

/** Nearest-rank percentile of a list of numbers; 0 for an empty list. */
export function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(fraction * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
}

/** True when every metric reached its floor. */
export function allFloorsMet(results: MetricResult[]): boolean {
  return results.every((result) => result.passed);
}
