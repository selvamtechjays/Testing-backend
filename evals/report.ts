import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { LATENCY_TARGET_MS, percentile, type MetricResult } from './metrics.js';

export interface EvalReport {
  generatedAt: string;
  model: string;
  cases: number;
  runsPerCase: number;
  runs: number;
  metrics: MetricResult[];
  passed: boolean;
  failedCaseIds: string[];
  /** Reported for AC-32; never part of `passed` (DEC-357). */
  latency: { p95Ms: number; targetMs: number; withinTarget: boolean };
}

export interface ReportInput {
  generatedAt: Date;
  model: string;
  cases: number;
  runsPerCase: number;
  metrics: MetricResult[];
  failedCaseIds: string[];
  latenciesMs: number[];
}

/** Builds the report object from the run's results. */
export function buildReport(input: ReportInput): EvalReport {
  const p95Ms = percentile(input.latenciesMs, 0.95);
  return {
    generatedAt: input.generatedAt.toISOString(),
    model: input.model,
    cases: input.cases,
    runsPerCase: input.runsPerCase,
    runs: input.latenciesMs.length,
    metrics: input.metrics,
    passed: input.metrics.every((metric) => metric.passed),
    failedCaseIds: input.failedCaseIds,
    latency: { p95Ms, targetMs: LATENCY_TARGET_MS, withinTarget: p95Ms <= LATENCY_TARGET_MS },
  };
}

const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

/** The report as Markdown: values against floors, failed case ids, latency as information. */
export function renderMarkdown(report: EvalReport): string {
  const rows = report.metrics.map(
    (metric) =>
      `| ${metric.name} | ${pct(metric.value)} | ${pct(metric.floor)} | ${metric.passed ? 'pass' : 'FAIL'} | ${metric.total} |`,
  );
  const failed = report.failedCaseIds.length === 0 ? 'none' : report.failedCaseIds.join(', ');
  const within = report.latency.withinTarget ? 'within' : 'over';
  return [
    `# Quick-add eval ${report.generatedAt}`,
    '',
    `Model \`${report.model}\`, ${report.cases} cases x ${report.runsPerCase} runs = ${report.runs} runs.`,
    `Result: **${report.passed ? 'PASS' : 'FAIL'}**`,
    '',
    '| Metric | Value | Floor | Result | Runs |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
    '',
    `Failed cases: ${failed}`,
    '',
    `Latency (information, not gated): p95 ${report.latency.p95Ms} ms against a ${report.latency.targetMs} ms target (${within}).`,
    '',
  ].join('\n');
}

/** Writes `<dir>/<timestamp>.json` and `.md`, and returns both paths. No case sentence is written here. */
export async function writeReport(
  dir: string,
  report: EvalReport,
): Promise<{ json: string; markdown: string }> {
  await mkdir(dir, { recursive: true });
  const stamp = report.generatedAt.replace(/[:.]/g, '-');
  const json = path.join(dir, `${stamp}.json`);
  const markdown = path.join(dir, `${stamp}.md`);
  await writeFile(json, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(markdown, renderMarkdown(report), 'utf8');
  return { json, markdown };
}
