# Quick-add evals

Measures how well the quick-add agent turns a sentence into a draft. It calls the real Claude Code CLI, so it needs
`CLAUDE_CODE_OAUTH_TOKEN` in the environment (never in a file) and uses subscription usage.

```
npm run eval            # run the golden set, write reports/eval/, fail under a floor
npm run eval:promote    # review bad user feedback and print candidate golden lines
```

## Files

| File                         | What it is                                                              |
| ---------------------------- | ----------------------------------------------------------------------- |
| `golden/quick-add.jsonl`     | 36 labelled cases: sentence, today, tags, pending tasks, expected draft |
| `golden.ts`                  | Loads and validates the golden file                                     |
| `fixtureContext.ts`          | Feeds a case's tags and pending tasks to the agent as the server would  |
| `metrics.ts`                 | The four metrics and their floors                                       |
| `report.ts`                  | JSON and Markdown report                                                |
| `run.ts`                     | The runner: 3 runs per case pooled, 3 CLI processes at once             |
| `promote.ts`, `candidate.ts` | Feedback review: turns a bad draft plus its correction into a candidate |

## Metrics and floors

| Metric            | Floor | Meaning                                                              |
| ----------------- | ----- | -------------------------------------------------------------------- |
| Due-date accuracy | 0.85  | The draft's due date equals the label                                |
| Priority accuracy | 0.85  | The draft's priority equals the label                                |
| Grounding         | 0.95  | Tags and duplicate id come only from the context the server supplied |
| Task completion   | 0.98  | The run produced a valid draft rather than `needs_human`             |

p95 latency is shown for information against a 15 second target and never fails the run.

## Adding a case

Append one JSON line to the golden file. Tag and task ids are 24 hex characters. Keep the category minimums: 8
relative-date, 4 duplicate, 4 no-tag-fits, 3 prompt-injection. `tests/unit/goldenSet.test.ts` checks the file, with no
model call, and that every labelled duplicate is reachable through the real similarity rule.

See `docs/runbooks/ai-quick-add.md` for the token, the workflow and retention.
