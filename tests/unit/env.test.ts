// tier: unit
// requires: nothing
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';

describe('loadConfig: agent settings (Task-42, step 1)', () => {
  it('defaults to the CLI provider, the Haiku model and a JSONL trace file', () => {
    const config = loadConfig({});
    expect(config.aiProvider).toBe('cli');
    expect(config.aiModel).toBe('claude-haiku-5-5');
    expect(config.aiTraceExporter).toBe('file');
    expect(config.aiTraceFile).toBe('logs/ai-traces.jsonl');
    expect(config.claudeOauthToken).toBeUndefined();
    expect(config.aiCliPath.replaceAll('\\', '/')).toMatch(/claude-code\/bin\/claude\.exe$/);
  });

  it('reads the model, provider, exporter, trace file and CLI path from the environment', () => {
    const config = loadConfig({
      AI_MODEL: 'some-model',
      AI_PROVIDER: 'fake',
      AI_TRACE_EXPORTER: 'console',
      AI_TRACE_FILE: 'out/t.jsonl',
      AI_CLI_PATH: '/opt/cli',
    });
    expect(config).toMatchObject({
      aiModel: 'some-model',
      aiProvider: 'fake',
      aiTraceExporter: 'console',
      aiTraceFile: 'out/t.jsonl',
      aiCliPath: '/opt/cli',
    });
  });

  it('is the only place the OAuth token is read, and an empty value counts as missing', () => {
    const env = { CLAUDE_CODE_OAUTH_TOKEN: 'placeholder-value' };
    expect(loadConfig(env).claudeOauthToken).toBe('placeholder-value');
    expect(loadConfig({ CLAUDE_CODE_OAUTH_TOKEN: '' }).claudeOauthToken).toBeUndefined();
  });

  it('refuses the fake provider in production (AC-15)', () => {
    expect(() => loadConfig({ AI_PROVIDER: 'fake', NODE_ENV: 'production' })).toThrow(
      /AI_PROVIDER=fake/,
    );
    expect(loadConfig({ AI_PROVIDER: 'cli', NODE_ENV: 'production' }).aiProvider).toBe('cli');
  });

  it('hands the agent CLI only the allowlisted variables, never the database URL, secrets or the token', () => {
    const config = loadConfig({
      PATH: '/bin',
      HOME: '/home/u',
      MONGODB_URI: 'mongodb://db.example/app',
      SESSION_SECRET: 'shh',
      CLAUDE_CODE_OAUTH_TOKEN: 'placeholder-value',
    });
    expect(config.aiCliBaseEnv).toEqual({ PATH: '/bin', HOME: '/home/u' });
  });

  it('rejects an unknown provider or exporter', () => {
    expect(() => loadConfig({ AI_PROVIDER: 'other' })).toThrow('Invalid AI_PROVIDER');
    expect(() => loadConfig({ AI_TRACE_EXPORTER: 'x' })).toThrow('Invalid AI_TRACE_EXPORTER');
  });
});
