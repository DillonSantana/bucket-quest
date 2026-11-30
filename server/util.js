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
  const origin = clean(body.origin, 20).toUpperCase();
  const destination = clean(body.destination, 20).toUpperCase();
  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination)) {
    throw new HttpError(400, 'Use 3-letter airport or city codes, for example JFK or TYO');
  }
  const departDate = parseTargetDate(body.departDate);
  if (!departDate) throw new HttpError(400, 'Departure date is required');
  const returnDate = parseTargetDate(body.returnDate);
  if (returnDate && returnDate < departDate) throw new HttpError(400, 'Return date must be after departure');
  const guests = Math.min(9, Math.max(1, Number(body.guests) || 1));
  return { origin, destination, departDate, returnDate, guests };
}

module.exports = {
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
