// tier: unit
// requires: nothing (reads the committed workflow files from disk)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WORKFLOWS = path.resolve(import.meta.dirname, '..', '..', '.github', 'workflows');
const read = (name: string) => readFileSync(path.join(WORKFLOWS, name), 'utf8');
const lines = (text: string) => text.split('\n').filter((line) => !line.trim().startsWith('#'));

describe('the eval workflow keeps the OAuth token safe (AC-25, R-9, DEC-352)', () => {
  const eval_ = lines(read('eval.yml')).join('\n');

  it('never uses pull_request_target and never continues on error', () => {
    expect(eval_).not.toContain('pull_request_target');
    expect(eval_).not.toContain('continue-on-error');
  });

  it('runs on same-repo pull requests for the assistant paths, weekly and on manual dispatch', () => {
    expect(eval_).toMatch(/pull_request:\s*\n\s*paths:/);
    for (const glob of [
      'src/ai/**',
      'src/lib/aiDraft.ts',
      'src/lib/aiCalendar.ts',
      'src/lib/titleSimilarity.ts',
      'evals/**',
    ]) {
      expect(eval_).toContain(`'${glob}'`);
    }
    expect(eval_).toContain('schedule:');
    expect(eval_).toContain('workflow_dispatch:');
    expect(eval_).toContain('github.event.pull_request.head.repo.full_name == github.repository');
  });

  it('reads the token only from the repo secret, runs npm ci then npm run eval, and uploads the report', () => {
    expect(eval_).toContain('CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}');
    expect(eval_.indexOf('npm ci')).toBeGreaterThan(-1);
    expect(eval_.indexOf('npm run eval')).toBeGreaterThan(eval_.indexOf('npm ci'));
    expect(eval_).toContain('reports/eval/');
  });

  it('keeps the token out of ci.yml', () => {
    expect(read('ci.yml')).not.toContain('CLAUDE_CODE_OAUTH_TOKEN');
  });
});
