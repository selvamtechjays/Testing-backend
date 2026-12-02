import type { ContextSource } from '../src/ai/quickAddContext.js';
import { rankSimilarTitles } from '../src/lib/titleSimilarity.js';
import type { GoldenCase } from './metrics.js';

/**
 * The context a golden case gives the agent: its own tags, and its pending tasks put through the real
 * similarity rule, so the eval exercises the same lookup the server does without a database.
 */
export function fixtureContext(goldenCase: GoldenCase): ContextSource {
  return {
    listTags: async () => goldenCase.tags,
    findSimilarTasks: async (text) =>
      rankSimilarTitles(text, goldenCase.pendingTasks).map(({ id, title }) => ({ id, title })),
  };
}
