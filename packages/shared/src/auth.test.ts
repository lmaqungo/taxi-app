import { describe, expect, it } from 'vitest';
import { DisplayNameSchema, EmailSchema, PasswordSchema, SignInSchema, SignUpSchema } from './auth.ts';

describe('DisplayNameSchema', () => {
  it.each(['Thabo', 'taxi_fan-99', 'Mr. K', 'Zoë', '  Sipho  '])('accepts %j', (name) => {
    expect(DisplayNameSchema.safeParse(name).success).toBe(true);
  });

  it('trims surrounding spaces', () => {
    expect(DisplayNameSchema.parse('  Sipho  ')).toBe('Sipho');
  });

  it.each([
    ['too short', 'ab'],
    ['too long', 'x'.repeat(31)],
    ['an email address', 'me@example.com'],
    ['symbols', 'taxi!'],
    ['punctuation only', '...'],
    ['blank', '     '],
  ])('rejects %s', (_label, name) => {
    expect(DisplayNameSchema.safeParse(name).success).toBe(false);
  });
});

describe('EmailSchema', () => {
  it('normalises case and spaces', () => {
    expect(EmailSchema.parse(' Me@Example.COM ')).toBe('me@example.com');
  });

  it('rejects a non-address', () => {
    expect(EmailSchema.safeParse('not-an-email').success).toBe(false);
  });
});

describe('PasswordSchema', () => {
  it('needs 8 to 128 characters', () => {
    expect(PasswordSchema.safeParse('1234567').success).toBe(false);
    expect(PasswordSchema.safeParse('12345678').success).toBe(true);
    expect(PasswordSchema.safeParse('x'.repeat(129)).success).toBe(false);
  });
});

describe('SignUpSchema / SignInSchema', () => {
  it('parses a sign-up', () => {
    expect(SignUpSchema.parse({ name: 'Thabo', email: 'T@x.co', password: 'longenough' })).toEqual({
      name: 'Thabo',
      email: 't@x.co',
      password: 'longenough',
    });
  });

  it('only needs a non-empty password to sign in', () => {
    expect(SignInSchema.safeParse({ email: 't@x.co', password: 'x' }).success).toBe(true);
    expect(SignInSchema.safeParse({ email: 't@x.co', password: '' }).success).toBe(false);
  });
});
