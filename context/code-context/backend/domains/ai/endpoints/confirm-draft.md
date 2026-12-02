---
doc_type: endpoint
schema_version: 1.1
produced_by: dev
endpoint_id: EP-AI-02
method: POST
path: /api/ai/drafts/:id/confirm
match_key: 'POST /api/ai/drafts/:id/confirm'
status: Active
implementation_state: Implemented
origin: implemented
generated_at: 2026-12-03
design_confidence: Confirmed
implemented_at: 2026-12-03T00:00:00Z
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/routes/ai.ts
mapped_from_line: 63
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
---

# Endpoint: Confirm Draft

## Endpoint ID

EP-AI-02

## Status

Active

## Method + Path

POST /api/ai/drafts/:id/confirm

## Domain

AI

## Purpose

Apply the user's edits, if any, save the draft as a task and return it (AC-10). The only place a quick-add task is created.

## Trigger

Called by page(s) — see Called by.

## Request

| Field          | Type                 | Required | Notes                         | Confidence                |
| -------------- | -------------------- | -------- | ----------------------------- | ------------------------- |
| edits.title    | string               | no       | the create-task title rule    | Confirmed (Task-42 AC-10) |
| edits.dueDate  | `YYYY-MM-DD` or null | no       | the create-task rule          | Confirmed (Task-42 AC-10) |
| edits.priority | low, medium or high  | no       | the create-task rule          | Confirmed (Task-42 AC-10) |
| edits.tagIds   | string[]             | no       | 0 to 5 of the user's own tags | Confirmed (Task-42 AC-10) |

## Response

- `201 Created` → `{ task: { …the same shape as POST /api/tasks } }`
- `400` → `VALIDATION` with `fields.<name>` as create-task
- `401` no valid session
- `404` → `NOT_FOUND` ("Draft not found."): a malformed id, a missing draft, or another user's draft, all identical (AC-14)
- `409` → `CONFLICT` ("That draft was already added or discarded."): a second confirm, or a draft that is not `ready`
- Response shape: Confirmed (implementation.md section 3)

## Auth

Requires a valid session; the owner is taken from the session, never from the body, and every lookup filters on it.

## Behaviour / Business Rules

- The claim is atomic: `ready` to `confirming` in one conditional update, so two simultaneous confirms create one task and one answers `409`.
- The task is created through the existing create-task path (tag ownership as today). If that fails the claim is reverted to `ready` so the user can retry; on success the draft becomes `confirmed` with `createdTaskId`.
- A `needs_human` draft cannot be confirmed.

## Called by

- PAGE-TASK-01 Task List (the quick-add box lives here; built by the frontend unit, steps 14 to 21) — ../../../../../../../frontend/context/code-context/frontend/pages/task/task-list.md

## Reads / Writes Entities

- Writes ai_drafts — ../../../../database/entities/ai-drafts.md (ENT-AI-01)
- Writes tasks (through the create-task path) — ../../../../database/entities/tasks.md (ENT-TASK-01)
- Reads tags (tag ownership) — ../../../../database/entities/tags.md (ENT-TAG-01)
- Reads sessions (via requireSession) — ../../../../database/entities/sessions.md (ENT-AUTH-02)

## Used by Features

- Task-42 AI Quick Add (non-feature track)

## Integrations

- None.

## Open Questions

- None.

## Source References

- Feature: Task-42 AI Quick Add (non-feature track, story)
- Business rules: the assistant never saves a task; a user sees only their own data; the sentence goes only to the AI provider and is never logged
- Decisions: DEC-317 to DEC-357 (DEC-351 to DEC-357 supersede DEC-317, DEC-320, DEC-326, DEC-327, DEC-328)
- Code: src/routes/ai.ts:63
- Code: src/services/aiDrafts.ts:222
- Test: tests/integration/ai.drafts.integration.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
