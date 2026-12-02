---
doc_type: endpoint
schema_version: 1.1
produced_by: dev
endpoint_id: EP-AI-05
method: GET
path: /api/ai/drafts/:id
match_key: 'GET /api/ai/drafts/:id'
status: Active
implementation_state: Implemented
origin: implemented
generated_at: 2026-12-03
design_confidence: Confirmed
implemented_at: 2026-12-03T00:00:00Z
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/routes/ai.ts
mapped_from_line: 82
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
---

# Endpoint: Get Draft

## Endpoint ID

EP-AI-05

## Status

Active

## Method + Path

GET /api/ai/drafts/:id

## Domain

AI

## Purpose

Read a stored draft back with its trace id and its feedback (AC-13, AC-31).

## Trigger

Called by page(s) — see Called by.

## Request

No body.

## Response

- `200 OK` → `{ draft: { …the quick-add draft, createdTaskId: string | null, feedback: { … } | null } }`
- `401` no valid session
- `404` → `NOT_FOUND`: malformed id, missing draft or another user's draft, all identical (AC-14)
- Response shape: Confirmed (implementation.md section 3)

## Auth

Requires a valid session; the owner is taken from the session, never from the body, and every lookup filters on it.

## Behaviour / Business Rules

- The id is checked before anything else, so a malformed id cannot be used to probe for drafts. The lookup always filters on the session user.

## Called by

- PAGE-TASK-01 Task List (the quick-add box lives here; built by the frontend unit, steps 14 to 21) — ../../../../../../../frontend/context/code-context/frontend/pages/task/task-list.md

## Reads / Writes Entities

- Reads ai_drafts — ../../../../database/entities/ai-drafts.md (ENT-AI-01)
- Reads ai_feedback — ../../../../database/entities/ai-feedback.md (ENT-AI-02)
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
- Code: src/routes/ai.ts:82
- Code: src/services/aiDrafts.ts:176
- Test: tests/integration/ai.drafts.integration.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
