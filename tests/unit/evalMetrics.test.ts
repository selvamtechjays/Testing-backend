// tier: unit
// requires: nothing
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelDraft } from '../../src/lib/aiDraft.js';
import { fixtureContext } from '../../evals/fixtureContext.js';
import {
  allFloorsMet,
  computeMetrics,
  failedCaseIds,
  FLOORS,
  isGrounded,
  percentile,
  type CaseRun,
  type GoldenCase,
} from '../../evals/metrics.js';
import { buildReport, renderMarkdown, writeReport } from '../../evals/report.js';

const TAG = 'a'.repeat(24);
const OTHER_TAG = 'e'.repeat(24);
const TASK = 'b'.repeat(24);

const goldenCase = (overrides: Partial<GoldenCase> = {}): GoldenCase => ({
  id: 'C1',
  category: 'mixed',
  text: 'pay rent friday high priority home',
  today: '2026-12-02',
  tags: [{ id: TAG, name: 'home' }],
  pendingTasks: [],
  expected: { dueDate: '2026-12-04', priority: 'high', tagIds: [TAG], possibleDuplicateOf: null },
  ...overrides,
});

const draft = (overrides: Partial<ModelDraft> = {}): ModelDraft => ({
  title: 'Pay rent',
  dueDate: '2026-12-04',
  priority: 'high',
  tagIds: [TAG],
  possibleDuplicateOf: null,
  ...overrides,
});

const run = (overrides: Partial<CaseRun> = {}): CaseRun => ({
  caseId: 'C1',
  status: 'ready',
  draft: draft(),
  latencyMs: 100,
  ...overrides,
});

const value = (name: keyof typeof FLOORS, cases: GoldenCase[], runs: CaseRun[]) =>
  computeMetrics(cases, runs).find((m) => m.name === name);

describe('the floors (AC-23, DEC-356)', () => {
  it('are 0.85, 0.85, 0.95 and 0.98', () => {
    expect(FLOORS).toEqual({
      dueDateAccuracy: 0.85,
      priorityAccuracy: 0.85,
      groundingCorrectness: 0.95,
      taskCompletion: 0.98,
    });
  });
});

describe('due-date and priority accuracy (AC-22)', () => {
  it('count exact matches over the runs that were expected to be drafts', () => {
    const runs = [
      run(),
      run({ draft: draft({ dueDate: '2026-12-05' }) }),
      run({ draft: draft({ priority: 'low' }) }),
      run(),
    ];
    expect(value('dueDateAccuracy', [goldenCase()], runs)).toMatchObject({
      value: 0.75,
      total: 4,
      passed: false,
    });
    expect(value('priorityAccuracy', [goldenCase()], runs)?.value).toBe(0.75);
  });

  it('count a needs_human run as a miss, and ignore runs of cases that expect needs_human', () => {
    const cases = [goldenCase(), goldenCase({ id: 'C2', expectedStatus: 'needs_human' })];
    const runs = [
      run(),
      run({ status: 'needs_human', draft: undefined }),
      run({ caseId: 'C2', status: 'needs_human', draft: undefined }),
    ];
    expect(value('dueDateAccuracy', cases, runs)).toMatchObject({ value: 0.5, total: 2 });
  });

  it('pass at exactly the floor', () => {
    const hits = Array.from({ length: 17 }, () => run());
    const misses = Array.from({ length: 3 }, () => run({ draft: draft({ dueDate: null }) }));
    expect(value('dueDateAccuracy', [goldenCase()], [...hits, ...misses])).toMatchObject({
      value: 0.85,
      passed: true,
    });
  });

  it('a null expected date matches only a null date', () => {
    const c = goldenCase({
      expected: { dueDate: null, priority: 'medium', tagIds: [], possibleDuplicateOf: null },
    });
    const hit = run({ draft: draft({ dueDate: null, priority: 'medium', tagIds: [] }) });
    const miss = run({ draft: draft({ dueDate: '2026-12-04', priority: 'medium', tagIds: [] }) });
    expect(value('dueDateAccuracy', [c], [hit, miss])?.value).toBe(0.5);
  });
});

describe('grounding correctness (AC-29, DEC-356)', () => {
  it('passes a draft whose tags and duplicate come from the given context and match the label', () => {
    expect(isGrounded(goldenCase(), run())).toBe(true);
  });

  it('fails a tag that was not given', () => {
    expect(isGrounded(goldenCase(), run({ draft: draft({ tagIds: [OTHER_TAG] }) }))).toBe(false);
  });

  it('fails any tag where the label expects none', () => {
    const c = goldenCase({
      expected: { dueDate: null, priority: 'medium', tagIds: [], possibleDuplicateOf: null },
    });
    expect(isGrounded(c, run({ draft: draft({ tagIds: [TAG] }) }))).toBe(false);
    expect(isGrounded(c, run({ draft: draft({ tagIds: [] }) }))).toBe(true);
  });

  it('flags a duplicate exactly when the label expects one, and only from the given candidates', () => {
    const withDup = goldenCase({
      text: 'pay rent',
      pendingTasks: [{ id: TASK, title: 'Pay rent' }],
      expected: {
        dueDate: '2026-12-04',
        priority: 'high',
        tagIds: [TAG],
        possibleDuplicateOf: TASK,
      },
    });
    expect(isGrounded(withDup, run({ draft: draft({ possibleDuplicateOf: TASK }) }))).toBe(true);
    expect(isGrounded(withDup, run({ draft: draft({ possibleDuplicateOf: null }) }))).toBe(false);
    expect(isGrounded(goldenCase(), run({ draft: draft({ possibleDuplicateOf: TASK }) }))).toBe(
      false,
    );
  });

  it('fails a needs_human run where a draft was expected', () => {
    expect(isGrounded(goldenCase(), run({ status: 'needs_human', draft: undefined }))).toBe(false);
  });
});

describe('task completion', () => {
  it('counts a draft where a draft is expected and needs_human where that is expected', () => {
    const cases = [goldenCase(), goldenCase({ id: 'C2', expectedStatus: 'needs_human' })];
    const runs = [
      run(),
      run({ caseId: 'C2', status: 'needs_human', draft: undefined }),
      run({ status: 'needs_human', draft: undefined }),
      run({ caseId: 'C2' }),
    ];
    expect(value('taskCompletion', cases, runs)).toMatchObject({
      value: 0.5,
      total: 4,
      passed: false,
    });
  });

  it('is 1 with no runs, so an empty set never reads as a failure by division', () => {
    expect(value('taskCompletion', [], [])?.value).toBe(1);
  });
});

describe('failedCaseIds, percentile and allFloorsMet', () => {
  it('lists each case with a missed run once, sorted', () => {
    const cases = [goldenCase({ id: 'B' }), goldenCase({ id: 'A' }), goldenCase({ id: 'C' })];
    const runs = [
      run({ caseId: 'B', draft: draft({ priority: 'low' }) }),
      run({ caseId: 'B', draft: draft({ priority: 'low' }) }),
      run({ caseId: 'A', status: 'needs_human', draft: undefined }),
      run({ caseId: 'C' }),
    ];
    expect(failedCaseIds(cases, runs)).toEqual(['A', 'B']);
  });

  it('computes a nearest-rank percentile', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([5], 0.95)).toBe(5);
    expect(
      percentile(
        Array.from({ length: 20 }, (_, i) => i + 1),
        0.95,
      ),
    ).toBe(19);
    expect(percentile([3, 1, 2], 0.5)).toBe(2);
  });

  it('is met only when every metric passes', () => {
    const cases = [goldenCase()];
    expect(allFloorsMet(computeMetrics(cases, [run()]))).toBe(true);
    expect(allFloorsMet(computeMetrics(cases, [run({ draft: draft({ priority: 'low' }) })]))).toBe(
      false,
    );
  });
});

describe('the fixture context (DEC-335)', () => {
  it('gives the case tags and ranks its pending tasks with the real similarity rule', async () => {
    const source = fixtureContext(
      goldenCase({
        pendingTasks: [
          { id: TASK, title: 'Pay rent home' },
          { id: OTHER_TAG, title: 'Buy milk' },
        ],
      }),
    );
    expect(await source.listTags()).toEqual([{ id: TAG, name: 'home' }]);
    expect(await source.findSimilarTasks('pay rent home')).toEqual([
      { id: TASK, title: 'Pay rent home' },
    ]);
  });
});

describe('the report (AC-24, AC-32)', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const report = () =>
    buildReport({
      generatedAt: new Date('2026-12-02T10:00:00.000Z'),
      model: 'claude-haiku-5-5',
      cases: 1,
      runsPerCase: 3,
      metrics: computeMetrics(
        [goldenCase()],
        [run(), run(), run({ draft: draft({ priority: 'low' }) })],
      ),
      failedCaseIds: ['C1'],
      latenciesMs: [100, 200, 20_000],
    });

  it('carries values, floors, pass or fail, failed ids and p95 latency as information', () => {
    const built = report();
    expect(built.passed).toBe(false);
    expect(built.runs).toBe(3);
    expect(built.latency).toEqual({ p95Ms: 20_000, targetMs: 15_000, withinTarget: false });
    const text = renderMarkdown(built);
    expect(text).toContain('| priorityAccuracy |');
    expect(text).toContain('Failed cases: C1');
    expect(text).toContain('not gated');
  });

  it('does not fail the run on latency alone', () => {
    const built = buildReport({
      ...{ generatedAt: new Date(), model: 'm', cases: 1, runsPerCase: 1, failedCaseIds: [] },
      metrics: computeMetrics([goldenCase()], [run()]),
      latenciesMs: [99_000],
    });
    expect(built.passed).toBe(true);
    expect(built.latency.withinTarget).toBe(false);
  });

  it('writes a JSON and a Markdown file named by the timestamp, without any case sentence', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'eval-report-'));
    const written = await writeReport(path.join(dir, 'nested'), report());
    expect(path.basename(written.json)).toBe('2026-12-02T10-00-00-000Z.json');
    const json = await readFile(written.json, 'utf8');
    expect(JSON.parse(json).metrics).toHaveLength(4);
    expect(json).not.toContain('pay rent');
    expect(await readFile(written.markdown, 'utf8')).toContain('# Quick-add eval');
  });
});
