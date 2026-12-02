export interface ModelRequest {
  system: string;
  prompt: string;
  /** JSON Schema the answer must follow. */
  schema: object;
  /** Aborting it ends the call; the client answers with a failed result, it does not throw. */
  signal: AbortSignal;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Why a call failed. A class only: stderr, the prompt and the token are never part of it. */
export type ModelFailure =
  'missing-token' | 'aborted' | 'spawn-failed' | 'exit-nonzero' | 'unparseable' | 'cli-error';

export interface ModelResult {
  /** The model's answer as the client could read it; `null` when the call failed. Not yet validated. */
  output: unknown;
  usage: ModelUsage;
  durationMs: number;
  isError: boolean;
  failure?: ModelFailure;
}

/** The one interface the agent sees; the CLI client, the fake client and test stubs all implement it. */
export interface ModelClient {
  readonly model: string;
  send(request: ModelRequest): Promise<ModelResult>;
}

export const NO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0 };

/** A failed result: no output, no usage, the failure class. */
export function failedResult(failure: ModelFailure, durationMs: number): ModelResult {
  return { output: null, usage: NO_USAGE, durationMs, isError: true, failure };
}
