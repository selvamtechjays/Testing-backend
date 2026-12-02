import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  type Attributes,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import {
  BasicTracerProvider,
  ConsoleSpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-base';
import type { AppConfig } from '../config/env.js';

const TRACER_NAME = 'quick-add';
const PROVIDER_NAME = 'anthropic';
// OpenTelemetry's ExportResultCode values; the enum lives in a transitive package we do not depend on directly.
const EXPORT_SUCCESS = 0;
const EXPORT_FAILED = 1;
type ExportDone = Parameters<SpanExporter['export']>[1];

export interface Tracing {
  tracer: Tracer;
  /** Flushes and closes the exporter; call on shutdown and at the end of an eval run. */
  shutdown: () => Promise<void>;
}

export type TracingConfig = Pick<AppConfig, 'aiTraceExporter' | 'aiTraceFile'>;

/** One JSON line per finished span. Attribute values are metadata only: never the sentence, prompt or token. */
function toJsonLine(span: ReadableSpan): string {
  return JSON.stringify({
    traceId: span.spanContext().traceId,
    spanId: span.spanContext().spanId,
    parentSpanId: span.parentSpanContext?.spanId ?? null,
    name: span.name,
    startTime: span.startTime,
    endTime: span.endTime,
    status: span.status.code,
    attributes: span.attributes,
  });
}

/**
 * Appends finished spans to a JSONL file, creating its folder first. Writes are chained so lines keep their order,
 * a write failure never reaches the caller, and `shutdown` and `forceFlush` wait for every write already started.
 */
export function createJsonlFileExporter(file: string): SpanExporter {
  let tail: Promise<void> = Promise.resolve();
  const drain = async (): Promise<void> => {
    await tail;
  };
  return {
    export(spans: ReadableSpan[], done: ExportDone): void {
      const text = spans
        .map(
          (span) => `${toJsonLine(span)}
`,
        )
        .join('');
      tail = tail
        .then(() => mkdir(path.dirname(file), { recursive: true }))
        .then(() => appendFile(file, text, 'utf8'))
        .then(
          () => done({ code: EXPORT_SUCCESS }),
          (error: unknown) => done({ code: EXPORT_FAILED, error: error as Error }),
        );
    },
    forceFlush: drain,
    shutdown: drain,
  };
}

function exporterFor(config: TracingConfig): SpanExporter | undefined {
  if (config.aiTraceExporter === 'file') return createJsonlFileExporter(config.aiTraceFile);
  if (config.aiTraceExporter === 'console') return new ConsoleSpanExporter();
  return undefined;
}

/**
 * Builds a private tracer provider and never registers a global one (DEC-325). `exporter` replaces the
 * configured one so tests can read spans from an in-memory exporter.
 */
export function createTracing(config: TracingConfig, exporter?: SpanExporter): Tracing {
  const chosen = exporter ?? exporterFor(config);
  const provider = new BasicTracerProvider({
    spanProcessors: chosen ? [new SimpleSpanProcessor(chosen)] : [],
  });
  return { tracer: provider.getTracer(TRACER_NAME), shutdown: () => provider.shutdown() };
}

export interface RunSpanInput {
  model: string;
}

/** The root span of one agent run: `gen_ai.operation.name = invoke_agent`. */
export function startRunSpan(tracer: Tracer, input: RunSpanInput): Span {
  return tracer.startSpan(
    'invoke_agent quick-add',
    {
      attributes: {
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.provider.name': PROVIDER_NAME,
        'gen_ai.request.model': input.model,
      },
    },
    ROOT_CONTEXT,
  );
}

/** One `chat` span per agent CLI call, parented explicitly to the run span (DEC-325). */
export function startModelSpan(tracer: Tracer, parent: Span, model: string): Span {
  return tracer.startSpan(
    `chat ${model}`,
    {
      attributes: {
        'gen_ai.operation.name': 'chat',
        'gen_ai.provider.name': PROVIDER_NAME,
        'gen_ai.request.model': model,
      },
    },
    trace.setSpan(ROOT_CONTEXT, parent),
  );
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Records the CLI's token counts on a chat span and ends it; `failed` marks the span as an error. */
export function endModelSpan(span: Span, usage: TokenUsage, failed: boolean): void {
  span.setAttributes({
    'gen_ai.usage.input_tokens': usage.inputTokens,
    'gen_ai.usage.output_tokens': usage.outputTokens,
  });
  if (failed) span.setStatus({ code: SpanStatusCode.ERROR });
  span.end();
}

export interface RunOutcome {
  draftId: string;
  status: string;
  attempts: number;
  contextTags: number;
  contextSimilar: number;
}

/** Records the run's outcome (ids, status and counts only) and ends the run span. */
export function endRunSpan(span: Span, outcome: RunOutcome): void {
  const attributes: Attributes = {
    'quickadd.draft_id': outcome.draftId,
    'quickadd.status': outcome.status,
    'quickadd.attempts': outcome.attempts,
    'quickadd.context_tags': outcome.contextTags,
    'quickadd.context_similar': outcome.contextSimilar,
  };
  span.setAttributes(attributes);
  if (outcome.status === 'needs_human') span.setStatus({ code: SpanStatusCode.ERROR });
  span.end();
}
