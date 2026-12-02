---
doc_type: entity
schema_version: 1.1
produced_by: dev
entity_id: ENT-AI-01
status: Active
implementation_state: Implemented
origin: implemented
design_confidence: Confirmed
generated_at: 2026-12-03
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
implemented_at: 2026-12-03T00:00:00Z
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/models/AiDraft.ts
mapped_from_line: 75
---

# Entity: ai_drafts

## Entity ID

ENT-AI-01

## Status

Active

## Kind

Collection (Mongoose model `AiDraft`, src/models/AiDraft.ts)

## Purpose

One row per quick-add run: the sentence, the draft the assistant produced (or none), its lifecycle status, and the evidence of the run (trace id, model, token counts, latency, attempts, context counts). Never holds the data the assistant was given, only counts of it.

## Columns / Fields

| Name                      | Type       | Constraints                                                          | Notes                                                                        | Confidence |
| ------------------------- | ---------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------- |
| _id                       | ObjectId   | PK                                                                   | exposed as `id`                                                              | Confirmed  |
| ownerId                   | ObjectId   | required                                                             | privacy boundary; set from the session only; every query filters on it       | Confirmed  |
| inputText                 | string     | required, at most 500                                                | the user's sentence; personal data, never logged (redacted) or put in a span | Confirmed  |
| today                     | string     | required, `YYYY-MM-DD`                                               | the client's local date for this run                                         | Confirmed  |
| title                     | string     | optional                                                             | absent on a `needs_human` draft                                              | Confirmed  |
| dueDate                   | string     | optional, `YYYY-MM-DD`                                               | plain string, as on tasks                                                    | Confirmed  |
| priority                  | enum       | optional; `low` `medium` `high`                                      |                                                                              | Confirmed  |
| tagIds                    | ObjectId[] | optional                                                             | only ids the assistant was given                                             | Confirmed  |
| possibleDuplicateOf       | ObjectId   | optional                                                             | only an id from the similar tasks given                                      | Confirmed  |
| status                    | enum       | required; `ready` `needs_human` `confirming` `confirmed` `discarded` | `ready` to `confirming` is an atomic claim                                   | Confirmed  |
| traceId                   | string     | required                                                             | the run span's trace id                                                      | Confirmed  |
| model                     | string     | required                                                             |                                                                              | Confirmed  |
| inputTokens, outputTokens | number     | required, default 0                                                  | summed over the run's CLI calls                                              | Confirmed  |
| latencyMs                 | number     | required, default 0                                                  |                                                                              | Confirmed  |
| attempts                  | number     | required, 0 to 2                                                     | 0 when no model call was made                                                | Confirmed  |
| contextCounts             | object     | required `{ tags, similarTasks }`                                    | counts only, never the data                                                  | Confirmed  |
| createdTaskId             | ObjectId   | optional                                                             | set on confirm                                                               | Confirmed  |
| expiresAt                 | Date       | optional                                                             | createdAt + 90 days; unset when feedback is stored                           | Confirmed  |
| createdAt, updatedAt      | Date       | required                                                             | from the injected clock, as tasks do                                         | Confirmed  |

## Keys & Indexes

- PK: `_id`
- `{ ownerId: 1, createdAt: -1 }`: a user's drafts, newest first.
- `{ traceId: 1 }`: find a draft from a trace id.
- TTL `{ expiresAt: 1 }` with `expireAfterSeconds: 0`: MongoDB deletes the draft once `expiresAt` passes. Storing feedback unsets the field, which keeps the row.
- Migration: none. The collection is new (`ai_drafts`); `tasks` and `tags` are unchanged.

## Relationships

- N—1 users (ENT-AUTH-01) through `ownerId`
- 0..1 tasks (ENT-TASK-01) through `createdTaskId`
- 0..1 ai_feedback (ENT-AI-02) through its `draftId`

## Used by Endpoints

- EP-AI-01 POST /api/ai/quick-add — ../../backend/domains/ai/endpoints/quick-add.md
- EP-AI-02 POST /api/ai/drafts/:id/confirm — ../../backend/domains/ai/endpoints/confirm-draft.md
- EP-AI-03 POST /api/ai/drafts/:id/discard — ../../backend/domains/ai/endpoints/discard-draft.md
- EP-AI-04 POST /api/ai/drafts/:id/feedback — ../../backend/domains/ai/endpoints/record-feedback.md
- EP-AI-05 GET /api/ai/drafts/:id — ../../backend/domains/ai/endpoints/get-draft.md

## Used by Features

- Task-42 AI Quick Add (non-feature track)

## Data Classification / Retention

- Personal data: `inputText` is the user's own free text, private to the owner, never logged and never in a trace. Deleted automatically 90 days after creation unless feedback was sent (then kept for the golden set). Backup follows the rest of the database.

## Open Questions

- None.

## Source References

- Feature: Task-42 AI Quick Add (non-feature track, story)
- Business rules: the assistant never saves a task; a user sees only their own data; the sentence goes only to the AI provider and is never logged
- Decisions: DEC-317 to DEC-357 (DEC-351 to DEC-357 supersede DEC-317, DEC-320, DEC-326, DEC-327, DEC-328)
- Code: src/models/AiDraft.ts:75
- Test: tests/unit/aiModels.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
