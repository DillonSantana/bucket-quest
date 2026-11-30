'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { openDb } = require('./db');
const { createOllamaClient, LlmUnavailable } = require('./ollama');
const ai = require('./ai');
const { createTravelService, providersFromEnv } = require('./travel');
const { createPictureService } = require('./pictures');
const { createPlans } = require('./plans');
const {
  THEMES, HttpError, clean, requireText, parseTargetDate, categoryOf, parseTripQuery,
  listProgress, monthStreak,
} = require('./util');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BODY_BYTES = 100 * 1024;
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;
const PHOTO_BODY_BYTES = 9 * 1024 * 1024; // base64 adds about a third
const PHOTO_TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
};
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

// ---------- password + token helpers ----------

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const newInviteCode = () => crypto.randomBytes(4).toString('hex').toUpperCase();

// ---------- HTTP helpers ----------

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

async function readBody(req, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new HttpError(413, 'Request body is too large');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
  return parsed;
}

function serveStatic(pathname, res) {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.normalize(path.join(PUBLIC_DIR, relative));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, { error: 'Not found' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  });
}

// ---------- application ----------

const ITEM_SELECT = `
  SELECT i.id, i.list_id AS listId, i.title, i.location, i.category,
         i.target_date AS targetDate, i.notes, i.done,
         i.completed_at AS completedAt, i.created_by AS createdBy,
         u.display_name AS createdByName,
         (SELECT COUNT(*) FROM votes v WHERE v.item_id = i.id) AS votes,
         EXISTS (SELECT 1 FROM votes v WHERE v.item_id = i.id AND v.user_id = ?) AS votedByMe
  FROM items i
  JOIN users u ON u.id = i.created_by`;

/**
 * Builds the application. Pass dbPath ':memory:' and a fake ollama client in tests.
 * Returns { server, db } where server is a plain node:http server.
 */
function createApp({
  dbPath = ':memory:', ollama = createOllamaClient(), providers, uploadsDir,
  // Demo checkout marks purchases as paid without charging anyone. Off in production.
  demoCheckout = process.env.NODE_ENV !== 'production',
  picturesFetch, picturesGapMs,
  // Demo only: signs in a shared local account with no password. Off in production.
  autoSignIn = process.env.AUTO_SIGN_IN !== '0' && process.env.NODE_ENV !== 'production',
} = {}) {
  const db = openDb(dbPath);
  const photosDir = uploadsDir || (dbPath === ':memory:'
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'bucketquest-photos-'))
    : path.join(path.dirname(dbPath), 'uploads'));
  fs.mkdirSync(photosDir, { recursive: true });
  // Clear out expired sessions and cached lookups so the database does not grow without limit.
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('DELETE FROM search_cache WHERE expires_at < ?').run(Date.now());
  const travel = createTravelService({ db, providers: providers || providersFromEnv(undefined, { ollama }) });
  const pictures = createPictureService({ db, fetchImpl: picturesFetch, minGapMs: picturesGapMs });
  const plans = createPlans({ db });
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };
  const reply = (status, body) => ({ __reply: true, status, body });

  // Months in a row with an idea finished by this person (see monthStreak in util.js).
  const userStreak = (userId) => monthStreak(
    all(
      `SELECT DISTINCT strftime('%Y-%m', completed_at) AS month FROM items
       WHERE completed_by = ? AND done = 1 AND completed_at IS NOT NULL`,
      userId,
    ).map((r) => r.month).filter(Boolean),
    new Date(),
  );

  // ----- access helpers -----

  function userFromRequest(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return null;
    const row = get(
      `SELECT u.id, u.username, u.display_name AS displayName, s.expires_at AS expiresAt
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      token,
    );
    if (!row) return null;
    if (row.expiresAt < Date.now()) {
      run('DELETE FROM sessions WHERE token = ?', token);
      return null;
    }
    return { id: row.id, username: row.username, displayName: row.displayName, token };
  }

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)',
      token, userId, Date.now() + SESSION_TTL_MS);
    return token;
  }

  // Non-members get 404 (not 403) so list ids cannot be probed.
  function requireMember(userId, listId) {
    const list = get(
      `SELECT l.id, l.name, l.description, l.theme, l.area, l.invite_code AS inviteCode,
              l.owner_id AS ownerId
       FROM lists l JOIN list_members m ON m.list_id = l.id
       WHERE l.id = ? AND m.user_id = ?`,
      listId, userId,
    );
    if (!list) throw new HttpError(404, 'List not found');
    return list;
  }

  function requireItem(userId, itemId) {
    const item = get(
      `SELECT id, list_id AS listId, title, location, category, target_date AS targetDate,
              notes, done, completed_at AS completedAt, created_by AS createdBy,
              completed_by AS completedBy
       FROM items WHERE id = ?`,
      itemId,
    );
    if (!item) throw new HttpError(404, 'Item not found');
    requireMember(userId, item.listId);
    return item;
  }

  // ----- shaping -----

  function shapeItem(row, comments = []) {
    return {
      id: row.id,
      listId: row.listId,
      title: row.title,
      location: row.location,
      category: row.category,
      targetDate: row.targetDate,
      notes: row.notes,
      done: Boolean(row.done),
      completedAt: row.completedAt,
      createdBy: row.createdBy,
      createdByName: row.createdByName,
      votes: Number(row.votes),
      votedByMe: Boolean(row.votedByMe),
      comments,
    };
  }

  function loadItem(itemId, userId) {
    const row = get(`${ITEM_SELECT} WHERE i.id = ?`, userId, itemId);
    if (!row) throw new HttpError(404, 'Item not found');
    const comments = all(
      `SELECT c.id, c.body, c.created_at AS createdAt, c.user_id AS userId, u.display_name AS author
       FROM comments c JOIN users u ON u.id = c.user_id WHERE c.item_id = ? ORDER BY c.id`,
      itemId,
    );
    return shapeItem(row, comments);
  }

  function loadItems(listId, userId) {
    const rows = all(
      `${ITEM_SELECT} WHERE i.list_id = ? ORDER BY i.done ASC, votes DESC, i.id ASC`,
      userId, listId,
    );
    const comments = all(
      `SELECT c.id, c.item_id AS itemId, c.body, c.created_at AS createdAt, c.user_id AS userId, u.display_name AS author
       FROM comments c
       JOIN users u ON u.id = c.user_id
       JOIN items i ON i.id = c.item_id
       WHERE i.list_id = ? ORDER BY c.id`,
      listId,
    );
    const byItem = new Map();
    for (const c of comments) {
      if (!byItem.has(c.itemId)) byItem.set(c.itemId, []);
      byItem.get(c.itemId).push({ id: c.id, body: c.body, createdAt: c.createdAt, author: c.author, userId: c.userId });
    }
    return rows.map((r) => shapeItem(r, byItem.get(r.id) || []));
  }

  // ----- routing -----

  const routes = [];
  function add(method, pattern, handler, { auth = true, maxBody = MAX_BODY_BYTES } = {}) {
    const names = [];
    const source = pattern.replace(/:([a-zA-Z]+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    });
    routes.push({ method, re: new RegExp(`^${source}$`), names, handler, auth, maxBody });
  }

  // ----- auth -----

  add('POST', '/api/auth/register', async ({ body }) => {
    const username = requireText(body.username, 'Username', 30).toLowerCase();
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      throw new HttpError(400, 'Username must be 3 to 30 letters, numbers or underscores');
    }
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    const displayName = clean(body.displayName, 40) || username;
    if (get('SELECT id FROM users WHERE username = ?', username)) {
      throw new HttpError(409, 'That username is taken');
    }
    const { lastInsertRowid } = run(
      'INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
      username, displayName, hashPassword(password),
    );
    const id = Number(lastInsertRowid);
    return reply(201, {
      token: createSession(id),
      user: { id, username, displayName },
    });
  }, { auth: false });

  const LOGIN_WINDOW_MS = 15 * 60 * 1000;
  const LOGIN_MAX_FAILURES = 8;
  const loginFailures = new Map(); // username -> { count, since }

  add('POST', '/api/auth/login', async ({ body }) => {
    const username = clean(body.username, 30).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const recent = loginFailures.get(username);
    if (recent && Date.now() - recent.since < LOGIN_WINDOW_MS && recent.count >= LOGIN_MAX_FAILURES) {
      throw new HttpError(429, 'Too many failed sign-in attempts. Wait 15 minutes and try again.');
    }
    const user = get(
      'SELECT id, username, display_name AS displayName, password_hash AS passwordHash FROM users WHERE username = ?',
      username,
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      const entry = loginFailures.get(username);
      if (!entry || Date.now() - entry.since >= LOGIN_WINDOW_MS) {
        loginFailures.set(username, { count: 1, since: Date.now() });
      } else {
        entry.count += 1;
      }
      throw new HttpError(401, 'Invalid username or password');
    }
    loginFailures.delete(username);
    return {
      token: createSession(user.id),
      user: { id: user.id, username: user.username, displayName: user.displayName },
    };
  }, { auth: false });

  add('POST', '/api/auth/auto', async () => {
    if (!autoSignIn) throw new HttpError(404, 'Not found');
    const demo = { username: 'demo', displayName: 'Demo Traveler' };
    let row = get('SELECT id FROM users WHERE username = ?', demo.username);
    if (!row) {
      const { lastInsertRowid } = run(
        'INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
        demo.username, demo.displayName, hashPassword(crypto.randomBytes(24).toString('hex')),
      );
      row = { id: Number(lastInsertRowid) };
    }
    return {
      token: createSession(row.id),
      user: { id: row.id, username: demo.username, displayName: demo.displayName },
    };
  }, { auth: false });

  add('POST', '/api/auth/logout', async ({ user }) => {
    run('DELETE FROM sessions WHERE token = ?', user.token);
    return { ok: true };
  });

  add('GET', '/api/me', async ({ user }) => ({
    id: user.id, username: user.username, displayName: user.displayName,
  }));

  // ----- lists -----

  add('GET', '/api/lists', async ({ user }) => all(
    `SELECT l.id, l.name, l.description, l.theme, l.archived, l.area,
            l.owner_id = ? AS isOwner,
            (SELECT COUNT(*) FROM list_members m WHERE m.list_id = l.id) AS memberCount,
            (SELECT COUNT(*) FROM items i WHERE i.list_id = l.id) AS itemCount,
            (SELECT COUNT(*) FROM items i WHERE i.list_id = l.id AND i.done = 1) AS doneCount
     FROM lists l
     JOIN list_members me ON me.list_id = l.id AND me.user_id = ?
     ORDER BY l.id DESC`,
    user.id, user.id,
  ).map((r) => ({
    ...r,
    isOwner: Boolean(r.isOwner),
    archived: Boolean(r.archived),
    ...listProgress(r.doneCount, r.itemCount),
  })));

  // Yearly goal: how many ideas you want to finish in a calendar year.
  const goalFor = (user) => {
    const year = String(new Date().getUTCFullYear());
    const row = get(
      `SELECT COUNT(*) AS n FROM items
       WHERE completed_by = ? AND done = 1 AND strftime('%Y', completed_at) = ?`,
      user.id, year,
    );
    const stored = get('SELECT yearly_goal AS target FROM users WHERE id = ?', user.id);
    return { year: Number(year), target: stored?.target ?? null, done: Number(row.n) };
  };

  add('GET', '/api/me/goal', async ({ user }) => goalFor(user));

  add('PUT', '/api/me/goal', async ({ body, user }) => {
    const raw = body.target;
    let target = null;
    if (raw !== null && raw !== '' && raw !== undefined) {
      target = Number(raw);
      if (!Number.isInteger(target) || target < 1 || target > 500) {
        throw new HttpError(400, 'Choose a goal between 1 and 500 ideas');
      }
    }
    run('UPDATE users SET yearly_goal = ? WHERE id = ?', target, user.id);
    return goalFor(user);
  });

  add('GET', '/api/me/streak', async ({ user }) => {
    const months = all(
      `SELECT DISTINCT strftime('%Y-%m', completed_at) AS month FROM items
       WHERE completed_by = ? AND done = 1 AND completed_at IS NOT NULL`,
      user.id,
    ).map((r) => r.month).filter(Boolean);
    return monthStreak(months, new Date());
  });

  add('POST', '/api/lists', async ({ body, user }) => {
    const name = requireText(body.name, 'List name', 80);
    const description = clean(body.description, 500);
    const theme = THEMES.includes(body.theme) ? body.theme : 'mixed';
    const area = clean(body.area, 80) || null;
    const id = tx(() => {
      const { lastInsertRowid } = run(
        'INSERT INTO lists (name, description, theme, invite_code, owner_id, area) VALUES (?, ?, ?, ?, ?, ?)',
        name, description, theme, newInviteCode(), user.id, area,
      );
      run('INSERT INTO list_members (list_id, user_id) VALUES (?, ?)', lastInsertRowid, user.id);
      return Number(lastInsertRowid);
    });
    return reply(201, { id });
  });

  add('POST', '/api/lists/join', async ({ body, user }) => {
    const code = clean(body.code, 12).toUpperCase();
    const list = code ? get('SELECT id FROM lists WHERE invite_code = ?', code) : undefined;
    if (!list) throw new HttpError(404, 'No list matches that invite code');
    const already = get('SELECT 1 AS found FROM list_members WHERE list_id = ? AND user_id = ?', list.id, user.id);
    run('INSERT OR IGNORE INTO list_members (list_id, user_id) VALUES (?, ?)', list.id, user.id);
    return { id: list.id };
  });

  add('GET', '/api/lists/:id', async ({ params, user }) => {
    const list = requireMember(user.id, params.id);
    // Each member with what they have contributed to this list.
    const members = all(
      `SELECT u.id, u.username, u.display_name AS displayName,
              (SELECT COUNT(*) FROM items i WHERE i.list_id = m.list_id AND i.created_by = u.id) AS ideas,
              (SELECT COUNT(*) FROM items i WHERE i.list_id = m.list_id AND i.created_by = u.id AND i.done = 1) AS ideasDone,
              (SELECT COUNT(*) FROM votes v JOIN items i ON i.id = v.item_id WHERE i.list_id = m.list_id AND v.user_id = u.id) AS votes,
              (SELECT COUNT(*) FROM comments c JOIN items i ON i.id = c.item_id WHERE i.list_id = m.list_id AND c.user_id = u.id) AS comments
       FROM list_members m JOIN users u ON u.id = m.user_id
       WHERE m.list_id = ? ORDER BY m.joined_at, u.id`,
      list.id,
    ).map((m) => ({
      ...m,
      isOwner: m.id === list.ownerId,
      isMe: m.id === user.id,
      ideas: Number(m.ideas), ideasDone: Number(m.ideasDone),
      votes: Number(m.votes), comments: Number(m.comments),
    }));
    const items = loadItems(list.id, user.id);
    return {
      id: list.id,
      name: list.name,
      description: list.description,
      theme: list.theme,
      area: list.area || null,
      archived: Boolean(list.archived),
      inviteCode: list.inviteCode,
      isOwner: list.ownerId === user.id,
      access: plans.access(user.id, list.id),
      activePassEnds: plans.activePass(list.id)?.expiresAt || null,
      members,
      items,
      ...listProgress(items.filter((i) => i.done).length, items.length),
    };
  });

  add('DELETE', '/api/lists/:id', async ({ params, user }) => {
    const list = requireMember(user.id, params.id);
    if (list.ownerId !== user.id) throw new HttpError(403, 'Only the list owner can delete it');
    for (const { storedName } of all('SELECT stored_name AS storedName FROM photos WHERE list_id = ?', list.id)) {
      fs.rmSync(path.join(photosDir, storedName), { force: true });
    }
    run('DELETE FROM lists WHERE id = ?', list.id);
    return { ok: true };
  });

  // ----- items -----

  add('POST', '/api/lists/:id/items', async ({ params, body, user }) => {
    const list = requireMember(user.id, params.id);
    plans.requireEditor(user.id, list.id, 'add ideas');
    const title = requireText(body.title, 'Title', 120);
    const { lastInsertRowid } = run(
      `INSERT INTO items (list_id, title, location, category, target_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      list.id, title, clean(body.location, 120), categoryOf(body.category),
      parseTargetDate(body.targetDate), clean(body.notes, 1000), user.id,
    );
    return reply(201, loadItem(Number(lastInsertRowid), user.id));
  });

  add('PATCH', '/api/items/:id', async ({ params, body, user }) => {
    const item = requireItem(user.id, params.id);
    plans.requireEditor(user.id, item.listId, 'change ideas');
    const next = {
      title: 'title' in body ? requireText(body.title, 'Title', 120) : item.title,
      location: 'location' in body ? clean(body.location, 120) : item.location,
      category: 'category' in body ? categoryOf(body.category) : item.category,
      targetDate: 'targetDate' in body ? parseTargetDate(body.targetDate) : item.targetDate,
      notes: 'notes' in body ? clean(body.notes, 1000) : item.notes,
      done: 'done' in body ? Boolean(body.done) : Boolean(item.done),
    };
    let completedAt = null;
    let completedBy = null;
    if (next.done) {
      completedAt = item.done ? item.completedAt : new Date().toISOString();
      completedBy = item.done ? item.completedBy : user.id;
    }
    run(
      `UPDATE items SET title = ?, location = ?, category = ?, target_date = ?,
                        notes = ?, done = ?, completed_at = ?, completed_by = ? WHERE id = ?`,
      next.title, next.location, next.category, next.targetDate,
      next.notes, next.done ? 1 : 0, completedAt, completedBy, item.id,
    );
    return loadItem(item.id, user.id);
  });

  add('DELETE', '/api/items/:id', async ({ params, user }) => {
    const item = requireItem(user.id, params.id);
    plans.requireEditor(user.id, item.listId, 'delete ideas');
    const list = get('SELECT owner_id AS ownerId FROM lists WHERE id = ?', item.listId);
    if (item.createdBy !== user.id && list.ownerId !== user.id) {
      throw new HttpError(403, 'Only the creator or the list owner can delete this item');
    }
    run('DELETE FROM items WHERE id = ?', item.id);
    return { ok: true };
  });

  add('POST', '/api/items/:id/vote', async ({ params, user }) => {
    const item = requireItem(user.id, params.id);
    plans.requireEditor(user.id, item.listId, 'vote');
    const existing = get('SELECT 1 AS found FROM votes WHERE item_id = ? AND user_id = ?', item.id, user.id);
    if (existing) run('DELETE FROM votes WHERE item_id = ? AND user_id = ?', item.id, user.id);
    else run('INSERT INTO votes (item_id, user_id) VALUES (?, ?)', item.id, user.id);
    return loadItem(item.id, user.id);
  });

  add('POST', '/api/items/:id/comments', async ({ params, body, user }) => {
    const item = requireItem(user.id, params.id);
    plans.requireEditor(user.id, item.listId, 'comment');
    const text = requireText(body.body, 'Comment', 500);
    run('INSERT INTO comments (item_id, user_id, body) VALUES (?, ?, ?)', item.id, user.id, text);
    return reply(201, loadItem(item.id, user.id));
  });

  // ----- AI assistant (Ollama) -----

  add('GET', '/api/ai/status', async () => ollama.status());

  add('POST', '/api/lists/:id/ai/suggestions', async ({ params, body, user }) => {
    const list = requireMember(user.id, params.id);
    if (!list.area) {
      throw new HttpError(400, 'Set an area for this list first, like "Lisbon" or "Scottish Highlands", so the ideas stay close together.');
    }
    const items = all('SELECT title FROM items WHERE list_id = ?', list.id);
    const raw = await ollama.generateJson(ai.suggestionPrompt({
      list, items, request: clean(body.request, 300),
    }));
    return { suggestions: ai.parseSuggestions(raw) };
  });

  add('POST', '/api/items/:id/ai/tips', async ({ params, user }) => {
    const item = requireItem(user.id, params.id);
    const raw = await ollama.generateJson(ai.tipsPrompt(loadItem(item.id, user.id)));
    return ai.parseTips(raw);
  });

  // ----- pictures for a list's ideas -----

  add('GET', '/api/lists/:id/pictures', async ({ params, user }) => {
    requireMember(user.id, params.id);
    const items = all('SELECT id, title, location FROM items WHERE list_id = ? ORDER BY id', params.id);
    return pictures.forItems(items);
  });

  // ----- travel research (sample or live providers, summarised by Ollama) -----

  add('GET', '/api/travel/providers', async () => travel.providerStatus());

  add('POST', '/api/research', async ({ body }) => {
    const query = parseTripQuery(body);
    const data = await travel.research(query);
    let analysis = { summary: '', highlights: [] };
    let aiError = null;
    try {
      const raw = await ollama.generateJson(ai.researchPrompt({
        query, flights: data.flights, hotels: data.hotels,
      }));
      analysis = ai.parseResearch(raw);
    } catch (err) {
      if (!(err instanceof LlmUnavailable)) throw err;
      aiError = err.message;
    }
    return { query, sources: data.sources, flights: data.flights, hotels: data.hotels, analysis, aiError };
  });

  // ----- friends -----

  const pair = (x, y) => (x < y ? [x, y] : [y, x]);
  const friendshipRow = (a, b) => {
    const [x, y] = pair(a, b);
    return get('SELECT status, requested_by AS requestedBy FROM friendships WHERE a = ? AND b = ?', x, y);
  };
  const areFriends = (a, b) => friendshipRow(a, b)?.status === 'accepted';

  add('GET', '/api/friends', async ({ user }) => {
    const rows = all(
      `SELECT f.status, f.requested_by AS requestedBy, u.id, u.username, u.display_name AS displayName
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.a = ? THEN f.b ELSE f.a END
       WHERE f.a = ? OR f.b = ?
       ORDER BY u.display_name`,
      user.id, user.id, user.id,
    );
    const person = ({ id, username, displayName }) => ({ id, username, displayName });
    return {
      friends: rows.filter((r) => r.status === 'accepted')
        .map((r) => ({ ...person(r), streak: userStreak(r.id).streak })),
      incoming: rows.filter((r) => r.status === 'pending' && r.requestedBy !== user.id).map(person),
      outgoing: rows.filter((r) => r.status === 'pending' && r.requestedBy === user.id).map(person),
    };
  });

  add('POST', '/api/friends', async ({ body, user }) => {
    const username = clean(body.username, 30).toLowerCase();
    const other = username ? get('SELECT id FROM users WHERE username = ?', username) : undefined;
    if (!other) throw new HttpError(404, 'No user with that username');
    if (other.id === user.id) throw new HttpError(400, 'You cannot add yourself');
    const existing = friendshipRow(user.id, other.id);
    if (existing?.status === 'accepted') return { status: 'accepted' };
    if (existing) {
      if (existing.requestedBy === user.id) return { status: 'pending' };
      // They already asked you: asking back counts as accepting.
      const [x, y] = pair(user.id, other.id);
      run("UPDATE friendships SET status = 'accepted' WHERE a = ? AND b = ?", x, y);
      return { status: 'accepted' };
    }
    const [x, y] = pair(user.id, other.id);
    run("INSERT INTO friendships (a, b, status, requested_by) VALUES (?, ?, 'pending', ?)", x, y, user.id);
    return reply(201, { status: 'pending' });
  });

  add('POST', '/api/friends/:id/accept', async ({ params, user }) => {
    const row = friendshipRow(user.id, params.id);
    if (!row || row.status !== 'pending' || row.requestedBy === user.id) {
      throw new HttpError(404, 'No incoming friend request from that user');
    }
    const [x, y] = pair(user.id, params.id);
    run("UPDATE friendships SET status = 'accepted' WHERE a = ? AND b = ?", x, y);
    return { status: 'accepted' };
  });

  add('DELETE', '/api/friends/:id', async ({ params, user }) => {
    const [x, y] = pair(user.id, params.id);
    run('DELETE FROM friendships WHERE a = ? AND b = ?', x, y);
    return { ok: true };
  });

  // Public basics for anyone signed in; lists are shared only with friends and only where both are members.
  add('GET', '/api/users/:id', async ({ params, user }) => {
    const person = get('SELECT id, username, display_name AS displayName FROM users WHERE id = ?', params.id);
    if (!person) throw new HttpError(404, 'User not found');
    const friend = person.id === user.id || areFriends(user.id, person.id);
    const profile = { id: person.id, username: person.username, displayName: person.displayName, isMe: person.id === user.id, isFriend: friend };
    if (!friend) return { ...profile, current: [], past: [], streak: null };
    const lists = all(
      `SELECT l.id, l.name, l.theme, l.archived
       FROM lists l
       JOIN list_members a ON a.list_id = l.id AND a.user_id = ?
       JOIN list_members b ON b.list_id = l.id AND b.user_id = ?
       ORDER BY l.id DESC`,
      person.id, user.id,
    ).map((l) => ({ id: l.id, name: l.name, theme: l.theme, archived: Boolean(l.archived) }));
    return {
      ...profile,
      current: lists.filter((l) => !l.archived),
      past: lists.filter((l) => l.archived),
      streak: userStreak(person.id),
    };
  });

  // ----- collaboration on a list -----

  add('PATCH', '/api/lists/:id', async ({ params, body, user }) => {
    const list = requireMember(user.id, params.id);
    if (typeof body.archived === 'boolean') {
      run('UPDATE lists SET archived = ? WHERE id = ?', body.archived ? 1 : 0, list.id);
    }
    if (typeof body.area === 'string') {
      run('UPDATE lists SET area = ? WHERE id = ?', clean(body.area, 80) || null, list.id);
    }
    return { ok: true, archived: Boolean(body.archived) };
  });

  add('POST', '/api/lists/:id/members', async ({ params, body, user }) => {
    const list = requireMember(user.id, params.id);
    plans.requireEditor(user.id, list.id, 'invite friends');
    const username = clean(body.username, 30).toLowerCase();
    const invitee = username ? get('SELECT id FROM users WHERE username = ?', username) : undefined;
    if (!invitee) throw new HttpError(404, 'No user with that username');
    if (!areFriends(user.id, invitee.id)) {
      throw new HttpError(403, 'You can only add people who are your friends');
    }
    const already = get('SELECT 1 AS found FROM list_members WHERE list_id = ? AND user_id = ?', list.id, invitee.id);
    run('INSERT OR IGNORE INTO list_members (list_id, user_id) VALUES (?, ?)', list.id, invitee.id);
    return { ok: true };
  });

  // ----- photo albums -----

  add('GET', '/api/lists/:id/photos', async ({ params, user }) => {
    requireMember(user.id, params.id);
    return all(
      `SELECT p.id, p.caption, p.mime, p.bytes, p.created_at AS createdAt,
              p.uploaded_by AS uploadedBy, u.display_name AS uploadedByName
       FROM photos p JOIN users u ON u.id = p.uploaded_by
       WHERE p.list_id = ? ORDER BY p.id DESC`,
      params.id,
    ).map((p) => ({ ...p, url: `/api/photos/${p.id}/file` }));
  });

  // Leave a list (use "me") or, as the owner, remove someone from it. The owner cannot leave.
  add('DELETE', '/api/lists/:id/members/:userId', async ({ params, user }) => {
    const list = requireMember(user.id, params.id);
    const target = params.userId === 'me' ? user.id : Number(params.userId);
    if (!Number.isInteger(target)) throw new HttpError(400, 'Choose a member to remove');
    if (target !== user.id && list.ownerId !== user.id) {
      throw new HttpError(403, 'Only the list owner can remove other people');
    }
    if (target === list.ownerId) throw new HttpError(400, 'The owner cannot leave. Delete the list instead.');
    run('DELETE FROM list_members WHERE list_id = ? AND user_id = ?', list.id, target);
    return { ok: true };
  });

  // Delete a comment: its author, or the list owner, can remove it.
  add('DELETE', '/api/comments/:id', async ({ params, user }) => {
    const comment = get(
      `SELECT c.id, c.user_id AS userId, i.list_id AS listId FROM comments c JOIN items i ON i.id = c.item_id WHERE c.id = ?`,
      params.id,
    );
    if (!comment) throw new HttpError(404, 'Comment not found');
    const list = requireMember(user.id, comment.listId);
    if (comment.userId !== user.id && list.ownerId !== user.id) {
      throw new HttpError(403, 'Only the author or the list owner can delete this comment');
    }
    run('DELETE FROM comments WHERE id = ?', comment.id);
    return { ok: true };
  });

  add('POST', '/api/lists/:id/photos', async ({ params, body, user }) => {
    const list = requireMember(user.id, params.id);
    plans.requireEditor(user.id, list.id, 'add photos');
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(body.dataUrl || '');
    if (!match) throw new HttpError(400, 'Send a JPEG, PNG or WebP image');
    const mime = match[1];
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'Photos must be 6 MB or smaller');
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
    const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isWebp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    const signatureOk = (mime === 'image/jpeg' && isJpeg) || (mime === 'image/png' && isPng) || (mime === 'image/webp' && isWebp);
    if (!signatureOk) throw new HttpError(400, 'The file is not a valid image of that type');

    const storedName = `${crypto.randomUUID()}.${PHOTO_TYPES[mime]}`;
    fs.writeFileSync(path.join(photosDir, storedName), bytes);
    const { lastInsertRowid } = run(
      'INSERT INTO photos (list_id, uploaded_by, stored_name, mime, bytes, caption) VALUES (?, ?, ?, ?, ?, ?)',
      list.id, user.id, storedName, mime, bytes.length, clean(body.caption, 200),
    );
    return reply(201, { id: Number(lastInsertRowid), url: `/api/photos/${Number(lastInsertRowid)}/file` });
  }, { maxBody: PHOTO_BODY_BYTES });

  add('GET', '/api/photos/:id/file', async ({ params, user }) => {
    const photo = get('SELECT list_id AS listId, stored_name AS storedName, mime FROM photos WHERE id = ?', params.id);
    if (!photo) throw new HttpError(404, 'Photo not found');
    requireMember(user.id, photo.listId);
    return { __raw: true, mime: photo.mime, bytes: fs.readFileSync(path.join(photosDir, photo.storedName)) };
  });

  add('DELETE', '/api/photos/:id', async ({ params, user }) => {
    const photo = get(
      `SELECT p.id, p.list_id AS listId, p.uploaded_by AS uploadedBy, p.stored_name AS storedName, l.owner_id AS ownerId
       FROM photos p JOIN lists l ON l.id = p.list_id WHERE p.id = ?`,
      params.id,
    );
    if (!photo) throw new HttpError(404, 'Photo not found');
    requireMember(user.id, photo.listId);
    plans.requireEditor(user.id, photo.listId, 'remove photos');
    if (photo.uploadedBy !== user.id && photo.ownerId !== user.id) {
      throw new HttpError(403, 'Only the uploader or list owner can delete this photo');
    }
    run('DELETE FROM photos WHERE id = ?', photo.id);
    fs.rmSync(path.join(photosDir, photo.storedName), { force: true });
    return { ok: true };
  });

  // ----- plans and group passes (demo checkout: no money is taken yet) -----

  add('GET', '/api/me/plan', async ({ user }) => {
    const row = get('SELECT expires_at AS expiresAt FROM subscriptions WHERE user_id = ?', user.id);
    return { subscribed: plans.isSubscribed(user.id), expiresAt: row ? row.expiresAt : null };
  });

  add('POST', '/api/billing/subscribe', async ({ user }) => {
    if (!demoCheckout) throw new HttpError(404, 'Not found');
    return plans.subscribe(user.id);
  });

  add('POST', '/api/lists/:id/pass', async ({ params, user }) => {
    requireMember(user.id, params.id);
    if (!demoCheckout) throw new HttpError(404, 'Not found');
    return reply(201, { ...plans.buyPass(params.id), covers: plans.PASS_MAX_MEMBERS });
  });

  // ----- request handling -----

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res);

    try {
      for (const route of routes) {
        if (route.method !== req.method) continue;
        const match = route.re.exec(url.pathname);
        if (!match) continue;

        const params = {};
        route.names.forEach((name, i) => {
          const value = decodeURIComponent(match[i + 1]);
          params[name] = /^\d+$/.test(value) ? Number(value) : value;
        });

        const body = await readBody(req, route.maxBody);
        const user = route.auth ? userFromRequest(req) : null;
        if (route.auth && !user) throw new HttpError(401, 'Please sign in');

        const result = await route.handler({ params, body, user });
        if (result && result.__raw) {
          res.writeHead(200, { 'Content-Type': result.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
          return res.end(result.bytes);
        }
        if (result && result.__reply) return send(res, result.status, result.body);
        return send(res, 200, result ?? { ok: true });
      }
      return send(res, 404, { error: 'Not found' });
    } catch (err) {
      if (Number.isInteger(err?.status)) return send(res, err.status, { error: err.message });
      if (err instanceof LlmUnavailable) return send(res, 503, { error: err.message });
      console.error(err);
      return send(res, 500, { error: 'Something went wrong on the server' });
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res);
  });
  return { server, db, photosDir };
}

module.exports = { createApp };
