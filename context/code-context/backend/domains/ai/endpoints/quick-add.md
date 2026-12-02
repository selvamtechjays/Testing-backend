---
doc_type: endpoint
schema_version: 1.1
produced_by: dev
endpoint_id: EP-AI-01
method: POST
path: /api/ai/quick-add
match_key: 'POST /api/ai/quick-add'
status: Active
implementation_state: Implemented
origin: implemented
generated_at: 2026-12-03
design_confidence: Confirmed
implemented_at: 2026-12-03T00:00:00Z
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/routes/ai.ts
mapped_from_line: 57
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
---

# Endpoint: Quick Add Draft

## Endpoint ID

EP-AI-01

## Status

Active

## Method + Path

POST /api/ai/quick-add

## Domain

AI

## Purpose

Turn one typed sentence into a draft task for the signed-in user to review (AC-1). The assistant only drafts; nothing is saved as a task (AC-8). Called when the user presses Enter in the quick-add box.

## Trigger

Called by page(s) — see Called by.

## Request

| Field | Type         | Required | Notes                                         | Confidence                     |
| ----- | ------------ | -------- | --------------------------------------------- | ------------------------------ |
| text  | string       | yes      | trimmed; 1 to 500 characters after the trim   | Confirmed (Task-42 AC-1)       |
| today | `YYYY-MM-DD` | yes      | the client's local date; a real calendar date | Confirmed (Task-42 AC-1, AC-3) |

## Response

- `200 OK` → `{ draft: { id, title, dueDate, priority, tagIds, possibleDuplicateOf, status: "ready" | "needs_human", traceId } }`. A `needs_human` draft is also `200`: a provider failure, a timeout, an invalid answer after the one retry, or every run slot busy is never a 5xx (AC-7, AC-33).
- `400` → `{ error: { code: "VALIDATION", fields } }`: `text` ("Type a sentence of 1 to 500 characters.") or `today` ("Send today's date as YYYY-MM-DD.")
- `401` no valid session
- `429` → `RATE_LIMITED` ("You're adding quickly. Try again in a minute.") with `Retry-After`: 10 quick adds per user per minute
- Response shape: Confirmed (implementation.md section 3)

## Auth

Requires a valid session; the owner is taken from the session, never from the body, and every lookup filters on it.

## Behaviour / Business Rules

- The server looks up the owner's tags and up to 5 of the owner's pending tasks with a similar title (score at least 0.5) and puts them in the prompt; the agent has no tools (AC-5, AC-6, AC-9, AC-29).
- The Claude Code CLI runs headless, once per attempt: at most 2 attempts (one corrective retry only after an invalid answer), a hard 30 second deadline that kills the process tree, at most 3 CLI processes at once, never queued (AC-28).
- The answer is checked against a strict schema and against the context given: a tag id or duplicate id that was not given makes it invalid (AC-27). A half-formed draft is never returned.
- The draft is stored with trace id, model, token counts, latency, attempts and context counts (AC-16, AC-31). The sentence is stored on the draft and never logged or put in a span (AC-34).
- One `invoke_agent` span per run and one `chat` span per CLI call (AC-30).

## Called by

- PAGE-TASK-01 Task List (the quick-add box lives here; built by the frontend unit, steps 14 to 21) — ../../../../../../../frontend/context/code-context/frontend/pages/task/task-list.md

## Reads / Writes Entities

- Reads tags — ../../../../database/entities/tags.md (ENT-TAG-01)
- Reads tasks — ../../../../database/entities/tasks.md (ENT-TASK-01), pending tasks only
- Writes ai_drafts — ../../../../database/entities/ai-drafts.md (ENT-AI-01)
- Reads sessions (via requireSession) — ../../../../database/entities/sessions.md (ENT-AUTH-02)

## Used by Features

- Task-42 AI Quick Add (non-feature track)

## Integrations

- The Claude Code CLI (INT-007): child process, OAuth token from `CLAUDE_CODE_OAUTH_TOKEN`, sentence sent on stdin only.

## Open Questions

- None.

## Source References

- Feature: Task-42 AI Quick Add (non-feature track, story)
- Business rules: the assistant never saves a task; a user sees only their own data; the sentence goes only to the AI provider and is never logged
- Decisions: DEC-317 to DEC-357 (DEC-351 to DEC-357 supersede DEC-317, DEC-320, DEC-326, DEC-327, DEC-328)
- Code: src/routes/ai.ts:57
- Code: src/services/aiDrafts.ts:123
- Test: tests/integration/ai.quick-add.integration.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
