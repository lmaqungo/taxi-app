/** The parts of a Better Auth client error the dialog uses. */
export interface AuthError {
  status?: number | undefined;
  code?: string | undefined;
  message?: string | undefined;
}

/** A message a person can act on, for an error from sign-up or log-in. */
export function authErrorMessage(error: AuthError, mode: 'logIn' | 'signUp'): string {
  if (error.status === 429) return 'Too many attempts. Wait a minute and try again.';
  switch (error.code) {
    case 'DISPLAY_NAME_TAKEN':
      return 'That display name is taken. Try another.';
    case 'INVALID_DISPLAY_NAME':
      return error.message ?? 'That display name isn’t allowed.';
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return 'An account with that email already exists. Log in instead.';
    case 'INVALID_EMAIL_OR_PASSWORD':
      return 'Wrong email or password.';
  }
  if (error.status === 401 && mode === 'logIn') return 'Wrong email or password.';
  if (error.status !== undefined && error.status < 500 && error.message) return error.message;
  return 'Something went wrong. Try again.';
}
