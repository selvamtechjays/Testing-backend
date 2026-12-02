// tier: unit
// requires: nothing (spawn is replaced with a fake child process; the real CLI is never started)
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCliArgs,
  buildCliEnv,
  createClaudeCliClient,
  extractOutput,
  interpretStdout,
  type SpawnFn,
} from '../../src/ai/claudeCliClient.js';
import { MAX_OUTPUT_TOKENS } from '../../src/ai/limits.js';
import { DRAFT_JSON_SCHEMA } from '../../src/lib/aiDraft.js';

const SENTENCE = 'pay rent friday high priority home';
// A stand-in value; the real token is never written anywhere in this repo.
const TOKEN = 'placeholder-token-value';
const DRAFT = {
  title: 'Pay rent',
  dueDate: null,
  priority: 'high',
  tagIds: [],
  possibleDuplicateOf: null,
};

interface Call {
  command: string;
  args: string[];
  options: SpawnOptions;
  stdin: string;
  cwdExistedDuringRun: boolean;
}

type Script = (child: EventEmitter & { stdout: PassThrough }) => void;

/** A spawn replacement: records each call and plays `script` when the prompt has been written to stdin. */
function fakeSpawn(script: Script) {
  const calls: Call[] = [];
  const spawnFn: SpawnFn = (command, args, options) => {
    const stdout = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stdout, pid: 4242 });
    let written = '';
    const stdin = new Writable({
      write(chunk: Buffer, _enc, done) {
        written += chunk.toString();
        done();
      },
      final(done) {
        calls.push({
          command,
          args,
          options,
          stdin: written,
          cwdExistedDuringRun: existsSync(String(options.cwd)),
        });
        script(child);
        done();
      },
    });
    return Object.assign(child, { stdin }) as unknown as ChildProcess;
  };
  return { spawnFn, calls };
}

/** Like a real child: `close` comes only after stdout has been fully read. */
const exitAfterOutput =
  (text: string, code: number): Script =>
  (child) => {
    child.stdout.once('end', () => child.emit('close', code));
    child.stdout.end(text);
  };

const succeed = (payload: object): Script => exitAfterOutput(JSON.stringify(payload), 0);

function clientWith(spawnFn: SpawnFn, overrides: Record<string, unknown> = {}) {
  return createClaudeCliClient({
    cliPath: '/pinned/claude',
    model: 'claude-haiku-5-5',
    oauthToken: TOKEN,
    baseEnv: { PATH: '/bin', MONGODB_URI: 'mongodb://db.example/app', SESSION_SECRET: 'shh' },
    spawnFn,
    killTree: () => undefined,
    ...overrides,
  });
}

const request = (signal: AbortSignal = new AbortController().signal) => ({
  system: 'system rules',
  prompt: `<sentence>\n${SENTENCE}\n</sentence>`,
  schema: DRAFT_JSON_SCHEMA,
  signal,
});

describe('how the CLI is started (AC-15, AC-34, DEC-355)', () => {
  it('uses an argument array with no shell, no tools, no MCP servers, restricted settings and no --bare', async () => {
    const { spawnFn, calls } = fakeSpawn(succeed({ structured_output: DRAFT }));
    await clientWith(spawnFn).send(request());
    const call = calls[0] as Call;
    expect(call.command).toBe('/pinned/claude');
    expect(call.options.shell).toBe(false);
    expect(call.args).toEqual(
      expect.arrayContaining([
        '-p',
        '--output-format',
        'json',
        '--json-schema',
        '--restricted',
        '--strict-mcp-config',
        '--no-session-persistence',
        '--model',
        'claude-haiku-5-5',
      ]),
    );
    const toolsAt = call.args.indexOf('--tools');
    expect(call.args[toolsAt + 1]).toBe('');
    expect(call.args).not.toContain('--bare');
    expect(call.args).not.toContain('--mcp-config');
  });

  it('puts neither the sentence nor the token on the command line, and sends the prompt on stdin', async () => {
    const { spawnFn, calls } = fakeSpawn(succeed({ structured_output: DRAFT }));
    await clientWith(spawnFn).send(request());
    const call = calls[0] as Call;
    expect(call.args.join(' ')).not.toContain(SENTENCE);
    expect(call.args.join(' ')).not.toContain(TOKEN);
    expect(call.stdin).toContain(SENTENCE);
  });

  it('passes the schema and system prompt as arguments', () => {
    const args = buildCliArgs('m', 'sys', { type: 'object' });
    expect(args[args.indexOf('--json-schema') + 1]).toBe('{"type":"object"}');
    expect(args[args.indexOf('--system-prompt') + 1]).toBe('sys');
  });

  it('gives the child only the allowlisted variables, the token and the output cap', async () => {
    const { spawnFn, calls } = fakeSpawn(succeed({ structured_output: DRAFT }));
    await clientWith(spawnFn).send(request());
    expect((calls[0] as Call).options.env).toEqual({
      PATH: '/bin',
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(MAX_OUTPUT_TOKENS),
    });
  });

  it('filters a base environment that still holds secrets', () => {
    const env = buildCliEnv({ PATH: '/bin', DATABASE_URL: 'x', ANTHROPIC_API_KEY: 'y' }, TOKEN);
    expect(Object.keys(env).sort()).toEqual(
      ['CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'CLAUDE_CODE_OAUTH_TOKEN', 'PATH'].sort(),
    );
  });

  it('runs in an empty temp directory that exists during the run and is removed after', async () => {
    const { spawnFn, calls } = fakeSpawn(succeed({ structured_output: DRAFT }));
    await clientWith(spawnFn).send(request());
    const call = calls[0] as Call;
    expect(call.cwdExistedDuringRun).toBe(true);
    expect(existsSync(String(call.options.cwd))).toBe(false);
  });
});

describe('reading the CLI result (AC-28, AC-33)', () => {
  it('returns structured_output as the answer, with usage including cached input tokens', async () => {
    const payload = {
      type: 'result',
      is_error: false,
      structured_output: DRAFT,
      usage: {
        input_tokens: 100,
        cache_creation_input_tokens: 20,
        cache_read_input_tokens: 5,
        output_tokens: 30,
      },
    };
    const { spawnFn } = fakeSpawn(succeed(payload));
    const result = await clientWith(spawnFn).send(request());
    expect(result).toMatchObject({
      output: DRAFT,
      isError: false,
      usage: { inputTokens: 125, outputTokens: 30 },
    });
  });

  it('falls back to parsing the result text, with or without a code fence', () => {
    expect(extractOutput({ result: JSON.stringify(DRAFT) })).toEqual(DRAFT);
    expect(extractOutput({ result: '```json\n' + JSON.stringify(DRAFT) + '\n```' })).toEqual(DRAFT);
    expect(extractOutput({ result: 'not json' })).toBe('not json');
    expect(extractOutput({})).toBeNull();
  });

  it('reads the last result entry when the CLI prints an array', () => {
    const stdout = JSON.stringify([
      { type: 'system' },
      { type: 'result', structured_output: DRAFT, usage: { input_tokens: 1, output_tokens: 2 } },
    ]);
    expect(interpretStdout(stdout, 5)).toMatchObject({ output: DRAFT, isError: false });
  });

  it('maps an error result to a failed result and keeps its usage', () => {
    const stdout = JSON.stringify({ is_error: true, result: 'boom', usage: { input_tokens: 7 } });
    expect(interpretStdout(stdout, 5)).toMatchObject({
      isError: true,
      failure: 'cli-error',
      output: null,
      usage: { inputTokens: 7, outputTokens: 0 },
    });
  });

  it('maps unparseable output to a failed result', () => {
    expect(interpretStdout('not json at all', 5)).toMatchObject({
      isError: true,
      failure: 'unparseable',
    });
    expect(interpretStdout(JSON.stringify([{ type: 'system' }]), 5).failure).toBe('unparseable');
  });

  it('maps a non-zero exit to a failed result without reading stdout', async () => {
    const { spawnFn } = fakeSpawn(exitAfterOutput(JSON.stringify({ structured_output: DRAFT }), 1));
    const result = await clientWith(spawnFn).send(request());
    expect(result).toMatchObject({ isError: true, failure: 'exit-nonzero', output: null });
  });

  it('reports the duration from the injected clock', async () => {
    const times = [1000, 1250];
    const { spawnFn } = fakeSpawn(succeed({ structured_output: DRAFT }));
    const result = await clientWith(spawnFn, { now: () => times.shift() ?? 0 }).send(request());
    expect(result.durationMs).toBe(250);
  });
});

describe('failures that never reach the model or never come back (AC-28, AC-33)', () => {
  it('starts nothing and fails as missing-token when there is no token', async () => {
    const spawnFn = vi.fn<SpawnFn>();
    const result = await clientWith(spawnFn, { oauthToken: undefined }).send(request());
    expect(spawnFn).not.toHaveBeenCalled();
    expect(result).toMatchObject({ isError: true, failure: 'missing-token' });
  });

  it('starts nothing when the signal is already aborted', async () => {
    const spawnFn = vi.fn<SpawnFn>();
    const controller = new AbortController();
    controller.abort();
    const result = await clientWith(spawnFn).send(request(controller.signal));
    expect(spawnFn).not.toHaveBeenCalled();
    expect(result.failure).toBe('aborted');
  });

  it('kills the process tree and fails as aborted when the deadline signal fires', async () => {
    const killTree = vi.fn();
    const controller = new AbortController();
    const { spawnFn } = fakeSpawn(() => controller.abort());
    const result = await clientWith(spawnFn, { killTree }).send(request(controller.signal));
    expect(killTree).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ isError: true, failure: 'aborted' });
  });

  it('fails as spawn-failed when spawn throws or the child reports an error', async () => {
    const throwing: SpawnFn = () => {
      throw new Error('bad path');
    };
    expect((await clientWith(throwing).send(request())).failure).toBe('spawn-failed');
    const { spawnFn } = fakeSpawn((child) => child.emit('error', new Error('ENOENT')));
    expect((await clientWith(spawnFn).send(request())).failure).toBe('spawn-failed');
  });

  it('kills the child and fails when stdout grows past the cap', async () => {
    const killTree = vi.fn();
    const { spawnFn } = fakeSpawn((child) => child.stdout.write('x'.repeat(1_000_001)));
    const result = await clientWith(spawnFn, { killTree }).send(request());
    expect(killTree).toHaveBeenCalled();
    expect(result.failure).toBe('unparseable');
  });

  it('never puts the token in a failed result', async () => {
    const { spawnFn } = fakeSpawn((child) => child.emit('close', 2));
    const result = await clientWith(spawnFn).send(request());
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
});
