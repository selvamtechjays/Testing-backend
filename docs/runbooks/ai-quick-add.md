# Runbook: AI quick add

Quick add turns one typed sentence into a draft task (title, due date, priority, tags, possible duplicate). The user
reviews the draft; nothing becomes a task until they confirm. The agent is the pinned Claude Code CLI, run headless as a
child process with no tools. The server hands it the user's tags and up to 5 similar pending tasks inside the prompt.

## Settings

All are read by `src/config/env.ts`, the only reader of `process.env`. Every one is optional.

| Variable                  | Default                | Meaning                                                                                   |
| ------------------------- | ---------------------- | ----------------------------------------------------------------------------------------- |
| `CLAUDE_CODE_OAUTH_TOKEN` | none                   | The subscription token the CLI signs in with. Without it every quick add is `needs_human` |
| `AI_MODEL`                | `claude-haiku-5-5`     | Model name passed to the CLI                                                              |
| `AI_PROVIDER`             | `cli`                  | `cli` or `fake`. `fake` is refused when `NODE_ENV=production`                             |
| `AI_CLI_PATH`             | the installed CLI      | Override only to point at a different binary                                              |
| `AI_TRACE_EXPORTER`       | `file`                 | `file` (JSONL), `console` or `none`                                                       |
| `AI_TRACE_FILE`           | `logs/ai-traces.jsonl` | Where the `file` exporter appends                                                         |

The server logs one warning, with no value, when the token is missing.

## The token

It is a personal subscription token for this test app, not a service credential.

1. On a machine signed in to the subscription, run `claude setup-token` and copy what it prints.
2. Set it as the `CLAUDE_CODE_OAUTH_TOKEN` environment variable of the server process, and as the repository secret
   `CLAUDE_CODE_OAUTH_TOKEN` (Settings, Secrets and variables, Actions).
3. Never write it to a file, a commit, a log or a chat. Gitleaks scans every commit.
4. To rotate: run `claude setup-token` again, replace both places and restart the server. Revoke the old one in the account.

The child process gets only an allowlist of environment variables (`src/config/cliEnvAllowlist.ts`), so no other secret
reaches it.

## Reading a trace

Every draft stores a `traceId`. With the `file` exporter:

```
grep <traceId> logs/ai-traces.jsonl
```

Each line is one span. A run has one `invoke_agent` span and one `chat` span per CLI call (at most 2: a second call only
follows an invalid answer). Attributes follow the OTel GenAI names (`gen_ai.operation.name`, `gen_ai.request.model`,
`gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`). The sentence is never in a span or a log line; the stored
draft holds it. The file is appended to and never rotated; rotate or prune it with the host's log tooling.

## Usage per quick add

Each row in `ai_drafts` stores `inputTokens`, `outputTokens`, `latencyMs`, `attempts`, `model` and `contextCounts`.
Sum them in Mongo to see usage over a period. `attempts: 0` means every run slot was busy and no model call was made.

## Failure behaviour

Every failure (no token, timeout at 30 seconds, invalid answer twice, all 3 run slots busy) returns HTTP 200 with a
draft whose status is `needs_human`; the user adds the task by hand. The rate limit is 10 quick adds per user per
minute (HTTP 429 with `Retry-After`).

## Retention

`ai_drafts` rows are deleted 90 days after creation by a Mongo TTL index on `expiresAt`. Saving feedback on a draft
removes `expiresAt`, so a draft with feedback is kept.

## Eval

`npm run eval` runs the 36-case golden set (`evals/golden/quick-add.jsonl`) three times each against the real CLI, so it
needs the token and uses subscription usage (108 calls). It writes `reports/eval/` and exits non-zero when a metric is
under its floor: due date 0.85, priority 0.85, grounding 0.95, task completion 0.98. The p95 latency is reported for
information (target 15 seconds) and does not fail the run. See `evals/README.md`.

`.github/workflows/eval.yml` runs it on same-repo pull requests that touch the assistant paths, every Monday at 06:00
UTC, and on manual dispatch. To make it block merges, add the `eval` job as a required status check in the branch
protection rules. A path-filtered required check stays pending on pull requests that never trigger it; if that is a
problem, drop the path filter first.

## Feedback to golden set

Users can mark a draft good or bad, with a correction. `npm run eval:promote` lists the `bad`, unreviewed rows one at
a time, prints a candidate golden line, and asks you to add, reject or skip it. It never edits the golden file: paste the
printed line in by hand and review it.

## Upgrading the CLI

The CLI is pinned to an exact version in `package.json`. To upgrade: change the version, run `npm install`, then run
`npm run eval` and compare with the previous report before merging. The flags and the JSON result shape the client
depends on are in `src/ai/claudeCliClient.ts`; a flag rename shows up there first.

## Not yet decided

An error-tracking vendor. Process-level errors and request errors already go through one logging path each
(`src/lib/processErrors.ts`, `src/middleware/errorHandler.ts`); adding a vendor SDK is one edit in each.
