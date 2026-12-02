import type { Express } from 'express';
import { createApp } from '../../src/app.js';
import { createAuthThrottle, type AuthThrottle } from '../../src/auth/authThrottle.js';
import type { HashGate } from '../../src/auth/hashGate.js';
import type { Tracer } from '@opentelemetry/api';
import type { ModelClient } from '../../src/ai/modelClient.js';
import type { RunSemaphore } from '../../src/ai/limits.js';
import {
  createFixedWindowCounter,
  type FixedWindowCounter,
} from '../../src/middleware/rateLimit.js';
import type { Logger } from '../../src/lib/logger.js';

// Existing auth tests drive many attempts from one address; they get limits too high to trip. Tests of the
// limits themselves pass `authThrottle: createAuthThrottle()` for the real ones.
const RELAXED_LIMITS = {
  loginIpMax: 1_000_000,
  loginUserFailureMax: 1_000_000,
  registerIpMax: 1_000_000,
};

/** Builds the app for supertest with the DB reported as connected unless overridden. */
export function createTestApp(
  overrides: {
    isDbConnected?: () => boolean;
    clock?: () => Date;
    secureCookies?: boolean;
    logger?: Logger;
    authThrottle?: AuthThrottle;
    hashGate?: HashGate;
    trustProxyHops?: number;
    modelClient?: ModelClient;
    tracer?: Tracer;
    quickAddLimiter?: FixedWindowCounter;
    runSemaphore?: RunSemaphore;
  } = {},
): Express {
  return createApp({
    isDbConnected: overrides.isDbConnected ?? (() => true),
    clock: overrides.clock,
    secureCookies: overrides.secureCookies,
    logger: overrides.logger,
    hashGate: overrides.hashGate,
    trustProxyHops: overrides.trustProxyHops,
    modelClient: overrides.modelClient,
    tracer: overrides.tracer,
    runSemaphore: overrides.runSemaphore,
    // Tests of other features never meet the quick-add limit; tests of the limit pass the real one.
    quickAddLimiter:
      overrides.quickAddLimiter ??
      createFixedWindowCounter({ windowMs: 60_000, max: 1_000_000, now: Date.now }),
    authThrottle: overrides.authThrottle ?? createAuthThrottle({ limits: RELAXED_LIMITS }),
  });
}
