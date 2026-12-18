import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app.js';
/**
 * Boot an isolated in-memory MongoDB + Express app for one test file.
 * Registers the Jest hooks; returns a getter for the app.
 */
export function useTestApp() {
  let mongod;
  let app;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    app = createApp();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  return () => app;
}

/** Register a user through the API; returns { user, cookie }. */
export async function registerUser(agent, email, password = 'password123') {
  const res = await agent.post('/api/auth/register').send({ email, password }).expect(201);

  const cookie = (res.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
  return { user: res.body.data.user, cookie };
}

/** Finish onboarding for a session. */
export async function onboard(agent, name) {
  const res = await agent
    .patch('/api/users/me')
    .send({ name, nativeLanguage: 'en', learningLanguage: 'es', isOnboarded: true })
    .expect(200);
  return res.body.data.user;
}

/** Create a ready-to-use user: agent (logged in), cookie and id. */
export async function createReadyUser(app, email, name = 'Test User') {
  const agent = request.agent(app);
  const { user: created, cookie } = await registerUser(agent, email);
  const user = await onboard(agent, name);
  return { agent, user, cookie, id: created.id };
}
