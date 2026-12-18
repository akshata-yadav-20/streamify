import request from 'supertest';
import { useTestApp, registerUser, onboard } from './helpers.js';

const getApp = useTestApp();

describe('auth', () => {
  test('register sets a session cookie and returns the public user', async () => {
    const agent = request.agent(getApp());
    const { user } = await registerUser(agent, 'register@example.com');

    expect(user.email).toBe('register@example.com');
    expect(user).not.toHaveProperty('passwordHash');

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.data.user.id).toBe(user.id);
  });

  test('rejects duplicate emails', async () => {
    const agent = request.agent(getApp());
    await registerUser(agent, 'dupe@example.com');
    await request(getApp())
      .post('/api/auth/register')
      .send({ email: 'dupe@example.com', password: 'password123' })
      .expect(409);
  });

  test('rejects invalid input', async () => {
    const app = getApp();
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'not-an-email', password: 'password123' })
      .expect(400);
    await request(app)
      .post('/api/auth/register')
      .send({ email: 'short@example.com', password: 'short' })
      .expect(400);
  });

  test('login works, wrong password is rejected', async () => {
    const app = getApp();
    const agent = request.agent(app);
    await registerUser(agent, 'login@example.com');

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'wrongpassword' })
      .expect(401);

    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: 'login@example.com', password: 'password123' })
      .expect(200);
    expect(ok.body.data.user.email).toBe('login@example.com');
  });

  test('logout clears the session', async () => {
    const agent = request.agent(getApp());
    await registerUser(agent, 'logout@example.com');

    await agent.post('/api/auth/logout').expect(200);
    await agent.get('/api/auth/me').expect(401);
  });

  test('onboarding updates the profile', async () => {
    const agent = request.agent(getApp());
    await registerUser(agent, 'onboard@example.com');
    const user = await onboard(agent, 'Onboarded User');

    expect(user.isOnboarded).toBe(true);
    expect(user.name).toBe('Onboarded User');
  });

  test('password change requires the current password', async () => {
    const app = getApp();
    const agent = request.agent(app);
    await registerUser(agent, 'password@example.com');

    await agent
      .put('/api/users/me/password')
      .send({ currentPassword: 'wrongpass123', newPassword: 'newpassword123' })
      .expect(401);

    await agent
      .put('/api/users/me/password')
      .send({ currentPassword: 'password123', newPassword: 'newpassword123' })
      .expect(200);

    await request(app)
      .post('/api/auth/login')
      .send({ email: 'password@example.com', password: 'newpassword123' })
      .expect(200);
  });
});
