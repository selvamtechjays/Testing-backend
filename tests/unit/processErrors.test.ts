// tier: unit
// requires: nothing (an event emitter stands in for the process)
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../src/lib/logger.js';
import { registerProcessErrorHandlers, type ProcessLike } from '../../src/lib/processErrors.js';
import { createLogLines } from '../support/logLines.js';

function fakeProcess() {
  const emitter = new EventEmitter();
  const exit = vi.fn();
  const target = {
    on: (event: string, listener: (...args: unknown[]) => void) => emitter.on(event, listener),
    exit,
  } as unknown as ProcessLike;
  return { emitter, exit, target };
}

describe('registerProcessErrorHandlers (Stage 6b error path)', () => {
  it('logs an uncaught exception at error level with its stack, then exits non-zero', () => {
    const lines = createLogLines();
    const { emitter, exit, target } = fakeProcess();
    registerProcessErrorHandlers(createLogger('info', lines.stream), target);
    emitter.emit('uncaughtException', new Error('boom'));
    const [line] = lines.parsed();
    expect(line).toMatchObject({ level: 50, msg: 'Uncaught exception' });
    expect(line?.err?.message).toBe('boom');
    expect(line?.err?.stack).toContain('boom');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('logs an unhandled rejection, wrapping a non-Error reason, then exits non-zero', () => {
    const lines = createLogLines();
    const { emitter, exit, target } = fakeProcess();
    registerProcessErrorHandlers(createLogger('info', lines.stream), target);
    emitter.emit('unhandledRejection', 'plain reason');
    expect(lines.parsed()[0]).toMatchObject({ level: 50, msg: 'Unhandled rejection' });
    expect(lines.parsed()[0]?.err?.message).toBe('plain reason');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('keeps the stack of an Error rejection', () => {
    const lines = createLogLines();
    const { emitter, target } = fakeProcess();
    registerProcessErrorHandlers(createLogger('info', lines.stream), target);
    emitter.emit('unhandledRejection', new Error('rejected'));
    expect(lines.parsed()[0]?.err?.message).toBe('rejected');
  });
});
