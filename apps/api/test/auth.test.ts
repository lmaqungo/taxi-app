// Accounts (spec §9, M3): sign up, log in, log out, pseudonymous display names, protected
// endpoints, no stored IP, and the per-IP auth rate limit.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { AUTH_ATTEMPTS_PER_MINUTE, MeResponseSchema } from '@taxi/shared';
import { testApp } from './helpers.ts';

const { pool, prisma, app } = testApp();
const PASSWORD = 'correct horse battery';

/** A fresh account's sign-up body; test accounts use @test.invalid and are deleted afterwards. */
function newAccount(name = `T ${randomUUID().slice(0, 12)}`) {
  return { name, email: `${randomUUID()}@test.invalid`, password: PASSWORD };
}

async function signUp(body: ReturnType<typeof newAccount>) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/sign-up/email').send(body);
  return { agent, res };
}

afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { endsWith: '@test.invalid' } } });
  await prisma.$disconnect();
  await pool.end();
});

describe('sign up, log in, log out', () => {
  it('signs up, is signed in at once, and sees only its own account', async () => {
    const account = newAccount();
    const { agent, res } = await signUp(account);
    expect(res.status).toBe(200);
    expect(String(res.headers['set-cookie'])).toMatch(/session_token=.+HttpOnly/i);

    const me = MeResponseSchema.parse((await agent.get('/api/me').expect(200)).body);
    expect(me).toMatchObject({ name: account.name, email: account.email, role: 'user' });
  });

  it('logs out, after which the old session is rejected', async () => {
    const { agent } = await signUp(newAccount());
    await agent.get('/api/me').expect(200);
    await agent.post('/api/auth/sign-out').set('Origin', 'http://localhost:5173').expect(200);
    await agent.get('/api/me').expect(401);
  });

  it('logs in with the right password only', async () => {
    const account = newAccount();
    await signUp(account);

    await request(app).post('/api/auth/sign-in/email').send({ email: account.email, password: 'wrong password' }).expect(401);

    const agent = request.agent(app);
    await agent.post('/api/auth/sign-in/email').send({ email: account.email, password: PASSWORD }).expect(200);
    expect(MeResponseSchema.parse((await agent.get('/api/me').expect(200)).body).name).toBe(account.name);
  });

  it('rejects a second account with the same email', async () => {
    const account = newAccount();
    await signUp(account);
    const { res } = await signUp({ ...newAccount(), email: account.email });
    expect(res.status).toBe(422);
  });
});

describe('protected endpoints', () => {
  it('reject anonymous requests with 401', async () => {
    const res = await request(app).get('/api/me').expect(401);
    expect(res.body).toMatchObject({ error: 'sign in required' });
  });

  it('refuse a signed-in request from another site (CSRF)', async () => {
    const { agent } = await signUp(newAccount());
    const res = await agent.post('/api/auth/sign-out').set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    await agent.get('/api/me').expect(200); // still signed in
  });

  it('reject a forged session cookie', async () => {
    await request(app).get('/api/me').set('Cookie', 'better-auth.session_token=forged.value').expect(401);
  });
});

describe('display names (pseudonymous, spec §9)', () => {
  it('are unique ignoring case', async () => {
    const name = `Thabo ${randomUUID().slice(0, 8)}`;
    expect((await signUp(newAccount(name))).res.status).toBe(200);
    const { res } = await signUp(newAccount(name.toUpperCase()));
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'DISPLAY_NAME_TAKEN' });
  });

  it.each([
    ['too short', 'ab'],
    ['an email address', 'me@example.com'],
    ['symbols', 'taxi!!!'],
  ])('reject %s', async (_label, name) => {
    const { res } = await signUp(newAccount(name));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'INVALID_DISPLAY_NAME' });
  });

  it('are stored trimmed', async () => {
    const name = `Sipho ${randomUUID().slice(0, 8)}`;
    const { agent } = await signUp(newAccount(`  ${name}  `));
    expect(MeResponseSchema.parse((await agent.get('/api/me').expect(200)).body).name).toBe(name);
  });
});

describe('roles', () => {
  it('cannot be set through sign-up', async () => {
    const account = newAccount();
    await request(app).post('/api/auth/sign-up/email').send({ ...account, role: 'admin' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: account.email } });
    expect(user.role).toBe('user');
  });
});

describe('privacy', () => {
  it('stores no IP address or user agent with a session', async () => {
    const account = newAccount();
    await request(app)
      .post('/api/auth/sign-up/email')
      .set('User-Agent', 'test-agent/1.0')
      .set('X-Forwarded-For', '203.0.113.7')
      .send(account)
      .expect(200);
    const sessions = await prisma.session.findMany({ where: { user: { email: account.email } } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ ipAddress: null, userAgent: null });
  });
});

describe('auth rate limit (spec §9)', () => {
  const limited = testApp({ rateLimit: true });
  afterAll(() => limited.pool.end());

  it(`allows ${AUTH_ATTEMPTS_PER_MINUTE} sign-in attempts per minute from one IP, then 429`, async () => {
    const body = { email: `${randomUUID()}@test.invalid`, password: 'whatever-password' };
    for (let i = 0; i < AUTH_ATTEMPTS_PER_MINUTE; i++) {
      await request(limited.app).post('/api/auth/sign-in/email').send(body).expect(401);
    }
    await request(limited.app).post('/api/auth/sign-in/email').send(body).expect(429);
  });

  it('ignores a client-sent IP header, so the limit cannot be dodged', async () => {
    // Same socket address as the test above, which used up the attempts.
    await request(limited.app)
      .post('/api/auth/sign-in/email')
      .set('X-Taxi-Client-Ip', '198.51.100.1')
      .set('X-Forwarded-For', '198.51.100.2')
      .send({ email: `${randomUUID()}@test.invalid`, password: 'whatever-password' })
      .expect(429);
  });
});
