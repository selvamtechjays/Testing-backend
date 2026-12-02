---
doc_type: endpoint
schema_version: 1.1
produced_by: dev
endpoint_id: EP-AI-04
method: POST
path: /api/ai/drafts/:id/feedback
match_key: 'POST /api/ai/drafts/:id/feedback'
status: Active
implementation_state: Implemented
origin: implemented
generated_at: 2026-12-03
design_confidence: Confirmed
implemented_at: 2026-12-03T00:00:00Z
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/routes/ai.ts
mapped_from_line: 75
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
---

# Endpoint: Record Feedback

## Endpoint ID

EP-AI-04

## Status

Active

## Method + Path

POST /api/ai/drafts/:id/feedback

## Domain

AI

## Purpose

Store a good or bad verdict, with an optional correction, against a draft and its trace id (AC-12). Bad feedback feeds the golden set through the promotion CLI (AC-26).

## Trigger

Called by page(s) — see Called by.

## Request

| Field   | Type            | Required | Notes                                                                    | Confidence                |
| ------- | --------------- | -------- | ------------------------------------------------------------------------ | ------------------------- |
| verdict | `good` or `bad` | yes      | any other value is refused                                               | Confirmed (Task-42 AC-12) |
| correct | object          | no       | `title`, `dueDate`, `priority`, `tagIds`, each with the create-task rule | Confirmed (Task-42 AC-12) |

## Response

- `201 Created` → `{ feedback: { id, verdict, correct, createdAt } }`
- `400` → `VALIDATION` ("Verdict must be good or bad." and the create-task messages for `correct`)
- `401` no valid session
- `404` → `NOT_FOUND`: malformed id, missing draft or another user's draft
- `409` → `CONFLICT`: the draft is not `confirmed` or `discarded` ("Feedback can only be sent after a draft is added or discarded."), or feedback already exists ("Feedback was already sent for this draft.")
- Response shape: Confirmed (implementation.md section 3)

## Auth

Requires a valid session; the owner is taken from the session, never from the body, and every lookup filters on it.

## Behaviour / Business Rules

- One feedback row per draft, enforced by a unique index on `draftId`; a duplicate-key error is the `409`, so two simultaneous sends store one.
- The trace id is copied from the draft. Storing feedback unsets the draft's `expiresAt`, so a draft with feedback is kept (AC-31).

## Called by

- PAGE-TASK-01 Task List (the quick-add box lives here; built by the frontend unit, steps 14 to 21) — ../../../../../../../frontend/context/code-context/frontend/pages/task/task-list.md

## Reads / Writes Entities

- Reads and writes ai_drafts — ../../../../database/entities/ai-drafts.md (ENT-AI-01)
- Writes ai_feedback — ../../../../database/entities/ai-feedback.md (ENT-AI-02)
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
- Code: src/routes/ai.ts:75
- Code: src/services/aiDrafts.ts:288
- Test: tests/integration/ai.drafts.integration.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
