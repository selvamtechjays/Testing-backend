import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { pickAllowedEnv } from '../config/cliEnvAllowlist.js';
import { MAX_OUTPUT_TOKENS } from './limits.js';
import {
  failedResult,
  type ModelClient,
  type ModelRequest,
  type ModelResult,
} from './modelClient.js';

// The CLI answers with one small JSON result; anything larger is not a result and ends the call.
const MAX_STDOUT_CHARS = 1_000_000;
const WINDOWS = process.platform === 'win32';

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface CliClientOptions {
  /** Executable of the pinned Claude Code CLI. */
  cliPath: string;
  model: string;
  /** Claude Code OAuth token; without it every call fails as `missing-token` and nothing is started. */
  oauthToken?: string;
  /** Environment to inherit from; filtered through the allowlist again here (DEC-355). */
  baseEnv: Record<string, string>;
  /** Replaced in tests with a fake child process. */
  spawnFn?: SpawnFn;
  /** Kills the child and everything it started; replaced in tests. */
  killTree?: (child: ChildProcess) => void;
  /** Folder under which the empty per-call working directory is made. */
  tmpRoot?: string;
  /** Millisecond clock; injected so durations are testable. */
  now?: () => number;
}

/**
 * The argument list for one call. The sentence is not here (it goes to stdin) and neither is the token (it is
 * in the environment). `--tools ""` plus `--strict-mcp-config` with no `--mcp-config` leaves the agent no tools
 * and no MCP servers; `--restricted` ignores settings files; `--bare` is never used because bare mode reads
 * only an API key and never the OAuth token.
 */
export function buildCliArgs(model: string, system: string, schema: object): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--json-schema',
    JSON.stringify(schema),
    '--model',
    model,
    '--system-prompt',
    system,
    '--tools',
    '',
    '--strict-mcp-config',
    '--restricted',
    '--no-session-persistence',
  ];
}

/** The child's environment: the allowlist, the token and the output cap, nothing else. */
export function buildCliEnv(
  baseEnv: Record<string, string>,
  token: string,
): Record<string, string> {
  return {
    ...pickAllowedEnv(baseEnv),
    CLAUDE_CODE_OAUTH_TOKEN: token,
    CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(MAX_OUTPUT_TOKENS),
  };
}

/** Kills the process tree: `taskkill /T` on Windows, the process group elsewhere (the child is detached there). */
export function killProcessTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    if (WINDOWS) {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(-pid, 'SIGKILL');
    }
  } catch {
    child.kill('SIGKILL');
  }
}

type RawRun =
  | { kind: 'aborted' }
  | { kind: 'spawn-failed' }
  | { kind: 'overflow' }
  | { kind: 'exit'; code: number | null; stdout: string };

interface RunInput {
  child: ChildProcess;
  prompt: string;
  signal: AbortSignal;
  killTree: (child: ChildProcess) => void;
}

/** Feeds the prompt to stdin and collects stdout until the child exits, fails, overflows or is aborted. */
function collectRun(input: RunInput): Promise<RawRun> {
  const { child, prompt, signal, killTree } = input;
  return new Promise((resolve) => {
    let stdout = '';
    let settled = false;
    const finish = (run: RawRun): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(run);
    };
    const onAbort = (): void => {
      killTree(child);
      finish({ kind: 'aborted' });
    };
    signal.addEventListener('abort', onAbort, { once: true });
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > MAX_STDOUT_CHARS) {
        killTree(child);
        finish({ kind: 'overflow' });
      }
    });
    child.on('error', () => finish({ kind: 'spawn-failed' }));
    child.on('close', (code) => finish({ kind: 'exit', code, stdout }));
    // A child that exits before reading its input raises EPIPE on stdin; the exit code already says it failed.
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(prompt);
  });
}

const usageSchema = z.object({
  input_tokens: z.number().nullish(),
  output_tokens: z.number().nullish(),
  cache_creation_input_tokens: z.number().nullish(),
  cache_read_input_tokens: z.number().nullish(),
});

const cliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.unknown().optional(),
  structured_output: z.unknown().optional(),
  usage: usageSchema.optional(),
});
type CliResult = z.infer<typeof cliResultSchema>;

/** The result object: the whole output, or the last `type: result` entry when the CLI prints an array. */
function pickResultObject(parsed: unknown): unknown {
  if (!Array.isArray(parsed)) return parsed;
  const results = parsed.filter(
    (entry): entry is { type: string } =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { type?: unknown }).type === 'result',
  );
  return results.at(-1);
}

function stripFence(text: string): string {
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return fenced?.[1] ?? text;
}

/**
 * The answer: `structured_output` when the CLI supplies one, otherwise the `result` text parsed as JSON, otherwise
 * the raw text, which the agent's zod check will then reject and answer with its one corrective retry.
 */
export function extractOutput(result: CliResult): unknown {
  if (result.structured_output !== undefined && result.structured_output !== null) {
    return result.structured_output;
  }
  if (typeof result.result !== 'string') return null;
  try {
    return JSON.parse(stripFence(result.result)) as unknown;
  } catch {
    return result.result;
  }
}

function usageOf(result: CliResult): ModelResult['usage'] {
  const usage = result.usage;
  const cached = (usage?.cache_creation_input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0);
  return {
    inputTokens: (usage?.input_tokens ?? 0) + cached,
    outputTokens: usage?.output_tokens ?? 0,
  };
}

/** Turns the CLI's stdout into a result; anything unreadable or flagged as an error is a failed result. */
export function interpretStdout(stdout: string, durationMs: number): ModelResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout) as unknown;
  } catch {
    return failedResult('unparseable', durationMs);
  }
  const result = cliResultSchema.safeParse(pickResultObject(parsed));
  if (!result.success) return failedResult('unparseable', durationMs);
  const usage = usageOf(result.data);
  if (result.data.is_error) return { ...failedResult('cli-error', durationMs), usage };
  return { output: extractOutput(result.data), usage, durationMs, isError: false };
}

function interpretRun(run: RawRun, durationMs: number): ModelResult {
  if (run.kind === 'aborted') return failedResult('aborted', durationMs);
  if (run.kind === 'spawn-failed') return failedResult('spawn-failed', durationMs);
  if (run.kind === 'overflow') return failedResult('unparseable', durationMs);
  if (run.code !== 0) return failedResult('exit-nonzero', durationMs);
  return interpretStdout(run.stdout, durationMs);
}

/** Starts the CLI; a synchronous spawn failure (bad executable path, invalid argument) is `undefined`. */
function startChild(
  spawnFn: SpawnFn,
  options: CliClientOptions,
  request: ModelRequest,
  cwd: string,
): ChildProcess | undefined {
  try {
    return spawnFn(options.cliPath, buildCliArgs(options.model, request.system, request.schema), {
      shell: false,
      cwd,
      env: buildCliEnv(options.baseEnv, options.oauthToken ?? ''),
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: !WINDOWS,
      windowsHide: true,
    });
  } catch {
    return undefined;
  }
}

/**
 * The only file that starts the Claude Code CLI (DEC-351, DEC-355): argument array, no shell, prompt on stdin,
 * environment allowlist, empty working directory, process tree killed on abort. stderr is never read or logged.
 */
export function createClaudeCliClient(options: CliClientOptions): ModelClient {
  const spawnFn = options.spawnFn ?? spawn;
  const killTree = options.killTree ?? killProcessTree;
  const now = options.now ?? Date.now;

  async function send(request: ModelRequest): Promise<ModelResult> {
    if (!options.oauthToken) return failedResult('missing-token', 0);
    if (request.signal.aborted) return failedResult('aborted', 0);
    const started = now();
    const cwd = await mkdtemp(path.join(options.tmpRoot ?? os.tmpdir(), 'quick-add-'));
    try {
      const child = startChild(spawnFn, options, request, cwd);
      if (!child) return failedResult('spawn-failed', now() - started);
      const run = await collectRun({
        child,
        prompt: request.prompt,
        signal: request.signal,
        killTree,
      });
      return interpretRun(run, now() - started);
    } finally {
      await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  return { model: options.model, send };
}
