---
doc_type: entity
schema_version: 1.1
produced_by: dev
entity_id: ENT-AI-02
status: Active
implementation_state: Implemented
origin: implemented
design_confidence: Confirmed
generated_at: 2026-12-03
implemented_by_commit: 36474597a1032226a890a52e75818256180abb03
mapped_from_commit: 36474597a1032226a890a52e75818256180abb03
implemented_at: 2026-12-03T00:00:00Z
implemented_by_task: TASK-42-AI-QUICK-ADD
mapped_from: src/models/AiFeedback.ts
mapped_from_line: 50
---

# Entity: ai_feedback

## Entity ID

ENT-AI-02

## Status

Active

## Kind

Collection (Mongoose model `AiFeedback`, src/models/AiFeedback.ts)

## Purpose

One verdict per draft, with an optional correction, kept against the draft and its trace id. Bad, unreviewed rows are the input of the golden-set promotion CLI.

## Columns / Fields

| Name             | Type     | Constraints                                     | Notes                          | Confidence |
| ---------------- | -------- | ----------------------------------------------- | ------------------------------ | ---------- |
| _id              | ObjectId | PK                                              | exposed as `id`                | Confirmed  |
| draftId          | ObjectId | required, unique                                | one feedback per draft         | Confirmed  |
| ownerId          | ObjectId | required                                        | set from the session only      | Confirmed  |
| verdict          | enum     | required; `good` `bad`                          |                                | Confirmed  |
| correct          | object   | optional `{ title, dueDate, priority, tagIds }` | each with the create-task rule | Confirmed  |
| traceId          | string   | required                                        | copied from the draft          | Confirmed  |
| reviewed         | boolean  | required, default false                         | set by the promotion CLI       | Confirmed  |
| addedToGoldenSet | boolean  | required, default false                         | set by the promotion CLI       | Confirmed  |
| createdAt        | Date     | required                                        | from the injected clock        | Confirmed  |

## Keys & Indexes

- PK: `_id`
- Unique `{ draftId: 1 }`: a second insert for the same draft fails with a duplicate-key error, which the service answers as `409 CONFLICT`.
- `{ reviewed: 1, verdict: 1 }`: the promotion CLI's query for bad, unreviewed rows.
- Migration: none. The collection is new (`ai_feedback`).

## Relationships

- 1—1 ai_drafts (ENT-AI-01) through `draftId`
- N—1 users (ENT-AUTH-01) through `ownerId`

## Used by Endpoints

- EP-AI-04 POST /api/ai/drafts/:id/feedback — ../../backend/domains/ai/endpoints/record-feedback.md
- EP-AI-05 GET /api/ai/drafts/:id — ../../backend/domains/ai/endpoints/get-draft.md

## Used by Features

- Task-42 AI Quick Add (non-feature track)

## Data Classification / Retention

- Personal data: a correction can hold the user's own text. Private to the owner, never logged. Kept (it is the evidence for the golden set); no automatic deletion.

## Open Questions

- None.

## Source References

- Feature: Task-42 AI Quick Add (non-feature track, story)
- Business rules: the assistant never saves a task; a user sees only their own data; the sentence goes only to the AI provider and is never logged
- Decisions: DEC-317 to DEC-357 (DEC-351 to DEC-357 supersede DEC-317, DEC-320, DEC-326, DEC-327, DEC-328)
- Code: src/models/AiFeedback.ts:50
- Test: tests/unit/aiModels.test.ts
- Runbook: docs/runbooks/ai-quick-add.md
