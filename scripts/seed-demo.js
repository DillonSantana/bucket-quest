'use strict';

// Adds demo friends and bucket lists (current and past) for presentations.
// Safe to run more than once: anything that already exists is left alone.
//   npm run seed:demo

const crypto = require('node:crypto');
const path = require('node:path');
const { openDb } = require('../server/db');

const DAY = (d) => `${d}T18:00:00.000Z`;
// An ISO timestamp this many calendar months ago, used for the demo streak.
const MONTHS_AGO = (n) => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n, 15);
  return d.toISOString();
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

const PEOPLE = [
  { key: 'maya', username: 'maya_ramos', displayName: 'Maya Ramos' },
  { key: 'jordan', username: 'jordan_lee', displayName: 'Jordan Lee' },
  { key: 'priya', username: 'priya_shah', displayName: 'Priya Shah' },
];

// Keys: demo (the signed-in demo account), maya, jordan, priya.
const LISTS = [
  {
    name: 'Tokyo in cherry blossom season',
    description: 'Spring trip: where we went and what we would repeat.',
    theme: 'travel',
    archived: true,
    owner: 'maya',
    members: ['maya', 'priya', 'demo'],
    items: [
      { title: 'Hanami picnic in Ueno Park', location: 'Ueno, Tokyo', category: 'outdoors', targetDate: '2026-04-02', done: true, by: 'maya', votes: ['priya', 'demo'], comments: [{ by: 'priya', body: 'Best spot for sakura. Bring a blanket.' }] },
      { title: 'Ramen crawl in Shinjuku', location: 'Shinjuku, Tokyo', category: 'food', targetDate: '2026-04-03', done: true, by: 'priya', votes: ['maya'] },
      { title: 'Day trip to Nikko', location: 'Nikko', category: 'travel', targetDate: '2026-04-05', done: true, by: 'demo', votes: ['maya', 'priya'], comments: [{ by: 'demo', body: 'The shrines were stunning. Take the early train.' }] },
      { title: 'teamLab Planets tickets', location: 'Toyosu, Tokyo', category: 'culture', targetDate: '2026-04-04', done: false, by: 'maya', votes: [] },
    ],
  },
  {
    name: 'Lisbon food crawl',
    description: 'Pastéis, sardines and a lot of walking up hills.',
    theme: 'mixed',
    archived: true,
    owner: 'demo',
    members: ['demo', 'jordan'],
    items: [
      { title: 'Pastéis de Belém', location: 'Belém, Lisbon', category: 'food', targetDate: '2026-09-18', done: true, by: 'jordan', votes: ['demo'] },
      { title: 'Fado night in Alfama', location: 'Alfama, Lisbon', category: 'event', targetDate: '2026-09-19', done: true, by: 'demo', votes: ['jordan'] },
      { title: 'Sunset at Miradouro da Senhora do Monte', location: 'Graça, Lisbon', category: 'outdoors', targetDate: '2026-09-20', done: true, by: 'jordan', votes: ['demo'] },
    ],
  },
  {
    name: 'Summer music festivals',
    description: 'Pick the ones we can all get tickets for.',
    theme: 'events',
    archived: false,
    owner: 'jordan',
    members: ['jordan', 'maya', 'demo'],
    items: [
      { title: 'Open-air jazz on the river', location: 'Porto', category: 'event', targetDate: '2027-07-14', done: false, by: 'jordan', votes: ['maya', 'demo'], comments: [{ by: 'maya', body: 'I can do the second weekend.' }] },
      { title: 'Sunday market and street food', location: 'Lisbon', category: 'food', targetDate: '2027-06-20', done: false, by: 'maya', votes: ['jordan'] },
      { title: 'Camping at a summer festival', location: 'Portugal', category: 'outdoors', done: false, by: 'demo', votes: [] },
      { title: 'Beach volleyball final', location: 'Porto', category: 'outdoors', done: true, doneAgo: 0, by: 'maya', votes: ['jordan'] },
      { title: 'Open-air cinema night', location: 'Lisbon', category: 'event', done: true, doneAgo: 1, by: 'maya', votes: [] },
      { title: 'Vinyl market', location: 'Lisbon', category: 'food', done: true, doneAgo: 0, by: 'jordan', votes: ['maya'] },
    ],
  },
  {
    name: 'Weekend in Lake Tahoe',
    description: 'Ski or hike, depending on the snow.',
    theme: 'travel',
    archived: false,
    owner: 'demo',
    members: ['demo', 'priya'],
    items: [
      { title: 'Sunrise hike to Eagle Lake', location: 'Lake Tahoe, California', category: 'outdoors', targetDate: '2027-02-13', done: false, by: 'priya', votes: ['demo'] },
      { title: 'Cabin with a hot tub', location: 'South Lake Tahoe', category: 'travel', done: false, by: 'priya', votes: [], comments: [{ by: 'demo', body: 'Let us check the price first.' }] },
      { title: 'Snowshoe trail', location: 'Lake Tahoe, California', category: 'outdoors', done: true, doneAgo: 0, by: 'demo', votes: ['priya'] },
      { title: 'Lodge dinner', location: 'Tahoe City', category: 'food', done: true, doneAgo: 1, by: 'demo', votes: [] },
      { title: 'Sunset on the lake', location: 'Lake Tahoe, California', category: 'outdoors', done: true, doneAgo: 2, by: 'demo', votes: ['priya'] },
    ],
  },
];

function seedDemo(db) {
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);
  const summary = { usersAdded: 0, listsAdded: 0, listsSkipped: 0 };

  db.exec('BEGIN');
  {
    try {
      const userId = (username, displayName) => {
        const row = get('SELECT id FROM users WHERE username = ?', username);
        if (row) return row.id;
        summary.usersAdded += 1;
        return Number(run(
          'INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)',
          username, displayName, hashPassword(crypto.randomBytes(24).toString('hex')),
        ).lastInsertRowid);
      };

      const ids = { demo: userId('demo', 'Demo Traveler') };
      for (const p of PEOPLE) ids[p.key] = userId(p.username, p.displayName);

      // The demo account is subscribed, so it can edit its shared lists.
      run(
        'INSERT INTO subscriptions (user_id, expires_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET expires_at = excluded.expires_at',
        ids.demo, Date.now() + 365 * 24 * 60 * 60 * 1000,
      );

      // Friends with the demo account (stored with the lower id first).
      for (const p of PEOPLE) {
        const [x, y] = ids.demo < ids[p.key] ? [ids.demo, ids[p.key]] : [ids[p.key], ids.demo];
        run("INSERT OR IGNORE INTO friendships (a, b, status, requested_by) VALUES (?, ?, 'accepted', ?)", x, y, ids.demo);
      }

      for (const spec of LISTS) {
        if (get('SELECT id FROM lists WHERE name = ?', spec.name)) { summary.listsSkipped += 1; continue; }
        summary.listsAdded += 1;
        const listId = Number(run(
          'INSERT INTO lists (name, description, theme, invite_code, owner_id, archived) VALUES (?, ?, ?, ?, ?, ?)',
          spec.name, spec.description, spec.theme, crypto.randomBytes(4).toString('hex').toUpperCase(), ids[spec.owner], spec.archived ? 1 : 0,
        ).lastInsertRowid);
        for (const m of spec.members) run('INSERT OR IGNORE INTO list_members (list_id, user_id) VALUES (?, ?)', listId, ids[m]);

        for (const item of spec.items) {
          const itemId = Number(run(
            `INSERT INTO items (list_id, title, location, category, target_date, notes, done, completed_at, created_by, completed_by)
             VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
            listId, item.title, item.location, item.category, item.targetDate || null,
            item.done ? 1 : 0,
            item.done ? (item.doneAgo !== undefined ? MONTHS_AGO(item.doneAgo) : DAY(item.targetDate || '2026-01-01')) : null,
            ids[item.by], item.done ? ids[item.by] : null,
          ).lastInsertRowid);
          for (const v of item.votes) run('INSERT OR IGNORE INTO votes (item_id, user_id) VALUES (?, ?)', itemId, ids[v]);
          for (const c of item.comments || []) {
            run('INSERT INTO comments (item_id, user_id, body) VALUES (?, ?, ?)', itemId, ids[c.by], c.body);
          }
        }
      }
      db.exec('COMMIT');
      return summary;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

module.exports = { seedDemo, LISTS };

if (require.main === module) {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'bucketquest.db');
  const db = openDb(dbPath);
  const result = seedDemo(db);
  db.close();
  console.log(`Demo data added to ${dbPath}: ${result.usersAdded} new people, ${result.listsAdded} new lists (${result.listsSkipped} already there).`);
  console.log('Sign in as the demo account (or let auto sign-in do it) to see the friends and lists.');
}
