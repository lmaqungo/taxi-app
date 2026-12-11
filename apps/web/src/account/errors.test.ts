import { describe, expect, it } from 'vitest';
import { authErrorMessage } from './errors.ts';

describe('authErrorMessage', () => {
  it('explains the rate limit', () => {
    expect(authErrorMessage({ status: 429 }, 'logIn')).toMatch(/wait a minute/i);
  });

  it('maps the api codes', () => {
    expect(authErrorMessage({ status: 422, code: 'DISPLAY_NAME_TAKEN' }, 'signUp')).toMatch(/taken/);
    expect(authErrorMessage({ status: 422, code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' }, 'signUp')).toMatch(/log in instead/i);
    expect(authErrorMessage({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' }, 'logIn')).toBe('Wrong email or password.');
  });

  it('passes on a display-name rule from the api', () => {
    const message = 'Display name must be at least 3 characters';
    expect(authErrorMessage({ status: 400, code: 'INVALID_DISPLAY_NAME', message }, 'signUp')).toBe(message);
  });

  it('hides server errors', () => {
    expect(authErrorMessage({ status: 500, message: 'stack trace' }, 'signUp')).toBe('Something went wrong. Try again.');
    expect(authErrorMessage({}, 'logIn')).toBe('Something went wrong. Try again.');
  });
});
