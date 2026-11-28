import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH, passwordProblem } from './password';

describe('passwordProblem', () => {
  it('rejects a password that is too short', () => {
    expect(passwordProblem('a'.repeat(MIN_PASSWORD_LENGTH - 1))).toMatch(/at least 8/);
  });

  it('accepts a password at the minimum length', () => {
    expect(passwordProblem('a'.repeat(MIN_PASSWORD_LENGTH))).toBeNull();
  });

  it('rejects a confirmation that does not match', () => {
    expect(passwordProblem('correct horse', 'correct hors')).toBe('Those passwords do not match.');
  });

  it('ignores confirmation when it is not supplied', () => {
    expect(passwordProblem('correct horse')).toBeNull();
  });
});
