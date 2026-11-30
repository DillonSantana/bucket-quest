'use strict';

const DAY = 24 * 60 * 60 * 1000;
const PICTURE_TTL = 30 * DAY;
const MISS_TTL = DAY;
const USER_AGENT = 'BucketQuest/0.1 (local demo app; no personal data sent)';

/**
 * Finds a picture for a place name from Wikipedia article thumbnails.
 * Results are cached in search_cache. Failures are not cached as hits, so they are retried later.
 */
function createPictureService({ db, fetchImpl = globalThis.fetch, minGapMs = 250, now = () => Date.now() }) {
  const cacheGet = (key) => {
    const row = db.prepare('SELECT payload FROM search_cache WHERE key = ? AND expires_at > ?').get(key, now());
    return row ? JSON.parse(row.payload) : null;
  };
  const cachePut = (key, value, ttl) => {
    db.prepare('INSERT OR REPLACE INTO search_cache (key, payload, expires_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(value), now() + ttl);
  };

  // Outside calls run one at a time with a short gap between them.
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
      if (!page?.thumbnail?.source?.startsWith('https://')) {
        cachePut(key, { miss: true }, MISS_TTL);
        return null;
      }
      result = { url: page.thumbnail.source, page: page.fullurl || null, title: page.title || q };
    } catch {
      return null;
    }
    cachePut(key, result, PICTURE_TTL);
    return result;
  }

  /** One picture lookup per distinct location. Ideas without a location get none. */
  async function forItems(items, limit = 15) {
    const byLocation = new Map();
    const pictures = [];
    for (const item of items) {
      const loc = clean(item.location);
      if (!loc) continue;
      const key = loc.toLowerCase();
      if (!byLocation.has(key)) {
        if (byLocation.size >= limit) continue;
        byLocation.set(key, await photo(loc));
      }
      const picture = byLocation.get(key);
      if (picture) pictures.push({ itemId: item.id, title: item.title, url: picture.url, page: picture.page });
    }
    return { pictures };
  }

  return { photo, forItems };
}

module.exports = { createPictureService };
