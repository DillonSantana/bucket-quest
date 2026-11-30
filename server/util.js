'use strict';

const CATEGORIES = ['travel', 'food', 'outdoors', 'culture', 'event', 'other'];
const THEMES = ['travel', 'events', 'mixed'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Trim a string and cap its length. Non-strings become ''. */
const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function requireText(value, field, max) {
  const text = clean(value, max);
  if (!text) throw new HttpError(400, `${field} is required`);
  return text;
}

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

function parseTargetDate(value) {
  if (!value) return null;
  const text = String(value);
  if (!isDate(text)) throw new HttpError(400, 'Target date must be YYYY-MM-DD');
  return text;
}

const categoryOf = (value) => (CATEGORIES.includes(value) ? value : 'other');

/** Validates a flight and hotel search. Codes are 3-letter IATA airport or city codes. */
function parseTripQuery(body) {
  const origin = clean(body.origin, 60);
  const destination = clean(body.destination, 60);
  if (origin.length < 2 || destination.length < 2) {
    throw new HttpError(400, 'Enter a city for both where you are leaving from and where you are going');
  }
  const departDate = parseTargetDate(body.departDate);
  if (!departDate) throw new HttpError(400, 'Departure date is required');
  const returnDate = parseTargetDate(body.returnDate);
  if (returnDate && returnDate < departDate) throw new HttpError(400, 'Return date must be after departure');
  const guests = Math.min(9, Math.max(1, Number(body.guests) || 1));
  return { origin, destination, departDate, returnDate, guests };
}

const XP_PER_DONE = 10;
const XP_PER_IDEA = 2;
const XP_PER_LEVEL = 50;

/** XP a list has earned: ideas done and ideas added. Every 50 XP is a new level. */
function listProgress(done, total) {
  const xp = done * XP_PER_DONE + total * XP_PER_IDEA;
  return {
    xp,
    level: Math.floor(xp / XP_PER_LEVEL) + 1,
    xpIntoLevel: xp % XP_PER_LEVEL,
    xpPerLevel: XP_PER_LEVEL,
  };
}

const monthKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

/**
 * Consecutive calendar months with at least one idea done (months are 'YYYY-MM').
 * Counts back from this month. If this month has nothing yet, the streak still counts from last month.
 * Also returns the last six months for display.
 */
function monthStreak(activeKeys, now = new Date()) {
  const active = new Set(activeKeys);
  const thisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const cursor = new Date(thisMonth);
  if (!active.has(monthKey(cursor))) cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  let streak = 0;
  while (active.has(monthKey(cursor))) {
    streak += 1;
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  const recent = [];
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(thisMonth);
    d.setUTCMonth(thisMonth.getUTCMonth() - i);
    recent.push({
      key: monthKey(d),
      label: d.toLocaleString('en', { month: 'short', timeZone: 'UTC' }),
      active: active.has(monthKey(d)),
    });
  }
  return { streak, recent, currentActive: active.has(monthKey(thisMonth)) };
}

module.exports = {
  listProgress,
  monthStreak,
  monthKey,
  CATEGORIES,
  THEMES,
  HttpError,
  clean,
  requireText,
  isDate,
  parseTargetDate,
  categoryOf,
  parseTripQuery,
};
