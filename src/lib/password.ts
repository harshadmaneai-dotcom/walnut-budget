/** One rule, stated once: sign-up, recovery and the change-password form all use it. */
export const MIN_PASSWORD_LENGTH = 8;

export function passwordProblem(password: string, confirm?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  }
  if (confirm !== undefined && password !== confirm) {
    return 'Those passwords do not match.';
  }
  return null;
}
