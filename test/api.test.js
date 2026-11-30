'use strict';

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../server/app');
const { createOllamaClient, LlmUnavailable } = require('../server/ollama');

// ---------- fake Ollama used by the app under test ----------

let aiMode = 'ok'; // 'ok' | 'offline'
const researchPrompts = [];
const suggestionPrompts = [];
const fakeOllama = {
  model: 'llama3.2',
  async status() {
    return { online: aiMode === 'ok', model: 'llama3.2', modelReady: aiMode === 'ok' };
  },
  async generateJson(prompt) {
    if (aiMode === 'offline') throw new LlmUnavailable('The AI assistant is offline.');
    if (prompt.includes('FAKE flight options')) {
      return { flights: [
        { airline: 'Demo Air Test', flightNumber: 'DA123', departs: '2027-05-01T08:00', durationMinutes: 210, stops: 0, price: 333, cabin: 'Economy', baggage: '1 carry-on', from: { name: 'Kennedy Demo Airport', address: '1 Airport Way, New York' }, to: { name: 'Lisbon Demo Airport', address: 'Av. Demo 1, Lisbon' } },
        { airline: 'Cheap Hop', departs: '2027-05-01T14:00', stops: 1, price: 199 },
        { airline: '', departs: '2027-05-01T14:00', stops: 0, price: 500 },
      ] };
    }
    if (prompt.includes('FAKE hotels')) {
      return { hotels: [
        { name: 'Harbour Demo Hotel', rating: 4.4, pricePerNight: 150, address: '5 Quay Road, Lisbon', neighborhood: 'Waterfront', distanceKm: 1.2, amenities: ['Free Wi-Fi', 'Breakfast'], checkIn: '14:00', checkOut: '12:00' },
        { name: 'Old Town Demo Inn', rating: 3.9, pricePerNight: 95 },
      ] };
    }
    if (prompt.includes('"highlights"')) {
      researchPrompts.push(prompt);
      return { summary: 'Sample flights are cheapest; the harbour hotel is the best value.', highlights: ['Fly early', 'Book the harbour hotel', 'x'.repeat(300)] };
    }
    if (prompt.includes('"suggestions"')) {
      suggestionPrompts.push(prompt);
      return {
        suggestions: [
          { title: 'Hike the Dolomites', location: 'Italy', category: 'outdoors', why: 'Stunning views.' },
          { title: '', location: 'Nowhere', category: 'travel', why: 'Empty title is dropped.' },
          { title: 'Mystery trip', location: 'Somewhere', category: 'bogus', why: 'Bad category.' },
        ],
      };
    }
    return {
      summary: 'Go early in the morning.',
      tips: ['Book ahead', '', 'Bring layers'],
      bestTime: 'June to September',
      budgetHint: '$50-$120',
    };
  },
};

const { createMockProvider } = require('../server/travel/mock');
const { createDemoProvider } = require('../server/travel/demo');
const { server, db, photosDir } = createApp({
  dbPath: ':memory:',
  ollama: fakeOllama,
  providers: [createMockProvider()],
});
let base;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
});

async function call(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}


// Demo checkout: marks a person as subscribed so they can edit shared lists in tests.
async function subscribe(u) {
  return call('POST', '/api/billing/subscribe', { token: u.token });
}
let seq = 0;
async function registerUser(displayName) {
  seq += 1;
  const username = `friend${seq}`;
  const { status, data } = await call('POST', '/api/auth/register', {
    body: { username, password: 'correct horse', displayName },
  });
  assert.equal(status, 201);
  return { token: data.token, id: data.user.id, username, displayName };
}

describe('auth', () => {
  test('rejects weak passwords and invalid usernames', async () => {
    let r = await call('POST', '/api/auth/register', { body: { username: 'abc', password: 'short' } });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /8 characters/);

    r = await call('POST', '/api/auth/register', { body: { username: 'no spaces!', password: 'longenough' } });
    assert.equal(r.status, 400);
  });

  test('registers, rejects duplicates case-insensitively, and logs in', async () => {
    const r1 = await call('POST', '/api/auth/register', {
      body: { username: 'Alice_Trips', password: 'longenough', displayName: 'Alice' },
    });
    assert.equal(r1.status, 201);
    assert.ok(r1.data.token);

    const dup = await call('POST', '/api/auth/register', {
      body: { username: 'alice_trips', password: 'longenough' },
    });
    assert.equal(dup.status, 409);

    const bad = await call('POST', '/api/auth/login', { body: { username: 'alice_trips', password: 'wrongpass' } });
    assert.equal(bad.status, 401);

    const ok = await call('POST', '/api/auth/login', { body: { username: 'ALICE_TRIPS', password: 'longenough' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.displayName, 'Alice');
  });

  test('protected routes need a valid token, and logout revokes it', async () => {
    const u = await registerUser('Temp');
    assert.equal((await call('GET', '/api/lists')).status, 401);
    assert.equal((await call('GET', '/api/me', { token: u.token })).status, 200);

    await call('POST', '/api/auth/logout', { token: u.token, body: {} });
    assert.equal((await call('GET', '/api/me', { token: u.token })).status, 401);
  });
});

describe('demo auto sign-in', () => {
  test('signs in the demo account without a password when enabled', async () => {
    const r = await call('POST', '/api/auth/auto', { body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.username, 'demo');
    assert.equal((await call('GET', '/api/me', { token: r.data.token })).status, 200);
    const again = await call('POST', '/api/auth/auto', { body: {} });
    assert.equal(again.data.user.id, r.data.user.id, 'same demo account each time');
  });

  test('is unavailable when disabled', async () => {
    const { createApp: makeApp } = require('../server/app');
    const off = makeApp({ dbPath: ':memory:', ollama: fakeOllama, providers: [], autoSignIn: false });
    await new Promise((resolve) => off.server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${off.server.address().port}/api/auth/auto`, { method: 'POST' });
      assert.equal(res.status, 404);
    } finally {
      await new Promise((resolve) => off.server.close(resolve));
      off.db.close();
    }
  });
});

describe('lists and collaboration', () => {
  let owner;
  let friend;
  let outsider;
  let listId;
  let inviteCode;

  before(async () => {
    owner = await registerUser('Owner');
    friend = await registerUser('Friend');
    outsider = await registerUser('Outsider');
  });

  test('owner creates a list with a theme and invite code', async () => {
    const r = await call('POST', '/api/lists', {
      token: owner.token,
      body: { name: 'Japan 2027', description: 'Cherry blossoms and ramen', theme: 'travel' },
    });
    assert.equal(r.status, 201);
    listId = r.data.id;

    const detail = await call('GET', `/api/lists/${listId}`, { token: owner.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.theme, 'travel');
    assert.equal(detail.data.isOwner, true);
    assert.match(detail.data.inviteCode, /^[0-9A-F]{8}$/);
    inviteCode = detail.data.inviteCode;
  });

  test('a list name is required', async () => {
    const r = await call('POST', '/api/lists', { token: owner.token, body: { name: '   ' } });
    assert.equal(r.status, 400);
  });

  test('a friend can join with the invite code and sees the list', async () => {
    const r = await call('POST', '/api/lists/join', { token: friend.token, body: { code: inviteCode.toLowerCase() } });
    assert.equal(r.status, 200);
    assert.equal(r.data.id, listId);

    const detail = await call('GET', `/api/lists/${listId}`, { token: friend.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.isOwner, false);
    assert.equal(detail.data.members.length, 2);
  });

  test('joining twice is harmless and bad codes return 404', async () => {
    assert.equal((await call('POST', '/api/lists/join', { token: friend.token, body: { code: inviteCode } })).status, 200);
    assert.equal((await call('GET', `/api/lists/${listId}`, { token: friend.token })).data.members.length, 2);
    assert.equal((await call('POST', '/api/lists/join', { token: friend.token, body: { code: 'NOPE0000' } })).status, 404);
  });

  test('non-members cannot read or write a list (404, not 403)', async () => {
    assert.equal((await call('GET', `/api/lists/${listId}`, { token: outsider.token })).status, 404);
    const r = await call('POST', `/api/lists/${listId}/items`, { token: outsider.token, body: { title: 'Sneaky' } });
    assert.equal(r.status, 404);
  });

  test('the lists index only includes lists the user belongs to', async () => {
    const mine = await call('GET', '/api/lists', { token: outsider.token });
    assert.deepEqual(mine.data, []);
    const friends = await call('GET', '/api/lists', { token: friend.token });
    assert.equal(friends.data[0].name, 'Japan 2027');
    assert.equal(friends.data[0].isOwner, false);
  });
});

describe('items, votes and comments', () => {
  let owner;
  let friend;
  let listId;
  let itemId;

  before(async () => {
    owner = await registerUser('Host');
    friend = await registerUser('Buddy');
    await subscribe(owner);
    await subscribe(friend);
    const created = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Summer fest' } });
    listId = created.data.id;
    const code = (await call('GET', `/api/lists/${listId}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: friend.token, body: { code } });
  });

  test('adds an item, validating the target date', async () => {
    const bad = await call('POST', `/api/lists/${listId}/items`, {
      token: friend.token, body: { title: 'Concert', targetDate: '31/12/2027' },
    });
    assert.equal(bad.status, 400);

    const ok = await call('POST', `/api/lists/${listId}/items`, {
      token: friend.token,
      body: { title: 'Glastonbury', location: 'UK', category: 'event', targetDate: '2027-06-24', notes: 'Tickets!' },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.category, 'event');
    assert.equal(ok.data.createdByName, 'Buddy');
    assert.equal(ok.data.done, false);
    itemId = ok.data.id;
  });

  test('unknown categories fall back to "other"', async () => {
    const r = await call('POST', `/api/lists/${listId}/items`, {
      token: owner.token, body: { title: 'Mystery', category: 'skydiving' },
    });
    assert.equal(r.data.category, 'other');
  });

  test('marking done sets and clears completedAt', async () => {
    let r = await call('PATCH', `/api/items/${itemId}`, { token: owner.token, body: { done: true } });
    assert.equal(r.data.done, true);
    assert.ok(r.data.completedAt);
    assert.equal(r.data.title, 'Glastonbury', 'unspecified fields are kept');

    r = await call('PATCH', `/api/items/${itemId}`, { token: owner.token, body: { done: false } });
    assert.equal(r.data.done, false);
    assert.equal(r.data.completedAt, null);
  });

  test('votes toggle on and off', async () => {
    let r = await call('POST', `/api/items/${itemId}/vote`, { token: owner.token });
    assert.equal(r.data.votes, 1);
    assert.equal(r.data.votedByMe, true);

    r = await call('POST', `/api/items/${itemId}/vote`, { token: owner.token });
    assert.equal(r.data.votes, 0);
    assert.equal(r.data.votedByMe, false);
  });

  test('comments are added and returned with the item', async () => {
    const r = await call('POST', `/api/items/${itemId}/comments`, {
      token: owner.token, body: { body: 'I am in!' },
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.comments.length, 1);
    assert.equal(r.data.comments[0].author, 'Host');
  });

  test('list detail groups comments under their items and orders done items last', async () => {
    const second = await call('POST', `/api/lists/${listId}/items`, { token: owner.token, body: { title: 'Zzz' } });
    await call('PATCH', `/api/items/${second.data.id}`, { token: owner.token, body: { done: true } });
    const detail = await call('GET', `/api/lists/${listId}`, { token: friend.token });
    const titles = detail.data.items.map((i) => i.title);
    assert.equal(titles.at(-1), 'Zzz');
    const glasto = detail.data.items.find((i) => i.id === itemId);
    assert.equal(glasto.comments.length, 1);
  });

  test('only the creator or list owner can delete an item', async () => {
    const third = await registerUser('Guest');
    await subscribe(third);
    const code = (await call('GET', `/api/lists/${listId}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: third.token, body: { code } });

    const made = await call('POST', `/api/lists/${listId}/items`, { token: friend.token, body: { title: 'Buddy idea' } });
    const denied = await call('DELETE', `/api/items/${made.data.id}`, { token: third.token });
    assert.equal(denied.status, 403);

    assert.equal((await call('DELETE', `/api/items/${made.data.id}`, { token: owner.token })).status, 200);
    assert.equal((await call('DELETE', `/api/items/${made.data.id}`, { token: owner.token })).status, 404);
  });

  test('only the owner can delete the whole list', async () => {
    const throwaway = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Temp' } });
    const code = (await call('GET', `/api/lists/${throwaway.data.id}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: friend.token, body: { code } });

    assert.equal((await call('DELETE', `/api/lists/${throwaway.data.id}`, { token: friend.token })).status, 403);
    assert.equal((await call('DELETE', `/api/lists/${throwaway.data.id}`, { token: owner.token })).status, 200);
  });
});

describe('AI assistant routes', () => {
  let owner;
  let listId;
  let itemId;

  before(async () => {
    owner = await registerUser('Planner');
    const created = await call('POST', '/api/lists', {
      token: owner.token, body: { name: 'Adventure', theme: 'mixed', area: 'Kyoto' },
    });
    listId = created.data.id;
    const item = await call('POST', `/api/lists/${listId}/items`, {
      token: owner.token, body: { title: 'Sunrise at Mount Fuji', location: 'Japan' },
    });
    itemId = item.data.id;
  });

  after(() => { aiMode = 'ok'; });

  test('status reports readiness', async () => {
    aiMode = 'ok';
    const r = await call('GET', '/api/ai/status', { token: owner.token });
    assert.deepEqual(r.data, { online: true, model: 'llama3.2', modelReady: true });
  });

  test('ideas stay in the list\'s area, and a list without one is asked to set it first', async () => {
    aiMode = 'ok';
    await call('POST', `/api/lists/${listId}/ai/suggestions`, { token: owner.token, body: { request: 'day trips' } });
    const prompt = suggestionPrompts.at(-1);
    assert.match(prompt, /Area: Kyoto/);
    assert.match(prompt, /Every idea must be in Kyoto or within about an hour/);

    const bare = await call('POST', '/api/lists', { token: owner.token, body: { name: 'No area yet' } });
    const r = await call('POST', `/api/lists/${bare.data.id}/ai/suggestions`, { token: owner.token, body: {} });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /Set an area for this list first/);
  });

  test('the area can be set after the list is made', async () => {
    const bare = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Set later' } });
    await call('PATCH', `/api/lists/${bare.data.id}`, { token: owner.token, body: { area: '  Lisbon  ' } });
    const detail = await call('GET', `/api/lists/${bare.data.id}`, { token: owner.token });
    assert.equal(detail.data.area, 'Lisbon');
  });

  test('suggestions are sanitised: blank titles dropped, bad categories replaced', async () => {
    aiMode = 'ok';
    const r = await call('POST', `/api/lists/${listId}/ai/suggestions`, {
      token: owner.token, body: { request: 'cheap weekend trips' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.suggestions.length, 2);
    assert.equal(r.data.suggestions[0].title, 'Hike the Dolomites');
    assert.equal(r.data.suggestions[1].category, 'other');
  });

  test('item tips are normalised', async () => {
    const r = await call('POST', `/api/items/${itemId}/ai/tips`, { token: owner.token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.tips, ['Book ahead', 'Bring layers']);
    assert.equal(r.data.budgetHint, '$50-$120');
  });

  test('when Ollama is offline the app returns 503 with a helpful message', async () => {
    aiMode = 'offline';
    const r = await call('POST', `/api/lists/${listId}/ai/suggestions`, { token: owner.token, body: {} });
    assert.equal(r.status, 503);
    assert.match(r.data.error, /offline/);

    const status = await call('GET', '/api/ai/status', { token: owner.token });
    assert.equal(status.data.online, false);
    aiMode = 'ok';
  });

  test('AI routes respect list membership', async () => {
    const stranger = await registerUser('Stranger');
    const r = await call('POST', `/api/lists/${listId}/ai/suggestions`, { token: stranger.token, body: {} });
    assert.equal(r.status, 404);
  });
});

describe('Ollama client', () => {
  let stub;
  let stubBase;
  let stubMode = 'ok';

  before(async () => {
    stub = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        if (req.url === '/api/tags') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }));
        }
        if (req.url === '/api/generate') {
          if (stubMode === 'bad') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ response: 'not json at all' }));
          }
          const sent = JSON.parse(raw);
          assert.equal(sent.stream, false);
          assert.equal(sent.format, 'json');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ response: JSON.stringify({ ok: true, model: sent.model }) }));
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
    stubBase = `http://127.0.0.1:${stub.address().port}`;
  });

  after(() => new Promise((resolve) => stub.close(resolve)));

  test('generateJson parses the model output', async () => {
    const client = createOllamaClient({ baseUrl: stubBase, model: 'llama3.2' });
    const out = await client.generateJson('hello');
    assert.deepEqual(out, { ok: true, model: 'llama3.2' });
  });

  test('status treats "llama3.2" and "llama3.2:latest" as the same model', async () => {
    const client = createOllamaClient({ baseUrl: stubBase, model: 'llama3.2' });
    assert.deepEqual(await client.status(), { online: true, model: 'llama3.2', modelReady: true });
    const other = createOllamaClient({ baseUrl: stubBase, model: 'mistral' });
    assert.equal((await other.status()).modelReady, false);
  });

  test('unreadable model output raises LlmUnavailable', async () => {
    stubMode = 'bad';
    const client = createOllamaClient({ baseUrl: stubBase });
    await assert.rejects(client.generateJson('x'), LlmUnavailable);
    stubMode = 'ok';
  });

  test('an unreachable server reports offline instead of crashing', async () => {
    const client = createOllamaClient({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 500 });
    await assert.rejects(client.generateJson('x'), /offline/);
    assert.equal((await client.status()).online, false);
  });
});

describe('trip research', () => {
  let user;
  before(async () => { user = await registerUser('Scout'); });

  const trip = {
    origin: 'New York', destination: 'Lisbon', departDate: '2027-05-01', returnDate: '2027-05-05', guests: 2,
  };

  test('validates airport codes, dates and guests', async () => {
    let r = await call('POST', '/api/research', { token: user.token, body: { ...trip, origin: 'N' } });
    assert.equal(r.status, 400);
    r = await call('POST', '/api/research', { token: user.token, body: { ...trip, destination: '' } });
    assert.equal(r.status, 400);
    r = await call('POST', '/api/research', { token: user.token, body: { ...trip, departDate: '' } });
    assert.equal(r.status, 400);
    r = await call('POST', '/api/research', { token: user.token, body: { ...trip, returnDate: '2027-04-30' } });
    assert.equal(r.status, 400);
  });

  test('returns flights, hotels, per-source status and an AI summary', async () => {
    const r = await call('POST', '/api/research', { token: user.token, body: trip });
    assert.equal(r.status, 200);
    assert.equal(r.data.query.origin, 'New York');
    assert.ok(r.data.flights.length > 0);
    assert.ok(r.data.hotels.length > 0);
    assert.equal(r.data.flights[0].mode, 'sample');
    assert.ok(r.data.sources.every((s) => s.status === 'ok'));
    assert.deepEqual(r.data.sources.map((s) => s.kind).sort(), ['flights', 'hotels']);
    assert.match(r.data.analysis.summary, /Sample flights/);
    assert.ok(r.data.analysis.highlights.every((h) => h.length <= 200));
    assert.equal(r.data.aiError, null);
  });

  test('the model receives the search results to summarise', async () => {
    const prompt = researchPrompts.at(-1);
    assert.match(prompt, /Use ONLY the data below/);
    assert.match(prompt, /Northwind Air|Skyline|Blue Meridian|Coastal Jet/);
  });

  test('repeat searches are served from cache', async () => {
    const r = await call('POST', '/api/research', { token: user.token, body: trip });
    assert.ok(r.data.sources.every((s) => s.cached === true));
  });

  test('results still return when Ollama is offline', async () => {
    aiMode = 'offline';
    const r = await call('POST', '/api/research', { token: user.token, body: { ...trip, guests: 3 } });
    assert.equal(r.status, 200);
    assert.ok(r.data.flights.length > 0);
    assert.match(r.data.aiError, /offline/);
    aiMode = 'ok';
  });

  test('requires sign-in and reports provider modes', async () => {
    assert.equal((await call('POST', '/api/research', { body: trip })).status, 401);
    const r = await call('GET', '/api/travel/providers', { token: user.token });
    assert.deepEqual(r.data, [{ name: 'sample-data', mode: 'sample', kinds: ['flights', 'hotels'] }]);
  });
});

describe('friends, collaboration and photo albums', () => {
  let ana;
  let ben;
  let cy;
  let listId;

  // 1x1 PNG and a fake "JPEG" that is really text (signature check must reject it)
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const FAKE_JPEG = 'data:image/jpeg;base64,' + Buffer.from('not really a jpeg').toString('base64');

  before(async () => {
    ana = await registerUser('Ana');
    ben = await registerUser('Ben');
    cy = await registerUser('Cy');
    await subscribe(ana);
    await subscribe(ben);
    const created = await call('POST', '/api/lists', { token: ana.token, body: { name: 'Road trip 2027' } });
    listId = created.data.id;
  });

  test('friend requests need acceptance and show in the right buckets', async () => {
    let r = await call('POST', '/api/friends', { token: ana.token, body: { username: ben.username } });
    assert.equal(r.data.status, 'pending');

    const benView = await call('GET', '/api/friends', { token: ben.token });
    assert.equal(benView.data.incoming[0].username, ana.username);
    assert.equal(benView.data.friends.length, 0);

    r = await call('POST', `/api/friends/${ana.id}/accept`, { token: ben.token });
    assert.equal(r.status, 200, 'Ben can accept Ana by her id');
  });

  test('both sides see each other as friends after acceptance', async () => {
    const list = await call('GET', '/api/friends', { token: ana.token });
    assert.equal(list.data.friends[0].displayName, 'Ben');
  });

  test('you cannot add yourself or an unknown user', async () => {
    assert.equal((await call('POST', '/api/friends', { token: ana.token, body: { username: ana.username } })).status, 400);
    assert.equal((await call('POST', '/api/friends', { token: ana.token, body: { username: 'nobody_here_123' } })).status, 404);
  });

  test('a profile shows shared lists only to friends', async () => {
    const benId = (await call('GET', '/api/me', { token: ben.token })).data.id;
    // Ben is not on Ana's list yet, so nothing is shared
    let profile = await call('GET', `/api/users/${benId}`, { token: ana.token });
    assert.equal(profile.data.isFriend, true);
    assert.equal(profile.data.current.length, 0);

    // Cy is not a friend of anyone, so Ana sees no lists on Cy's profile
    const cyId = (await call('GET', '/api/me', { token: cy.token })).data.id;
    profile = await call('GET', `/api/users/${cyId}`, { token: ana.token });
    assert.equal(profile.data.isFriend, false);
    assert.deepEqual(profile.data.current, []);
  });

  test('a friend can be invited into a list, but strangers cannot', async () => {
    let r = await call('POST', `/api/lists/${listId}/members`, { token: ana.token, body: { username: cy.username } });
    assert.equal(r.status, 403);

    r = await call('POST', `/api/lists/${listId}/members`, { token: ana.token, body: { username: ben.username } });
    assert.equal(r.status, 200);

    const detail = await call('GET', `/api/lists/${listId}`, { token: ben.token });
    assert.equal(detail.status, 200);
    assert.equal(detail.data.members.length, 2);
  });

  test('a list member can archive it, moving it to Past on profiles', async () => {
    let r = await call('PATCH', `/api/lists/${listId}`, { token: ben.token, body: { archived: true } });
    assert.equal(r.data.archived, true);

    const anaId = (await call('GET', '/api/me', { token: ana.token })).data.id;
    const profile = await call('GET', `/api/users/${anaId}`, { token: ben.token });
    assert.equal(profile.data.past[0].name, 'Road trip 2027');
    assert.equal(profile.data.current.length, 0);

    r = await call('PATCH', `/api/lists/${listId}`, { token: ana.token, body: { archived: false } });
    assert.equal(r.data.archived, false);
  });

  test('photos: upload checks type and signature, then members can view', async () => {
    let r = await call('POST', `/api/lists/${listId}/photos`, { token: ana.token, body: { dataUrl: FAKE_JPEG } });
    assert.equal(r.status, 400, 'fake jpeg rejected');

    r = await call('POST', `/api/lists/${listId}/photos`, { token: ana.token, body: { dataUrl: 'data:text/plain;base64,AAAA' } });
    assert.equal(r.status, 400);

    r = await call('POST', `/api/lists/${listId}/photos`, { token: ana.token, body: { dataUrl: PNG, caption: 'Day one' } });
    assert.equal(r.status, 201);
    const photoId = r.data.id;

    const album = await call('GET', `/api/lists/${listId}/photos`, { token: ben.token });
    assert.equal(album.data.length, 1);
    assert.equal(album.data[0].caption, 'Day one');
    assert.equal(album.data[0].uploadedByName, 'Ana');

    const file = await fetch(`${base}/api/photos/${photoId}/file`, { headers: { Authorization: `Bearer ${ben.token}` } });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.equal((await file.arrayBuffer()).byteLength > 0, true);
  });

  test('photo files are hidden from non-members', async () => {
    const album = await call('GET', `/api/lists/${listId}/photos`, { token: ana.token });
    const id = album.data[0].id;
    const res = await fetch(`${base}/api/photos/${id}/file`, { headers: { Authorization: `Bearer ${cy.token}` } });
    assert.equal(res.status, 404);
  });

  test('only the uploader or owner can delete a photo', async () => {
    const album = await call('GET', `/api/lists/${listId}/photos`, { token: ana.token });
    const id = album.data[0].id;
    assert.equal((await call('DELETE', `/api/photos/${id}`, { token: ben.token })).status, 403);
    assert.equal((await call('DELETE', `/api/photos/${id}`, { token: ana.token })).status, 200);
    assert.equal((await call('GET', `/api/lists/${listId}/photos`, { token: ana.token })).data.length, 0);
  });
});

describe('business rules: view only, subscriptions and group passes', () => {
  let owner, friend, guest, listId;
  const sharedList = async () => {
    const created = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Rules list' } });
    const id = created.data.id;
    const code = (await call('GET', `/api/lists/${id}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: friend.token, body: { code } });
    return id;
  };

  before(async () => {
    owner = await registerUser('RuleOwner');
    friend = await registerUser('RuleFriend');
    guest = await registerUser('RuleGuest');
    await subscribe(owner);
    listId = await sharedList();
  });

  test('a solo list is free to edit, a shared list is view only without a subscription', async () => {
    const solo = await call('POST', '/api/lists', { token: guest.token, body: { name: 'Solo' } });
    const add = await call('POST', `/api/lists/${solo.data.id}/items`, { token: guest.token, body: { title: 'Mine' } });
    assert.equal(add.status, 201);

    const denied = await call('POST', `/api/lists/${listId}/items`, { token: friend.token, body: { title: 'Nope' } });
    assert.equal(denied.status, 402);
    assert.match(denied.data.error, /View only/);
    const view = await call('GET', `/api/lists/${listId}`, { token: friend.token });
    assert.equal(view.status, 200, 'view only can still read the list');
    assert.equal(view.data.members.find((m) => m.displayName === 'RuleFriend').status, 'view');
  });

  test('a view-only member can read comments but cannot comment or vote', async () => {
    const item = (await call('POST', `/api/lists/${listId}/items`, { token: owner.token, body: { title: 'Talk about it' } })).data;
    await call('POST', `/api/items/${item.id}/comments`, { token: owner.token, body: { body: 'Hello all' } });
    const detail = await call('GET', `/api/lists/${listId}`, { token: friend.token });
    assert.equal(detail.data.items.find((i) => i.id === item.id).comments[0].body, 'Hello all');
    assert.equal((await call('POST', `/api/items/${item.id}/comments`, { token: friend.token, body: { body: 'Me' } })).status, 402);
    assert.equal((await call('POST', `/api/items/${item.id}/vote`, { token: friend.token })).status, 402);
  });

  test('a subscription lets a friend edit the shared list', async () => {
    await subscribe(friend);
    const r = await call('POST', `/api/lists/${listId}/items`, { token: friend.token, body: { title: 'Now allowed' } });
    assert.equal(r.status, 201);
  });

  test('a group pass covers the first 10 members, lasts 45 days, and is refused while one is active', async () => {
    const big = await call('POST', '/api/lists', { token: guest.token, body: { name: 'Big group' } });
    const bigId = big.data.id;
    const code = (await call('GET', `/api/lists/${bigId}`, { token: guest.token })).data.inviteCode;
    const people = [];
    for (let i = 0; i < 10; i += 1) {
      const u = await registerUser(`Pass${i}`);
      people.push(u);
      await call('POST', '/api/lists/join', { token: u.token, body: { code } });
    }
    const late = await registerUser('PassLate');
    await call('POST', '/api/lists/join', { token: late.token, body: { code } });

    const bought = await call('POST', `/api/lists/${bigId}/pass`, { token: people[0].token });
    assert.equal(bought.status, 201);
    assert.equal(bought.data.covers, 10);
    const days = (bought.data.expiresAt - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(days > 44 && days < 46, `about 45 days, got ${days}`);

    // The list's creator is the first member, so the pass covers the creator and the first nine who joined.
    assert.equal((await call('POST', `/api/lists/${bigId}/items`, { token: people[8].token, body: { title: 'Tenth' } })).status, 201);
    assert.equal((await call('POST', `/api/lists/${bigId}/items`, { token: people[9].token, body: { title: 'Eleventh' } })).status, 402);
    assert.equal((await call('POST', `/api/lists/${bigId}/items`, { token: late.token, body: { title: 'Twelfth' } })).status, 402);
    assert.equal((await call('POST', `/api/lists/${bigId}/pass`, { token: people[1].token })).status, 409);
  });

  test('a group pass for a trip lasts until 3 days after the latest target date when that is later', async () => {
    const trip = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Far trip' } });
    const code = (await call('GET', `/api/lists/${trip.data.id}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: guest.token, body: { code } });
    await call('POST', `/api/lists/${trip.data.id}/items`, { token: owner.token, body: { title: 'Flight', targetDate: '2040-06-10' } });
    const bought = await call('POST', `/api/lists/${trip.data.id}/pass`, { token: owner.token });
    assert.equal(bought.status, 201);
    assert.equal(new Date(bought.data.expiresAt).toISOString().slice(0, 10), '2040-06-13');
  });

  test('inviting a friend needs an editor, and a subscription is shown on the person\'s plan', async () => {
    const stranger = await registerUser('Invitee');
    await call('POST', `/api/lists/${listId}/members`, { token: owner.token, body: { username: guest.username } }).catch(() => {});
    await call('POST', '/api/lists/join', { token: guest.token, body: { code: (await call('GET', `/api/lists/${listId}`, { token: owner.token })).data.inviteCode } });
    const denied = await call('POST', `/api/lists/${listId}/members`, { token: guest.token, body: { username: stranger.username } });
    assert.equal(denied.status, 402);
    const plan = await call('GET', '/api/me/plan', { token: owner.token });
    assert.equal(plan.data.subscribed, true);
  });
});

describe('demo travel data from Ollama', () => {
  let user;
  before(async () => { user = await registerUser('Demo'); });

  test('flights and hotels come from the model, sorted by price and sanitised', async () => {
    const { createApp: makeApp } = require('../server/app');
    const demoApp = makeApp({
      dbPath: ':memory:',
      ollama: fakeOllama,
      providers: [createDemoProvider({ ollama: fakeOllama })],
    });
    await new Promise((resolve) => demoApp.server.listen(0, '127.0.0.1', resolve));
    try {
      const b = `http://127.0.0.1:${demoApp.server.address().port}`;
      const reg = await (await fetch(`${b}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'demo_gen_user', password: 'correct horse' }),
      })).json();
      const r = await (await fetch(`${b}/api/research`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${reg.token}` },
        body: JSON.stringify({ origin: 'New York', destination: 'Lisbon', departDate: '2027-05-01', returnDate: '2027-05-05', guests: 2 }),
      })).json();
      assert.deepEqual(r.flights.map((f) => f.airline), ['Cheap Hop', 'Demo Air Test']);
      assert.equal(r.flights[0].mode, 'sample');
      assert.equal(r.hotels[0].name, 'Old Town Demo Inn');
      assert.equal(r.hotels[0].totalPrice, 95 * 4, 'total is nightly price times nights');
      const demoFlight = r.flights.find((f) => f.airline === 'Demo Air Test');
      assert.equal(demoFlight.flightNumber, 'DA123');
      assert.equal(demoFlight.from.name, 'Kennedy Demo Airport');
      assert.equal(demoFlight.to.address, 'Av. Demo 1, Lisbon');
      assert.equal(demoFlight.durationMinutes, 210);
      const demoHotel = r.hotels.find((h) => h.name === 'Harbour Demo Hotel');
      assert.equal(demoHotel.address, '5 Quay Road, Lisbon');
      assert.deepEqual(demoHotel.amenities, ['Free Wi-Fi', 'Breakfast']);
      assert.equal(demoHotel.pricePerNight, 150);
    } finally {
      await new Promise((resolve) => demoApp.server.close(resolve));
      demoApp.db.close();
    }
  });

  test('falls back to built-in demo data when Ollama is offline', async () => {
    aiMode = 'offline';
    const offline = createDemoProvider({
      ollama: { generateJson: async () => { throw new LlmUnavailable('offline'); } },
    });
    const flights = await offline.search('flights', {
      origin: 'Paris', destination: 'Rome', departDate: '2027-06-01', returnDate: null, guests: 1,
    });
    assert.ok(flights.length > 0);
    assert.equal(flights[0].route, 'Paris → Rome');
    aiMode = 'ok';
  });
});

describe('demo seed data', () => {
  test('adds friends and lists once, and running it again changes nothing', async () => {
    const { seedDemo, LISTS } = require('../scripts/seed-demo');
    const { openDb } = require('../server/db');
    const db = openDb(':memory:');
    const first = seedDemo(db);
    assert.equal(first.listsAdded, LISTS.length);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted'").get().n, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lists WHERE archived = 1').get().n, 2, 'two past lists');
    const demoId = db.prepare("SELECT id FROM users WHERE username = 'demo'").get().id;
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM list_members WHERE user_id = ?').get(demoId).n, LISTS.length);

    const second = seedDemo(db);
    assert.equal(second.listsAdded, 0);
    assert.equal(second.listsSkipped, LISTS.length);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lists').get().n, LISTS.length);
    db.close();
  });
});

describe('members with contributions', () => {
  test('each member shows what they have added on the list', async () => {
    const host = await registerUser('Host2');
    const guest = await registerUser('Guest2');
    await subscribe(host);
    await subscribe(guest);
    const created = await call('POST', '/api/lists', { token: host.token, body: { name: 'Contrib check' } });
    const listId = created.data.id;
    const code = (await call('GET', `/api/lists/${listId}`, { token: host.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: guest.token, body: { code } });

    const hostIdea = (await call('POST', `/api/lists/${listId}/items`, { token: host.token, body: { title: 'Host idea' } })).data;
    const guestIdea = (await call('POST', `/api/lists/${listId}/items`, { token: guest.token, body: { title: 'Guest idea' } })).data;
    await call('PATCH', `/api/items/${guestIdea.id}`, { token: guest.token, body: { done: true } });
    await call('POST', `/api/items/${hostIdea.id}/vote`, { token: guest.token });
    await call('POST', `/api/items/${hostIdea.id}/comments`, { token: guest.token, body: { body: 'Yes!' } });
    await call('POST', `/api/items/${guestIdea.id}/comments`, { token: guest.token, body: { body: 'Me too' } });

    const detail = await call('GET', `/api/lists/${listId}`, { token: guest.token });
    const byName = Object.fromEntries(detail.data.members.map((m) => [m.displayName, m]));
    assert.equal(byName.Host2.ideas, 1);
    assert.equal(byName.Host2.votes, 0);
    assert.equal(byName.Host2.comments, 0);
    assert.equal(byName.Guest2.ideas, 1);
    assert.equal(byName.Guest2.ideasDone, 1);
    assert.equal(byName.Guest2.votes, 1);
    assert.equal(byName.Guest2.comments, 2);
    assert.equal(byName.Guest2.isMe, true);
    assert.equal(byName.Host2.isOwner, true);
    assert.equal(byName.Host2.username, host.username);
  });
});

describe('pictures for ideas', () => {
  // Stand-in for Wikipedia. Counts calls so caching can be checked.
  let pictureCalls = 0;
  const picturesFetch = async (url) => {
    if (!url.includes('en.wikipedia.org')) return new Response('nope', { status: 500 });
    pictureCalls += 1;
    const title = url.includes('Lisbon') ? 'Lisbon' : null;
    const body = title
      ? { query: { pages: { 1: { title, fullurl: 'https://en.wikipedia.org/wiki/Lisbon', thumbnail: { source: 'https://upload.example/lisbon.jpg' } } } } }
      : { query: {} };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  let app;
  let base;
  let user;
  let listId;
  const auth = () => ({ Authorization: `Bearer ${user.token}` });

  before(async () => {
    const { createApp: makeApp } = require('../server/app');
    app = makeApp({ dbPath: ':memory:', ollama: fakeOllama, providers: [], picturesFetch, picturesGapMs: 0 });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${app.server.address().port}`;
    user = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'picture_fan', password: 'correct horse' }),
    })).json();
    listId = (await (await fetch(`${base}/api/lists`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() },
      body: JSON.stringify({ name: 'Picture test' }),
    })).json()).id;
    for (const body of [
      { title: 'Tram ride', location: 'Lisbon' },
      { title: 'Somewhere unknown', location: 'Nowhere at all' },
      { title: 'Just an idea' },
    ]) {
      await fetch(`${base}/api/lists/${listId}/items`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() }, body: JSON.stringify(body),
      });
    }
  });
  after(async () => {
    await new Promise((resolve) => app.server.close(resolve));
    app.db.close();
  });

  test('ideas whose place has a Wikipedia picture get it', async () => {
    const r = await (await fetch(`${base}/api/lists/${listId}/pictures`, { headers: auth() })).json();
    assert.deepEqual(r.pictures.map((p) => p.title), ['Tram ride']);
    assert.equal(r.pictures[0].url, 'https://upload.example/lisbon.jpg');
  });

  test('ideas without a picture are simply left out', async () => {
    const r = await (await fetch(`${base}/api/lists/${listId}/pictures`, { headers: auth() })).json();
    assert.equal(r.pictures.some((p) => p.title === 'Just an idea'), false);
    assert.equal(r.pictures.some((p) => p.title === 'Somewhere unknown'), false);
  });

  test('repeat lookups come from the cache, not Wikipedia', async () => {
    const before = pictureCalls;
    await fetch(`${base}/api/lists/${listId}/pictures`, { headers: auth() });
    assert.equal(pictureCalls, before);
  });

  test('pictures are private to members of the list', async () => {
    const stranger = await (await fetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nosy_pictures', password: 'correct horse' }),
    })).json();
    const r = await fetch(`${base}/api/lists/${listId}/pictures`, { headers: { Authorization: `Bearer ${stranger.token}` } });
    assert.equal(r.status, 404);
  });
});

describe('sign-in protection and clean-up', () => {
  test('repeated wrong passwords are blocked for a while, then a correct one is refused too', async () => {
    const { username: name } = await registerUser('Lockme');
    for (let i = 0; i < 8; i += 1) {
      const r = await call('POST', '/api/auth/login', { body: { username: name, password: 'wrong guess' } });
      assert.equal(r.status, 401);
    }
    const blocked = await call('POST', '/api/auth/login', { body: { username: name, password: 'correct horse' } });
    assert.equal(blocked.status, 429);
  });

  test('deleting a list removes its photo files from disk', async () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const owner = await registerUser('Cleaner');
    const created = await call('POST', '/api/lists', { token: owner.token, body: { name: 'Doomed' } });
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const up = await call('POST', `/api/lists/${created.data.id}/photos`, { token: owner.token, body: { dataUrl: PNG } });
    assert.equal(up.status, 201);
    const row = db.prepare('SELECT stored_name AS n FROM photos WHERE id = ?').get(up.data.id);
    const file = path.join(photosDir, row.n);
    assert.equal(fs.existsSync(file), true);
    await call('DELETE', `/api/lists/${created.data.id}`, { token: owner.token });
    assert.equal(fs.existsSync(file), false);
  });
});

describe('leaving, removing and deleting', () => {
  let owner, member, outsider, listId, commentId;
  before(async () => {
    owner = await registerUser('Ownerx');
    member = await registerUser('Memberx');
    outsider = await registerUser('Outsiderx');
    await subscribe(owner);
    await subscribe(member);
    listId = (await call('POST', '/api/lists', { token: owner.token, body: { name: 'Leave test' } })).data.id;
    const code = (await call('GET', `/api/lists/${listId}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: member.token, body: { code } });
    const item = (await call('POST', `/api/lists/${listId}/items`, { token: owner.token, body: { title: 'Talk' } })).data;
    commentId = (await call('POST', `/api/items/${item.id}/comments`, { token: member.token, body: { body: 'Hi' } })).data.comments[0].id;
  });

  test('a member can leave, but the owner cannot', async () => {
    assert.equal((await call('DELETE', `/api/lists/${listId}/members/me`, { token: owner.token })).status, 400);
    assert.equal((await call('DELETE', `/api/lists/${listId}/members/me`, { token: member.token })).status, 200);
    assert.equal((await call('GET', `/api/lists/${listId}`, { token: member.token })).status, 404);
  });

  test('only the owner can remove someone else', async () => {
    const code = (await call('GET', `/api/lists/${listId}`, { token: owner.token })).data.inviteCode;
    await call('POST', '/api/lists/join', { token: member.token, body: { code } });
    const memberId = (await call('GET', '/api/me', { token: member.token })).data.id;
    assert.equal((await call('DELETE', `/api/lists/${listId}/members/${memberId}`, { token: outsider.token })).status, 404);
    const ownerId = (await call('GET', '/api/me', { token: owner.token })).data.id;
    assert.equal((await call('DELETE', `/api/lists/${listId}/members/${ownerId}`, { token: member.token })).status, 403);
    assert.equal((await call('DELETE', `/api/lists/${listId}/members/${memberId}`, { token: owner.token })).status, 200);
  });

  test('comments can be deleted by their author or the owner, not by others', async () => {
    assert.equal((await call('DELETE', `/api/comments/${commentId}`, { token: outsider.token })).status, 404);
    const stranger = await registerUser('Passerby');
    assert.equal((await call('DELETE', `/api/comments/${commentId}`, { token: stranger.token })).status, 404);
    assert.equal((await call('DELETE', `/api/comments/${commentId}`, { token: owner.token })).status, 200);
  });
});

describe('levels and monthly streaks', () => {
  const util = require('../server/util');

  test('a streak counts consecutive months, and a quiet current month does not break it', () => {
    const may = new Date(Date.UTC(2027, 4, 15));
    assert.equal(util.monthStreak(['2027-03', '2027-04', '2027-05'], may).streak, 3);
    assert.equal(util.monthStreak(['2027-03', '2027-04'], may).streak, 2);
    assert.equal(util.monthStreak(['2027-02'], may).streak, 0);
    assert.equal(util.monthStreak(['2027-05'], may).currentActive, true);
  });

  test('the last six months are returned for the dots', () => {
    const r = util.monthStreak(['2027-05'], new Date(Date.UTC(2027, 4, 15)));
    assert.equal(r.recent.length, 6);
    assert.equal(r.recent.at(-1).key, '2027-05');
    assert.equal(r.recent.at(-1).active, true);
  });

  test('every 50 XP is a new level, with 10 XP per idea done and 2 per idea added', () => {
    assert.deepEqual(util.listProgress(0, 0), { xp: 0, level: 1, xpIntoLevel: 0, xpPerLevel: 50 });
    const p = util.listProgress(3, 5);
    assert.equal(p.xp, 40);
    assert.equal(p.level, 1);
    assert.equal(util.listProgress(4, 5).level, 2);
  });

  test('the streak counts ideas you completed, and lists report their level', async () => {
    const u = await registerUser('Streaky');
    const created = await call('POST', '/api/lists', { token: u.token, body: { name: 'Streak list' } });
    const item = (await call('POST', `/api/lists/${created.data.id}/items`, { token: u.token, body: { title: 'Finish me' } })).data;
    await call('PATCH', `/api/items/${item.id}`, { token: u.token, body: { done: true } });
    const streak = await call('GET', '/api/me/streak', { token: u.token });
    assert.equal(streak.data.streak, 1);
    assert.equal(streak.data.currentActive, true);
    const list = (await call('GET', '/api/lists', { token: u.token })).data.find((l) => l.name === 'Streak list');
    assert.equal(list.xp, 12);
    assert.equal(list.level, 1);
    const other = await registerUser('Idle');
    assert.equal((await call('GET', '/api/me/streak', { token: other.token })).data.streak, 0);
  });
});

describe("friends can see each other's streak", () => {
  test('a friend sees the streak, a stranger does not', async () => {
    const ana = await registerUser('StreakAna');
    const ben = await registerUser('StreakBen');
    const eve = await registerUser('StreakEve');
    const anaId = (await call('GET', '/api/me', { token: ana.token })).data.id;
    await call('POST', '/api/friends', { token: ana.token, body: { username: ben.username } });
    await call('POST', `/api/friends/${anaId}/accept`, { token: ben.token });

    const created = await call('POST', '/api/lists', { token: ana.token, body: { name: 'Ana list' } });
    const item = (await call('POST', `/api/lists/${created.data.id}/items`, { token: ana.token, body: { title: 'Done one' } })).data;
    await call('PATCH', `/api/items/${item.id}`, { token: ana.token, body: { done: true } });

    const seen = await call('GET', `/api/users/${anaId}`, { token: ben.token });
    assert.equal(seen.data.isFriend, true);
    assert.equal(seen.data.streak.streak, 1);
    const hidden = await call('GET', `/api/users/${anaId}`, { token: eve.token });
    assert.equal(hidden.data.streak, null);

    const friends = await call('GET', '/api/friends', { token: ben.token });
    assert.equal(friends.data.friends.find((f) => f.id === anaId).streak, 1);
  });
});

describe('yearly goal', () => {
  test('set a goal, see this year\'s finished ideas, and ignore last year\'s', async () => {
    const u = await registerUser('Goalie');
    const created = await call('POST', '/api/lists', { token: u.token, body: { name: 'Goal list' } });
    const a = (await call('POST', `/api/lists/${created.data.id}/items`, { token: u.token, body: { title: 'This year' } })).data;
    const b = (await call('POST', `/api/lists/${created.data.id}/items`, { token: u.token, body: { title: 'Last year' } })).data;
    await call('PATCH', `/api/items/${a.id}`, { token: u.token, body: { done: true } });
    await call('PATCH', `/api/items/${b.id}`, { token: u.token, body: { done: true } });
    db.prepare("UPDATE items SET completed_at = '2001-06-01T10:00:00.000Z' WHERE id = ?").run(b.id);

    let r = await call('PUT', '/api/me/goal', { token: u.token, body: { target: 12 } });
    assert.equal(r.status, 200);
    assert.equal(r.data.target, 12);
    assert.equal(r.data.done, 1, 'only this year counts');
    assert.equal(r.data.year, new Date().getUTCFullYear());
    assert.equal((await call('GET', '/api/me/goal', { token: u.token })).data.target, 12);
  });

  test('goals must be a whole number between 1 and 500, or cleared', async () => {
    const u = await registerUser('Picky');
    assert.equal((await call('PUT', '/api/me/goal', { token: u.token, body: { target: 0 } })).status, 400);
    assert.equal((await call('PUT', '/api/me/goal', { token: u.token, body: { target: 2.5 } })).status, 400);
    assert.equal((await call('PUT', '/api/me/goal', { token: u.token, body: { target: 501 } })).status, 400);
    const cleared = await call('PUT', '/api/me/goal', { token: u.token, body: { target: null } });
    assert.equal(cleared.data.target, null);
  });
});

describe('demo reset', () => {
  test('clears the demo account\'s progress and keeps the lists, friends and other people\'s activity', () => {
    const { seedDemo, LISTS } = require('../scripts/seed-demo');
    const { resetDemo } = require('../scripts/reset-demo');
    const { openDb } = require('../server/db');
    const db = openDb(':memory:');
    seedDemo(db);
    const demoId = db.prepare("SELECT id FROM users WHERE username = 'demo'").get().id;
    db.prepare('UPDATE users SET yearly_goal = 20 WHERE id = ?').run(demoId);
    assert.ok(db.prepare('SELECT COUNT(*) AS n FROM items WHERE completed_by = ? AND done = 1').get(demoId).n > 0);

    const result = resetDemo(db);
    assert.equal(result.found, true);
    assert.equal(result.goalCleared, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM items WHERE completed_by = ? AND done = 1').get(demoId).n, 0);
    assert.equal(db.prepare('SELECT yearly_goal AS g FROM users WHERE id = ?').get(demoId).g, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM lists').get().n, LISTS.length, 'lists kept');
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM friendships WHERE status = 'accepted'").get().n, 3, 'friends kept');
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM items WHERE completed_by IS NOT NULL AND completed_by != ?").get(demoId).n > 0, 'others kept');
    assert.equal(resetDemo(db).ideasReset, 0, 'running it again is harmless');
    db.close();
  });
});

describe('static files', () => {
  test('serves the single-page app at /', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /<main id="app"/);
  });

  test('does not serve files outside the public folder', async () => {
    const res = await fetch(`${base}/..%2Fserver%2Fapp.js`);
    assert.equal(res.status, 404);
  });

  test('unknown API routes return JSON 404', async () => {
    const r = await call('GET', '/api/nope');
    assert.equal(r.status, 404);
  });
});
