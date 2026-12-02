// tier: unit
// requires: nothing (in-memory span exporter and a temp directory)
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace-base';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createJsonlFileExporter,
  createTracing,
  endModelSpan,
  endRunSpan,
  startModelSpan,
  startRunSpan,
} from '../../src/ai/tracing.js';

const SENTENCE = 'pay rent friday high priority home';
const CONFIG = { aiTraceExporter: 'none', aiTraceFile: 'unused.jsonl' } as const;

function runWithOneChat() {
  const exporter = new InMemorySpanExporter();
  const { tracer } = createTracing(CONFIG, exporter);
  const run = startRunSpan(tracer, { model: 'claude-haiku-5-5' });
  const chat = startModelSpan(tracer, run, 'claude-haiku-5-5');
  endModelSpan(chat, { inputTokens: 120, outputTokens: 30 }, false);
  endRunSpan(run, {
    draftId: 'd1',
    status: 'ready',
    attempts: 1,
    contextTags: 2,
    contextSimilar: 1,
  });
  return exporter.getFinishedSpans();
}

describe('quick-add tracing (AC-30, AC-31, AC-34)', () => {
  it('records one run span and one chat span parented to it, with the GenAI names', () => {
    const spans = runWithOneChat();
    const run = spans.find((s) => s.attributes['gen_ai.operation.name'] === 'invoke_agent');
    const chat = spans.find((s) => s.attributes['gen_ai.operation.name'] === 'chat');
    expect(spans).toHaveLength(2);
    expect(run?.parentSpanContext).toBeUndefined();
    expect(chat?.parentSpanContext?.spanId).toBe(run?.spanContext().spanId);
    expect(chat?.spanContext().traceId).toBe(run?.spanContext().traceId);
    expect(chat?.name).toBe('chat claude-haiku-5-5');
  });

  it('puts the provider, model and token counts on the chat span', () => {
    const chat = runWithOneChat().find((s) => s.attributes['gen_ai.operation.name'] === 'chat');
    expect(chat?.attributes).toMatchObject({
      'gen_ai.provider.name': 'anthropic',
      'gen_ai.request.model': 'claude-haiku-5-5',
      'gen_ai.usage.input_tokens': 120,
      'gen_ai.usage.output_tokens': 30,
    });
  });

  it('puts the draft id, status, attempts and context counts on the run span', () => {
    const run = runWithOneChat().find(
      (s) => s.attributes['gen_ai.operation.name'] === 'invoke_agent',
    );
    expect(run?.attributes).toMatchObject({
      'quickadd.draft_id': 'd1',
      'quickadd.status': 'ready',
      'quickadd.attempts': 1,
      'quickadd.context_tags': 2,
      'quickadd.context_similar': 1,
    });
  });

  it('never carries the sentence in any span attribute', () => {
    const everything = JSON.stringify(runWithOneChat().map((s) => s.attributes));
    expect(everything).not.toContain(SENTENCE);
    expect(everything).not.toContain('rent');
  });

  it('marks a failed chat and a needs_human run as errors', () => {
    const exporter = new InMemorySpanExporter();
    const { tracer } = createTracing(CONFIG, exporter);
    const run = startRunSpan(tracer, { model: 'm' });
    endModelSpan(startModelSpan(tracer, run, 'm'), { inputTokens: 0, outputTokens: 0 }, true);
    endRunSpan(run, {
      draftId: 'd2',
      status: 'needs_human',
      attempts: 1,
      contextTags: 0,
      contextSimilar: 0,
    });
    expect(exporter.getFinishedSpans().map((s) => s.status.code)).toEqual([2, 2]);
  });

  it('does not register a global tracer provider (DEC-325)', () => {
    createTracing(CONFIG, new InMemorySpanExporter());
    expect(trace.getTracer('probe').startSpan('x').isRecording()).toBe(false);
  });

  it('with the none exporter, spans end without error', () => {
    const { tracer } = createTracing(CONFIG);
    expect(() => startRunSpan(tracer, { model: 'm' }).end()).not.toThrow();
  });
});

describe('the JSONL file exporter (AC-31)', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it('appends one JSON line per span, creating the folder, with parent links and no sentence', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'ai-trace-'));
    const file = path.join(dir, 'nested', 'traces.jsonl');
    const { tracer, shutdown } = createTracing(CONFIG, createJsonlFileExporter(file));
    const run = startRunSpan(tracer, { model: 'm' });
    endModelSpan(startModelSpan(tracer, run, 'm'), { inputTokens: 1, outputTokens: 2 }, false);
    endRunSpan(run, {
      draftId: 'd',
      status: 'ready',
      attempts: 1,
      contextTags: 0,
      contextSimilar: 0,
    });
    await shutdown();
    const lines = (await readFile(file, 'utf8')).trim().split('\n');
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]?.parentSpanId).toBe(parsed[1]?.spanId);
    expect(lines.join('')).not.toContain(SENTENCE);
  });

  it('reports a failed write through the callback instead of throwing', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'ai-trace-'));
    // A path whose parent is a file cannot be created.
    const blocker = path.join(dir, 'blocker');
    await writeFile(blocker, 'x');
    const exporter = createJsonlFileExporter(path.join(blocker, 'child', 't.jsonl'));
    const memory = new InMemorySpanExporter();
    const span = startRunSpan(createTracing(CONFIG, memory).tracer, { model: 'm' });
    span.end();
    const failing = await new Promise<{ code: number }>((resolve) => {
      exporter.export(memory.getFinishedSpans(), resolve);
    });
    expect(failing.code).toBe(1);
  });
});
