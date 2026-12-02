// tier: contract
// requires: nothing (the guard refuses before any database access; no DB, no network)
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createFixedWindowCounter } from '../../src/middleware/rateLimit.js';
import { unauthenticatedSchema } from '../support/authSchemas.js';
import { aiRateLimitedSchema, draftSuccessSchema } from '../support/aiSchemas.js';
import { expectMatchesSchema } from '../support/contract.js';
import { createTestApp } from '../support/createTestApp.js';

const ID = 'a'.repeat(24);

describe('contract: /api/ai/* with no session (EP-AI-01..05)', () => {
  it.each([
    ['POST', '/api/ai/quick-add', { text: 'buy milk', today: '2026-03-01' }],
    ['POST', `/api/ai/drafts/${ID}/confirm`, {}],
    ['POST', `/api/ai/drafts/${ID}/discard`, undefined],
    ['POST', `/api/ai/drafts/${ID}/feedback`, { verdict: 'good' }],
    ['GET', `/api/ai/drafts/${ID}`, undefined],
    ['POST', '/api/ai/drafts/not-an-id/confirm', {}],
  ] as const)('%s %s refuses with the 401 envelope', async (method, path, body) => {
    const app = createTestApp();
    const res =
      method === 'GET'
        ? await request(app).get(path).expect(401)
        : await request(app)
            .post(path)
            .send(body as object)
            .expect(401);
    expectMatchesSchema(unauthenticatedSchema, res.body);
  });

  it('answers 401 before it counts a quick-add against the limit', async () => {
    const limiter = createFixedWindowCounter({ windowMs: 60_000, max: 10, now: Date.now });
    const app = createTestApp({ quickAddLimiter: limiter });
    for (let call = 0; call < 12; call += 1) {
      await request(app)
        .post('/api/ai/quick-add')
        .send({ text: 'x', today: '2026-03-01' })
        .expect(401);
    }
    expect(limiter.keys()).toEqual([]);
  });
});

describe('the contract schemas (AC-1, AC-16)', () => {
  const draft = {
    id: ID,
    title: 'Pay rent',
    dueDate: '2026-03-06',
    priority: 'high',
    tagIds: [],
    possibleDuplicateOf: null,
    status: 'ready',
    traceId: 'f'.repeat(32),
  };

  it('accepts the documented draft and refuses an owner or input text field', () => {
    expect(draftSuccessSchema.safeParse({ draft }).success).toBe(true);
    expect(draftSuccessSchema.safeParse({ draft: { ...draft, ownerId: ID } }).success).toBe(false);
    expect(draftSuccessSchema.safeParse({ draft: { ...draft, inputText: 'x' } }).success).toBe(
      false,
    );
  });

  it('pins the rate-limit message', () => {
    const body = {
      error: { code: 'RATE_LIMITED', message: "You're adding quickly. Try again in a minute." },
    };
    expect(aiRateLimitedSchema.safeParse(body).success).toBe(true);
    expect(aiRateLimitedSchema.safeParse({ error: { ...body.error, message: 'no' } }).success).toBe(
      false,
    );
  });
});
