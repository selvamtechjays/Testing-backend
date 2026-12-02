import type { TagRef, TaskRef } from './prompt.js';

/** Read access to the owner's data, bound to one owner at construction. The agent never gets a way to choose another. */
export interface ContextSource {
  listTags(): Promise<TagRef[]>;
  findSimilarTasks(text: string): Promise<TaskRef[]>;
}

export interface QuickAddContext {
  tags: TagRef[];
  similarTasks: TaskRef[];
  /** The only tag ids the answer may use. */
  tagIds: Set<string>;
  /** The only ids `possibleDuplicateOf` may use. */
  similarTaskIds: Set<string>;
}

/** Looks up the owner's tags and up to 5 similar pending tasks. Server code calls this, never the model (DEC-353). */
export async function loadQuickAddContext(
  source: ContextSource,
  text: string,
): Promise<QuickAddContext> {
  const [tags, similarTasks] = await Promise.all([
    source.listTags(),
    source.findSimilarTasks(text),
  ]);
  return {
    tags,
    similarTasks,
    tagIds: new Set(tags.map((tag) => tag.id.toLowerCase())),
    similarTaskIds: new Set(similarTasks.map((task) => task.id.toLowerCase())),
  };
}
