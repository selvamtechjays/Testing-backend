import { createApp } from './app.js';
import { createClaudeCliClient } from './ai/claudeCliClient.js';
import { createFakeModelClient } from './ai/fakeModelClient.js';
import type { ModelClient } from './ai/modelClient.js';
import { createTracing } from './ai/tracing.js';
import { loadConfig, type AppConfig } from './config/env.js';
import { connectToMongo, isMongoConnected } from './db/mongo.js';
import { createLogger, type Logger } from './lib/logger.js';
import { registerProcessErrorHandlers } from './lib/processErrors.js';
import { AiDraft } from './models/AiDraft.js';
import { AiFeedback } from './models/AiFeedback.js';
import { Session } from './models/Session.js';
import { Tag } from './models/Tag.js';
import { Task } from './models/Task.js';
import { User } from './models/User.js';

/** The agent behind quick-add: scripted for local development, otherwise the pinned Claude Code CLI (DEC-351). */
function buildModelClient(config: AppConfig): ModelClient {
  if (config.aiProvider === 'fake') return createFakeModelClient();
  return createClaudeCliClient({
    cliPath: config.aiCliPath,
    model: config.aiModel,
    oauthToken: config.claudeOauthToken,
    baseEnv: config.aiCliBaseEnv,
  });
}

async function start(config: AppConfig, logger: Logger): Promise<void> {
  await connectToMongo(config.mongodbUri);
  // Unique, TTL and per-owner indexes must exist before the first request, or duplicate usernames could slip in.
  await Promise.all([
    User.init(),
    Session.init(),
    Task.init(),
    Tag.init(),
    AiDraft.init(),
    AiFeedback.init(),
  ]);
  // A missing token does not stop the app: quick-add drafts come back `needs_human` (DEC-338). Never log the value.
  if (config.aiProvider === 'cli' && !config.claudeOauthToken) {
    logger.warn('CLAUDE_CODE_OAUTH_TOKEN is not set; quick-add drafts will need a human');
  }
  const app = createApp({
    modelClient: buildModelClient(config),
    tracer: createTracing(config).tracer,
    isDbConnected: isMongoConnected,
    secureCookies: config.nodeEnv === 'production',
    // The per-address auth limits trust this many proxy hops (DEC-306); the count is verified against the host.
    trustProxyHops: config.trustProxyHops,
    frontendDistDir: config.frontendDistDir,
    logger,
  });
  app.listen(config.port, () => {
    logger.info({ port: config.port }, 'API listening');
  });
}

function main(): void {
  let config: AppConfig;
  try {
    config = loadConfig();
  } catch (err) {
    createLogger('info').fatal({ err }, 'Invalid configuration');
    process.exit(1);
  }
  const logger = createLogger(config.logLevel);
  registerProcessErrorHandlers(logger);
  start(config, logger).catch((err: unknown) => {
    logger.fatal({ err }, 'Failed to start API');
    process.exit(1);
  });
}

main();
