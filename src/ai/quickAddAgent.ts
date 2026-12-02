import type { Span, Tracer } from '@opentelemetry/api';
import {
  createModelDraftSchema,
  DRAFT_JSON_SCHEMA,
  refineAgainstContext,
  type ModelDraft,
} from '../lib/aiDraft.js';
import { DEADLINE_MS, MAX_ATTEMPTS, type RunSemaphore } from './limits.js';
import type { ModelClient, ModelFailure, ModelUsage } from './modelClient.js';
import { buildCorrectionPrompt, buildSystemPrompt, buildUserPrompt } from './prompt.js';
import {
  loadQuickAddContext,
  type ContextSource,
  type QuickAddContext,
} from './quickAddContext.js';
import { endModelSpan, endRunSpan, startModelSpan, startRunSpan } from './tracing.js';

/** Why a run ended without a draft: a model failure class, or an answer that stayed invalid, or no free slot. */
export type RunFailure = ModelFailure | 'invalid-output' | 'busy';

export interface RunQuickAddInput {
  text: string;
  today: string;
  /** Pre-generated so the run span can carry the draft id the service will store. */
  draftId: string;
  client: ModelClient;
  /** Bound to the signed-in owner: the agent can reach only that owner's tags and tasks. */
  contextSource: ContextSource;
  tracer: Tracer;
  semaphore: RunSemaphore;
  now: () => Date;
  /** Overrides the 30 s deadline; tests only. */
  deadlineMs?: number;
}

export interface QuickAddResult {
  status: 'ready' | 'needs_human';
  /** Present exactly when `status` is `ready`. */
  draft?: ModelDraft;
  failure?: RunFailure;
  traceId: string;
  model: string;
  usage: ModelUsage;
  latencyMs: number;
  attempts: number;
  contextCounts: { tags: number; similarTasks: number };
}

interface LoopState {
  draft?: ModelDraft;
  failure?: RunFailure;
  attempts: number;
  usage: ModelUsage;
}

interface LoopInput {
  input: RunQuickAddInput;
  context: QuickAddContext;
  run: Span;
  signal: AbortSignal;
}

function validateAnswer(
  output: unknown,
  context: QuickAddContext,
  now: Date,
): { draft: ModelDraft } | { errors: string[] } {
  const parsed = createModelDraftSchema(now).safeParse(output);
  if (!parsed.success) {
    return {
      errors: parsed.error.issues.map(
        (issue) => `${issue.path.join('.') || 'answer'}: ${issue.message}`,
      ),
    };
  }
  const refined = refineAgainstContext(parsed.data, context);
  return refined.ok ? { draft: refined.draft } : { errors: refined.errors };
}

function addUsage(total: ModelUsage, more: ModelUsage): ModelUsage {
  return {
    inputTokens: total.inputTokens + more.inputTokens,
    outputTokens: total.outputTokens + more.outputTokens,
  };
}

/**
 * Up to MAX_ATTEMPTS calls: the first with the plain prompt, the second (only after an invalid answer) with the
 * error list. A failed call ends the run at once; only an invalid answer earns the retry (DEC-353, DEC-354).
 */
async function attemptLoop(loop: LoopInput): Promise<LoopState> {
  const { input, context, run, signal } = loop;
  const system = buildSystemPrompt(input.today);
  const basePrompt = buildUserPrompt({
    text: input.text,
    today: input.today,
    tags: context.tags,
    similarTasks: context.similarTasks,
  });
  const state: LoopState = { attempts: 0, usage: { inputTokens: 0, outputTokens: 0 } };
  let errors: string[] = [];
  while (state.attempts < MAX_ATTEMPTS) {
    if (signal.aborted) return { ...state, failure: 'aborted' };
    state.attempts += 1;
    const prompt = errors.length === 0 ? basePrompt : buildCorrectionPrompt(basePrompt, errors);
    const span = startModelSpan(input.tracer, run, input.client.model);
    const result = await input.client.send({ system, prompt, schema: DRAFT_JSON_SCHEMA, signal });
    endModelSpan(span, result.usage, result.isError);
    state.usage = addUsage(state.usage, result.usage);
    if (result.isError) return { ...state, failure: result.failure ?? 'cli-error' };
    const checked = validateAnswer(result.output, context, input.now());
    if ('draft' in checked) return { ...state, draft: checked.draft };
    errors = checked.errors;
  }
  return { ...state, failure: 'invalid-output' };
}

interface Finish {
  input: RunQuickAddInput;
  run: Span;
  state: LoopState;
  context: QuickAddContext | undefined;
  startedAt: number;
}

function toResult({ input, run, state, context, startedAt }: Finish): QuickAddResult {
  const contextCounts = {
    tags: context?.tags.length ?? 0,
    similarTasks: context?.similarTasks.length ?? 0,
  };
  const status = state.draft ? 'ready' : 'needs_human';
  endRunSpan(run, {
    draftId: input.draftId,
    status,
    attempts: state.attempts,
    contextTags: contextCounts.tags,
    contextSimilar: contextCounts.similarTasks,
  });
  return {
    status,
    ...(state.draft ? { draft: state.draft } : {}),
    ...(state.failure ? { failure: state.failure } : {}),
    traceId: run.spanContext().traceId,
    model: input.client.model,
    usage: state.usage,
    latencyMs: input.now().getTime() - startedAt,
    attempts: state.attempts,
    contextCounts,
  };
}

/**
 * Runs the quick-add agent (DEC-353): the server looks up the owner's tags and similar pending tasks, builds the
 * prompt, calls the model once (twice after an invalid answer) under one deadline and validates the answer
 * against the context it was given. Every failure, a busy slot included, is `needs_human`, never a throw. The
 * agent has no tools, and nothing here can create a task.
 */
export async function runQuickAdd(input: RunQuickAddInput): Promise<QuickAddResult> {
  const startedAt = input.now().getTime();
  const run = startRunSpan(input.tracer, { model: input.client.model });
  const release = input.semaphore.tryAcquire();
  if (!release) {
    return toResult({
      input,
      run,
      state: { attempts: 0, failure: 'busy', usage: { inputTokens: 0, outputTokens: 0 } },
      context: undefined,
      startedAt,
    });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.deadlineMs ?? DEADLINE_MS);
  try {
    const context = await loadQuickAddContext(input.contextSource, input.text);
    const state = await attemptLoop({ input, context, run, signal: controller.signal });
    return toResult({ input, run, state, context, startedAt });
  } finally {
    clearTimeout(timer);
    release();
  }
}
