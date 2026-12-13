import { describe, expect, it } from 'vitest';
import { AppError, ErrorCodes } from './errors';
import { isTerminalTaskStatus } from './enums';

describe('AppError', () => {
  it('builds the standard error envelope', () => {
    const error = new AppError(ErrorCodes.NOT_FOUND, 'Website not found', 404);
    expect(error.toEnvelope('req-1')).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Website not found',
        details: null,
        requestId: 'req-1',
      },
    });
  });
});

describe('task statuses', () => {
  it('knows terminal states', () => {
    expect(isTerminalTaskStatus('SUCCEEDED')).toBe(true);
    expect(isTerminalTaskStatus('RUNNING')).toBe(false);
  });
});
