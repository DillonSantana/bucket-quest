'use strict';

// Business rules (see docs/BUSINESS_RULES.md):
//  - Individual use is free: a list with only its owner in it can always be edited.
//  - Shared lists: editing needs a $10/month subscription, or a group pass on the list.
//  - A group pass covers up to 10 members, from the first to join, for 45 days,
//    or until 3 days after the latest target date on the list if that is later.
//  - Everyone else on a shared list is view-only (they can read, including comments).
// Payments are not connected yet. Checkout is a demo that marks the purchase as paid.

const DAY = 24 * 60 * 60 * 1000;
const SUBSCRIPTION_DAYS = 30;
const PASS_DAYS = 45;
const PASS_AFTER_TRIP_DAYS = 3;
const PASS_MAX_MEMBERS = 10;

function createPlans({ db, now = () => Date.now() }) {
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);

  function isSubscribed(userId) {
    return Boolean(get('SELECT 1 AS ok FROM subscriptions WHERE user_id = ? AND expires_at > ?', userId, now()));
  }

  function activePass(listId) {
    return get(
      'SELECT id, expires_at AS expiresAt FROM group_passes WHERE list_id = ? AND expires_at > ? ORDER BY id DESC LIMIT 1',
      listId, now(),
    ) || null;
  }

  // The members a pass covers: the first 10 to join.
  function passRoster(listId) {
    return all(
      'SELECT user_id AS userId FROM list_members WHERE list_id = ? ORDER BY joined_at, user_id LIMIT ?',
      listId, PASS_MAX_MEMBERS,
    ).map((r) => r.userId);
  }

  // What a member has on this list: a subscription, a group pass, or view only.
  function memberStatus(userId, listId) {
    if (isSubscribed(userId)) return 'subscription';
    if (activePass(listId) && passRoster(listId).includes(userId)) return 'pass';
    return 'view';
  }

  function memberCount(listId) {
    return get('SELECT COUNT(*) AS n FROM list_members WHERE list_id = ?', listId).n;
  }

  // Returns { canEdit, reason } for one person on one list. Reason is a short plain sentence.
  function access(userId, listId) {
    if (memberCount(listId) <= 1) return { canEdit: true, reason: 'Your own list' };
    if (isSubscribed(userId)) return { canEdit: true, reason: 'You have a subscription' };
    const pass = activePass(listId);
    if (pass && passRoster(listId).includes(userId)) return { canEdit: true, reason: 'Covered by the group pass' };
    if (pass) return { canEdit: false, reason: 'The group pass covers the first 10 members. You are view only.' };
    return { canEdit: false, reason: 'View only. Subscribe, or buy a group pass for this list, to make changes.' };
  }

  function requireEditor(userId, listId, action = 'make changes to this list') {
    const a = access(userId, listId);
    if (!a.canEdit) {
      const e = new Error(`View only: subscribe or buy a group pass to ${action}.`);
      e.status = 402;
      throw e;
    }
    return a;
  }

  // Pass end date: 45 days from now, or 3 days after the latest target date if that is later.
  function passEnd(listId) {
    const latest = get(
      'SELECT MAX(target_date) AS d FROM items WHERE list_id = ? AND target_date IS NOT NULL', listId,
    ).d;
    const fromTrip = latest ? Date.parse(latest) + PASS_AFTER_TRIP_DAYS * DAY : 0;
    return Math.max(now() + PASS_DAYS * DAY, fromTrip);
  }

  function subscribe(userId) {
    const current = get('SELECT expires_at AS e FROM subscriptions WHERE user_id = ?', userId);
    const from = Math.max(now(), current ? current.e : 0);
    const expires = from + SUBSCRIPTION_DAYS * DAY;
    run(
      'INSERT INTO subscriptions (user_id, expires_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET expires_at = excluded.expires_at',
      userId, expires,
    );
    return { subscribed: true, expiresAt: expires };
  }

  function buyPass(listId) {
    if (activePass(listId)) {
      const e = new Error('This list already has an active group pass');
      e.status = 409;
      throw e;
    }
    if (memberCount(listId) < 2) {
      const e = new Error('A group pass is for a list shared with friends');
      e.status = 400;
      throw e;
    }
    const expires = passEnd(listId);
    run('INSERT INTO group_passes (list_id, expires_at) VALUES (?, ?)', listId, expires);
    return { expiresAt: expires };
  }

  return { access, memberStatus, requireEditor, subscribe, buyPass, activePass, isSubscribed, passRoster, memberCount, passEnd, PASS_MAX_MEMBERS };
}

module.exports = { createPlans, PASS_MAX_MEMBERS };
