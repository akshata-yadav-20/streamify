import { useTestApp, createReadyUser } from './helpers.js';

const getApp = useTestApp();

async function befriend(a, b) {
  await a.agent.post('/api/friends/requests').send({ userId: b.id }).expect(201);
  const inbox = await b.agent.get('/api/friends/requests').expect(200);
  const requestId = inbox.body.data.incoming[0].id;
  await b.agent.post(`/api/friends/requests/${requestId}/accept`).expect(200);
}

describe('friends', () => {
  test('search, request, accept, list, unfriend', async () => {
    const app = getApp();
    const alice = await createReadyUser(app, 'alice@example.com', 'Alice Wonder');
    const bob = await createReadyUser(app, 'bob@example.com', 'Bob Builder');

    const search = await alice.agent.get('/api/users/search?q=Bob').expect(200);
    expect(search.body.data.users).toHaveLength(1);
    expect(search.body.data.users[0].id).toBe(bob.id);
    expect(search.body.data.users[0].relation).toBe('none');

    await alice.agent.post('/api/friends/requests').send({ userId: bob.id }).expect(201);

    const inbox = await bob.agent.get('/api/friends/requests').expect(200);
    expect(inbox.body.data.incoming).toHaveLength(1);

    await bob.agent
      .post(`/api/friends/requests/${inbox.body.data.incoming[0].id}/accept`)
      .expect(200);

    const friends = await alice.agent.get('/api/friends').expect(200);
    expect(friends.body.data.friends).toHaveLength(1);
    expect(friends.body.data.friends[0].id).toBe(bob.id);
    expect(friends.body.data.friends[0]).toHaveProperty('online');

    await alice.agent.delete(`/api/friends/${bob.id}`).expect(200);
    const after = await alice.agent.get('/api/friends').expect(200);
    expect(after.body.data.friends).toHaveLength(0);
  });

  test('cannot send a request to yourself', async () => {
    const app = getApp();
    const carol = await createReadyUser(app, 'carol@example.com', 'Carol');
    await carol.agent.post('/api/friends/requests').send({ userId: carol.id }).expect(400);
  });

  test('blocking removes the friendship and hides the user from search', async () => {
    const app = getApp();
    const dave = await createReadyUser(app, 'dave@example.com', 'Dave D');
    const erin = await createReadyUser(app, 'erin@example.com', 'Erin E');
    await befriend(dave, erin);

    await dave.agent.post(`/api/users/${erin.id}/block`).expect(200);

    const friends = await dave.agent.get('/api/friends').expect(200);
    expect(friends.body.data.friends).toHaveLength(0);

    const search = await dave.agent.get('/api/users/search?q=Erin').expect(200);
    expect(search.body.data.users).toHaveLength(0);

    // The blocked user does not see the blocker either.
    const reverse = await erin.agent.get('/api/users/search?q=Dave').expect(200);
    expect(reverse.body.data.users).toHaveLength(0);

    await dave.agent.delete(`/api/users/${erin.id}/block`).expect(200);
  });

  test('only the recipient can accept a request', async () => {
    const app = getApp();
    const frank = await createReadyUser(app, 'frank@example.com', 'Frank');
    const grace = await createReadyUser(app, 'grace@example.com', 'Grace');

    await frank.agent.post('/api/friends/requests').send({ userId: grace.id }).expect(201);
    const inbox = await grace.agent.get('/api/friends/requests').expect(200);
    const requestId = inbox.body.data.incoming[0].id;

    // The sender cannot accept their own request.
    await frank.agent.post(`/api/friends/requests/${requestId}/accept`).expect(403);
  });
});
