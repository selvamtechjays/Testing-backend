import type { ModelClient, ModelRequest, ModelResult } from '../../src/ai/modelClient.js';

/** A successful model result carrying `output`, with usage counts a test can assert on. */
export function okResult(output: object): ModelResult {
  return {
    output,
    usage: { inputTokens: 120, outputTokens: 30 },
    durationMs: 7,
    isError: false,
  };
}

/** A valid model answer; override any field. */
export function draftOutput(overrides: object = {}): object {
  return {
    title: 'Pay rent',
    dueDate: '2026-03-06',
    priority: 'high',
    tagIds: [],
    possibleDuplicateOf: null,
    ...overrides,
  };
}

/** A model client that answers every call through `handler` and records the requests it saw. */
export function stubModelClient(
  handler: (request: ModelRequest) => ModelResult | Promise<ModelResult>,
) {
  const requests: ModelRequest[] = [];
  const client: ModelClient = {
    model: 'claude-haiku-5-5',
    async send(request) {
      requests.push(request);
      return handler(request);
    },
  };
  return { client, requests };
}
