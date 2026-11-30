'use strict';

const crypto = require('node:crypto');
const { createDemoProvider } = require('./demo');
const { createAmadeusProvider } = require('./amadeus');

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000; // cache live results for 6 hours

/**
 * Travel data layer. Each provider exposes:
 *   { name, mode: 'live' | 'sample', kinds: ['flights'|'hotels'], search(kind, query) }
 * The service queries providers in parallel, caches successful results in SQLite
 * so repeat lookups cost no API calls, and isolates failures per provider.
 */
function createTravelService({ db, providers, ttlMs = DEFAULT_TTL_MS }) {
  const get = (sql, ...p) => db.prepare(sql).get(...p);
  const run = (sql, ...p) => db.prepare(sql).run(...p);

  function cacheKey(provider, kind, query) {
    const stable = JSON.stringify(query, Object.keys(query).sort());
    return crypto.createHash('sha256').update(`${provider}|${kind}|${stable}`).digest('hex');
  }

  async function searchOne(provider, kind, query) {
    const key = cacheKey(provider.name, kind, query);
    const hit = get('SELECT payload FROM search_cache WHERE key = ? AND expires_at > ?', key, Date.now());
    if (hit) {
      return { provider: provider.name, mode: provider.mode, kind, status: 'ok', cached: true, results: JSON.parse(hit.payload) };
    }
    try {
      const results = await provider.search(kind, query);
      run(
        'INSERT OR REPLACE INTO search_cache (key, payload, expires_at) VALUES (?, ?, ?)',
        key, JSON.stringify(results), Date.now() + ttlMs,
      );
      return { provider: provider.name, mode: provider.mode, kind, status: 'ok', cached: false, results };
    } catch (err) {
      return { provider: provider.name, mode: provider.mode, kind, status: 'error', error: err.message, results: [] };
    }
  }

  /** Runs every provider that supports `kind` and returns the combined results with per-source status. */
  async function search(kind, query) {
    const matching = providers.filter((p) => p.kinds.includes(kind));
    const outcomes = await Promise.all(matching.map((p) => searchOne(p, kind, query)));
    return {
      kind,
      sources: outcomes.map(({ provider, mode, kind: k, status, cached, error }) => ({
        provider, mode, kind: k, status, cached: Boolean(cached), error,
      })),
      results: outcomes.flatMap((o) => o.results.map((r) => ({ ...r, provider: o.provider, mode: o.mode }))),
    };
  }

  /** Flights and hotels for one trip query, looked up in parallel. */
  async function research(query) {
    const [flights, hotels] = await Promise.all([search('flights', query), search('hotels', query)]);
    return {
      flights: flights.results,
      hotels: hotels.results,
      sources: [...flights.sources, ...hotels.sources],
    };
  }

  function providerStatus() {
    return providers.map((p) => ({ name: p.name, mode: p.mode, kinds: p.kinds }));
  }

  return { search, research, providerStatus };
}

/**
 * Builds providers from environment variables. Secrets are read here only and never returned by any route.
 *   AMADEUS_CLIENT_ID / AMADEUS_CLIENT_SECRET / AMADEUS_ENV (test|production)
 * The sample provider is always available so the app and AI pipeline work without keys.
 */
function providersFromEnv(env = process.env, { fetchImpl, ollama } = {}) {
  const providers = [];
  if (env.AMADEUS_CLIENT_ID && env.AMADEUS_CLIENT_SECRET) {
    providers.push(createAmadeusProvider({
      clientId: env.AMADEUS_CLIENT_ID,
      clientSecret: env.AMADEUS_CLIENT_SECRET,
      env: env.AMADEUS_ENV === 'production' ? 'production' : 'test',
      fetchImpl,
    }));
  }
  if (env.TRAVEL_SAMPLE_DATA !== '0') providers.push(createDemoProvider({ ollama }));
  return providers;
}

module.exports = { createTravelService, providersFromEnv };
