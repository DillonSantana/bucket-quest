'use strict';

// Resets the demo account's own progress so the demo starts fresh.
// It clears the yearly goal and un-finishes every idea the demo account completed.
// Lists, friends, comments, votes and everyone else's activity are kept.
//   npm run reset:demo

const path = require('node:path');
const { openDb } = require('../server/db');

function resetDemo(db) {
  const demo = db.prepare("SELECT id FROM users WHERE username = 'demo'").get();
  if (!demo) return { found: false, ideasReset: 0, goalCleared: false };
  db.exec('BEGIN');
  try {
    const goal = db.prepare('UPDATE users SET yearly_goal = NULL WHERE id = ? AND yearly_goal IS NOT NULL').run(demo.id);
    const ideas = db.prepare(
      'UPDATE items SET done = 0, completed_at = NULL, completed_by = NULL WHERE completed_by = ? AND done = 1',
    ).run(demo.id);
    db.exec('COMMIT');
    return { found: true, ideasReset: Number(ideas.changes), goalCleared: Number(goal.changes) > 0 };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { resetDemo };

if (require.main === module) {
  const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'bucketquest.db');
  const db = openDb(dbPath);
  const result = resetDemo(db);
  db.close();
  if (!result.found) {
    console.log(`No demo account in ${dbPath}. Sign in once (auto sign-in does this), then run: npm run seed:demo`);
  } else {
    console.log(`Demo account reset in ${dbPath}: ${result.ideasReset} ideas un-finished, goal ${result.goalCleared ? 'cleared' : 'was already empty'}.`);
  }
}
