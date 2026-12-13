import { describe, expect, it } from 'vitest';
import { assertTransition, canTransition, isTerminal, TASK_TRANSITIONS, TaskTransitionError } from './state-machine';
import type { TaskStatus } from '@aiwm/shared';

const ALL: TaskStatus[] = [
  'PENDING',
  'QUEUED',
  'RUNNING',
  'WAITING_APPROVAL',
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
  'REJECTED',
];

describe('task state machine', () => {
  it('allows the documented happy path', () => {
    expect(canTransition('PENDING', 'QUEUED')).toBe(true);
    expect(canTransition('QUEUED', 'RUNNING')).toBe(true);
    expect(canTransition('RUNNING', 'SUCCEEDED')).toBe(true);
    expect(canTransition('RUNNING', 'WAITING_APPROVAL')).toBe(true);
    expect(canTransition('WAITING_APPROVAL', 'SUCCEEDED')).toBe(true);
  });

  it('rejects transitions out of terminal states', () => {
    for (const terminal of ['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'CANCELLED', 'REJECTED'] as TaskStatus[]) {
      expect(isTerminal(terminal)).toBe(true);
      for (const target of ALL) {
        expect(canTransition(terminal, target)).toBe(false);
      }
    }
  });

  it('rejects skipping the queue', () => {
    expect(() => assertTransition('PENDING', 'RUNNING')).toThrowError(TaskTransitionError);
  });

  it('only lists known target states', () => {
    for (const from of ALL) {
      for (const to of TASK_TRANSITIONS[from]) {
        expect(ALL).toContain(to);
      }
    }
  });
});
