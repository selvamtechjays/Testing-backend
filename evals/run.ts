import { randomBytes } from 'node:crypto';
import { createClaudeCliClient } from '../src/ai/claudeCliClient.js';
import { createRunSemaphore } from '../src/ai/limits.js';
import { runQuickAdd } from '../src/ai/quickAddAgent.js';
import { createTracing } from '../src/ai/tracing.js';
import { loadConfig, type AppConfig } from '../src/config/env.js';
import { fixtureContext } from './fixtureContext.js';
import { loadGolden } from './golden.js';
import {
  allFloorsMet,
  computeMetrics,
  failedCaseIds,
  type CaseRun,
  type GoldenCase,
} from './metrics.js';
import { buildReport, renderMarkdown, writeReport } from './report.js';

/** Each case is run this many times and the runs are pooled (DEC-335). */
const RUNS_PER_CASE = 3;
/** CLI processes alive at once during the eval; matches the app's own cap. */
const EVAL_CONCURRENCY = 3;
const REPORT_DIR = 'reports/eval';

interface Job {
  goldenCase: GoldenCase;
}

function randomDraftId(): string {
  return randomBytes(12).toString('hex');
}

async function runOnce(
  goldenCase: GoldenCase,
  shared: ReturnType<typeof sharedDeps>,
): Promise<CaseRun> {
  const result = await runQuickAdd({
    text: goldenCase.text,
    today: goldenCase.today,
    draftId: randomDraftId(),
    client: shared.client,
    contextSource: fixtureContext(goldenCase),
    tracer: shared.tracer,
    semaphore: shared.semaphore,
    now: () => new Date(),
  });
  return {
    caseId: goldenCase.id,
    status: result.status,
    ...(result.draft ? { draft: result.draft } : {}),
    latencyMs: result.latencyMs,
  };
}

function sharedDeps(config: AppConfig) {
  return {
    client: createClaudeCliClient({
      cliPath: config.aiCliPath,
      model: config.aiModel,
      oauthToken: config.claudeOauthToken,
      baseEnv: config.aiCliBaseEnv,
    }),
    tracer: createTracing({ aiTraceExporter: 'none', aiTraceFile: '' }).tracer,
    semaphore: createRunSemaphore(EVAL_CONCURRENCY),
  };
}

/** Runs the jobs with at most EVAL_CONCURRENCY in flight; results keep the job order. */
async function runPool(jobs: Job[], worker: (job: Job) => Promise<CaseRun>): Promise<CaseRun[]> {
  const results: CaseRun[] = new Array<CaseRun>(jobs.length);
  let next = 0;
  async function lane(): Promise<void> {
    while (next < jobs.length) {
      const index = next;
      next += 1;
      results[index] = await worker(jobs[index] as Job);
    }
  }
  await Promise.all(Array.from({ length: EVAL_CONCURRENCY }, lane));
  return results;
}

/** Runs the whole golden set through the real agent and CLI; the exit code is non-zero on any floor miss. */
async function main(): Promise<number> {
  const config = loadConfig();
  if (!config.claudeOauthToken) {
    process.stderr.write('CLAUDE_CODE_OAUTH_TOKEN is not set; the eval needs the real agent.\n');
    return 1;
  }
  const cases = await loadGolden();
  const shared = sharedDeps(config);
  const jobs: Job[] = cases.flatMap((goldenCase) =>
    Array.from({ length: RUNS_PER_CASE }, () => ({ goldenCase })),
  );
  const runs = await runPool(jobs, (job) => runOnce(job.goldenCase, shared));
  const metrics = computeMetrics(cases, runs);
  const report = buildReport({
    generatedAt: new Date(),
    model: config.aiModel,
    cases: cases.length,
    runsPerCase: RUNS_PER_CASE,
    metrics,
    failedCaseIds: failedCaseIds(cases, runs),
    latenciesMs: runs.map((run) => run.latencyMs),
  });
  const written = await writeReport(REPORT_DIR, report);
  process.stdout.write(`${renderMarkdown(report)}\nReport: ${written.markdown}\n`);
  return allFloorsMet(metrics) ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`Eval failed: ${error instanceof Error ? error.name : 'error'}\n`);
    process.exit(1);
  },
);
