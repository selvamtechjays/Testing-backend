import { fileURLToPath } from 'node:url';
import { pickAllowedEnv } from './cliEnvAllowlist.js';

const DEFAULT_PORT = 4000;
const DEFAULT_MONGODB_URI = 'mongodb://localhost:27017/testing-delivery-os';
const DEFAULT_LOG_LEVEL = 'info';
// Render puts exactly one proxy in front of the service (DEC-070); verify the real count against the host (DEC-306).
const DEFAULT_PRODUCTION_PROXY_HOPS = 1;
const DEFAULT_AI_MODEL = 'claude-haiku-5-5';
const DEFAULT_AI_TRACE_FILE = 'logs/ai-traces.jsonl';
// The CLI pinned in package.json (DEC-351); the path resolves the same from src/ and from dist/.
const DEFAULT_AI_CLI_PATH = fileURLToPath(
  new URL('../../node_modules/@anthropic-ai/claude-code/bin/claude.exe', import.meta.url),
);
const AI_PROVIDERS = ['cli', 'fake'] as const;
const AI_TRACE_EXPORTERS = ['file', 'console', 'none'] as const;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type AiTraceExporter = (typeof AI_TRACE_EXPORTERS)[number];

export interface AppConfig {
  port: number;
  mongodbUri: string;
  nodeEnv: string;
  /** Directory holding the built frontend; when unset the API serves no UI. */
  frontendDistDir?: string;
  /** Number of reverse proxies in front of the app whose `X-Forwarded-For` entries are trusted; 0 trusts none. */
  trustProxyHops: number;
  /** Minimum severity written to the JSON log. */
  logLevel: LogLevel;
  /** Claude Code OAuth token for the agent CLI; optional, and its absence makes drafts `needs_human` (DEC-338). */
  claudeOauthToken?: string;
  /** The allowlisted slice of the environment the agent CLI may inherit (DEC-355); never holds the token. */
  aiCliBaseEnv: Record<string, string>;
  /** Model the agent CLI calls. */
  aiModel: string;
  /** `cli` runs the Claude Code CLI; `fake` returns scripted drafts and is refused in production. */
  aiProvider: AiProvider;
  /** Path of the agent CLI executable. */
  aiCliPath: string;
  /** Where agent traces go. */
  aiTraceExporter: AiTraceExporter;
  /** JSONL file used when `aiTraceExporter` is `file`. */
  aiTraceFile: string;
}

function readTrustProxyHops(env: NodeJS.ProcessEnv, nodeEnv: string): number {
  const raw = env.TRUST_PROXY_HOPS;
  if (raw === undefined || raw === '') {
    return nodeEnv === 'production' ? DEFAULT_PRODUCTION_PROXY_HOPS : 0;
  }
  const hops = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(hops)) {
    throw new Error(`Invalid TRUST_PROXY_HOPS: ${raw}`);
  }
  return hops;
}

function readLogLevel(env: NodeJS.ProcessEnv): LogLevel {
  const raw = env.LOG_LEVEL;
  if (raw === undefined || raw === '') return DEFAULT_LOG_LEVEL;
  const level = LOG_LEVELS.find((candidate) => candidate === raw);
  if (!level) throw new Error(`Invalid LOG_LEVEL: ${raw}`);
  return level;
}

function readChoice<T extends string>(
  env: NodeJS.ProcessEnv,
  name: string,
  choices: readonly T[],
  fallback: T,
): T {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const choice = choices.find((candidate) => candidate === raw);
  if (!choice) throw new Error(`Invalid ${name}: ${raw}`);
  return choice;
}

function readAiProvider(env: NodeJS.ProcessEnv, nodeEnv: string): AiProvider {
  const provider = readChoice(env, 'AI_PROVIDER', AI_PROVIDERS, 'cli');
  // A scripted provider must never answer real users (R-7).
  if (provider === 'fake' && nodeEnv === 'production') {
    throw new Error('AI_PROVIDER=fake is not allowed when NODE_ENV=production');
  }
  return provider;
}

type AiConfig = Pick<
  AppConfig,
  | 'claudeOauthToken'
  | 'aiCliBaseEnv'
  | 'aiModel'
  | 'aiProvider'
  | 'aiCliPath'
  | 'aiTraceExporter'
  | 'aiTraceFile'
>;

function readAiConfig(env: NodeJS.ProcessEnv, nodeEnv: string): AiConfig {
  return {
    claudeOauthToken: env.CLAUDE_CODE_OAUTH_TOKEN || undefined,
    aiCliBaseEnv: pickAllowedEnv(env),
    aiModel: env.AI_MODEL || DEFAULT_AI_MODEL,
    aiProvider: readAiProvider(env, nodeEnv),
    aiCliPath: env.AI_CLI_PATH || DEFAULT_AI_CLI_PATH,
    aiTraceExporter: readChoice(env, 'AI_TRACE_EXPORTER', AI_TRACE_EXPORTERS, 'file'),
    aiTraceFile: env.AI_TRACE_FILE || DEFAULT_AI_TRACE_FILE,
  };
}

/** Reads configuration from the given environment (defaults to process.env) so tests can inject values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  const nodeEnv = env.NODE_ENV ?? 'development';
  return {
    port,
    mongodbUri: env.MONGODB_URI ?? DEFAULT_MONGODB_URI,
    nodeEnv,
    frontendDistDir: env.FRONTEND_DIST_DIR || undefined,
    trustProxyHops: readTrustProxyHops(env, nodeEnv),
    logLevel: readLogLevel(env),
    ...readAiConfig(env, nodeEnv),
  };
}
