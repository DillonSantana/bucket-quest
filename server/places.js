'use strict';

const DAY = 24 * 60 * 60 * 1000;
const GEO_TTL = 90 * DAY;
const PHOTO_TTL = 30 * DAY;
const MISS_TTL = DAY;
const USER_AGENT = 'BucketQuest/0.1 (local demo app; no personal data sent)';

/**
 * Finds map coordinates and a picture for a place name.
 *   Coordinates: OpenStreetMap Nominatim (usage policy: at most one request per second).
 *   Pictures: Wikipedia article thumbnails.
 * Results are cached in search_cache. Failures are not cached as hits, so they are retried later.
 */
function createPlacesService({ db, fetchImpl = globalThis.fetch, minGapMs = 1100, now = () => Date.now() }) {
  const cacheGet = (key) => {
    const row = db.prepare('SELECT payload FROM search_cache WHERE key = ? AND expires_at > ?').get(key, now());
    return row ? JSON.parse(row.payload) : null;
  };
  const cachePut = (key, value, ttl) => {
    db.prepare('INSERT OR REPLACE INTO search_cache (key, payload, expires_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(value), now() + ttl);
  };

  // Outside calls run one at a time with a gap between them.
  let chain = Promise.resolve();
  let lastCall = 0;
  function throttled(fn) {
    const run = chain.then(async () => {
      const wait = Math.max(0, lastCall + minGapMs - now());
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      lastCall = now();
      return fn();
    });
    chain = run.catch(() => {});
    return run;
  }

  async function getJson(url) {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  const clean = (place) => String(place || '').trim().slice(0, 120);

  async function locate(place) {
    const q = clean(place);
    if (!q) return null;
    const key = `geo:${q.toLowerCase()}`;
    const hit = cacheGet(key);
    if (hit) return hit.miss ? null : hit;
    let result;
    try {
      const data = await throttled(() => getJson(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`,
      ));
      const first = Array.isArray(data) ? data[0] : null;
      if (!first) { cachePut(key, { miss: true }, MISS_TTL); return null; }
      result = { lat: Number(first.lat), lon: Number(first.lon), name: String(first.display_name || q).slice(0, 160) };
    } catch {
      return null; // not cached: try again next time
    }
    cachePut(key, result, GEO_TTL);
    return result;
  }

  async function photo(place) {
    const q = clean(place);
    if (!q) return null;
    const key = `photo:${q.toLowerCase()}`;
    const hit = cacheGet(key);
    if (hit) return hit.miss ? null : hit;
    let result;
    try {
      const data = await throttled(() => getJson(
        'https://en.wikipedia.org/w/api.php?action=query&format=json&generator=search'
        + `&gsrsearch=${encodeURIComponent(q)}&gsrlimit=1&prop=pageimages|info&inprop=url`
        + '&piprop=thumbnail&pithumbsize=640',
      ));
      const page = Object.values(data?.query?.pages || {})[0];
      if (!page?.thumbnail?.source?.startsWith('https://')) { cachePut(key, { miss: true }, MISS_TTL); return null; }
      result = { url: page.thumbnail.source, page: page.fullurl || null, title: page.title || q };
    } catch {
      return null;
    }
    cachePut(key, result, PHOTO_TTL);
    return result;
  }

  /** Coordinates and pictures for a set of ideas, one lookup per distinct location. */
  async function forItems(items, limit = 15) {
    const byLocation = new Map();
    const found = [];
    const missing = [];
    for (const item of items) {
      const loc = clean(item.location);
      if (!loc) { missing.push({ itemId: item.id, title: item.title, reason: 'No location added' }); continue; }
      if (!byLocation.has(loc.toLowerCase())) {
        if (byLocation.size >= limit) { missing.push({ itemId: item.id, title: item.title, reason: 'Too many places to look up at once' }); continue; }
        byLocation.set(loc.toLowerCase(), { place: await locate(loc), picture: await photo(loc) });
      }
      const { place, picture } = byLocation.get(loc.toLowerCase());
      if (!place) { missing.push({ itemId: item.id, title: item.title, reason: `Could not find "${loc}" on the map` }); continue; }
      found.push({
        itemId: item.id, title: item.title, location: loc,
        lat: place.lat, lon: place.lon, name: place.name,
        photo: picture ? picture.url : null, photoPage: picture ? picture.page : null,
      });
    }
    return { places: found, missing };
  }

  return { locate, photo, forItems };
}

module.exports = { createPlacesService };
