import type { Logger } from './logger.js';

/** The slice of `process` this needs, so a test can pass an emitter instead of the real process. */
export interface ProcessLike {
  on(event: 'uncaughtException', listener: (error: Error) => void): unknown;
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  exit(code: number): void;
}

/**
 * The single error-logging path for failures outside a request: an uncaught exception or an unhandled promise
 * rejection is logged at `error` with its stack, then the process exits non-zero. A request's own failures go
 * through the error middleware instead. Adding an error-tracking SDK later is one edit here and one there.
 */
export function registerProcessErrorHandlers(logger: Logger, target: ProcessLike = process): void {
  target.on('uncaughtException', (error) => {
    logger.error({ err: error }, 'Uncaught exception');
    target.exit(1);
  });
  target.on('unhandledRejection', (reason) => {
    logger.error(
      { err: reason instanceof Error ? reason : new Error(String(reason)) },
      'Unhandled rejection',
    );
    target.exit(1);
  });
}
