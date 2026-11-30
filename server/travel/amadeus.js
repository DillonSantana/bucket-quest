'use strict';

/**
 * Amadeus Self-Service adapter (flight offers and hotel offers).
 *
 * STATUS: written against the documented v2 flight-offers and v3 hotel-offers shapes but NOT
 * verified against a live account. Amadeus has announced that Self-Service keys are being
 * retired, so confirm your access and endpoints in the Amadeus developer portal before relying
 * on it. Errors are thrown and reported per source; they never crash the app.
 */
function createAmadeusProvider({ clientId, clientSecret, env = 'test', fetchImpl = globalThis.fetch }) {
  const base = env === 'production' ? 'https://api.amadeus.com' : 'https://test.api.amadeus.com';
  let token = null;
  let tokenExpiresAt = 0;

  async function getToken() {
    if (token && Date.now() < tokenExpiresAt - 60_000) return token;
    const res = await fetchImpl(`${base}/v1/security/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Amadeus authentication failed (${res.status})`);
    const data = await res.json();
    token = data.access_token;
    tokenExpiresAt = Date.now() + Number(data.expires_in || 1799) * 1000;
    return token;
  }

  async function get(path, params) {
    const auth = await getToken();
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${auth}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Amadeus ${path} returned ${res.status}`);
    return res.json();
  }

  async function flights(q) {
    const data = await get('/v2/shopping/flight-offers', {
      originLocationCode: q.origin,
      destinationLocationCode: q.destination,
      departureDate: q.departDate,
      ...(q.returnDate ? { returnDate: q.returnDate } : {}),
      adults: q.guests,
      max: 5,
    });
    return (data.data || []).map((offer) => {
      const first = offer.itineraries?.[0]?.segments || [];
      return {
        airline: offer.validatingAirlineCodes?.[0] || first[0]?.carrierCode || 'Unknown',
        price: Number(offer.price?.grandTotal),
        currency: offer.price?.currency,
        stops: Math.max(0, first.length - 1),
        departs: first[0]?.departure?.at,
        route: `${q.origin} → ${q.destination}`,
      };
    });
  }

  async function hotels(q) {
    const byCity = await get('/v1/reference-data/locations/hotels/by-city', { cityCode: q.destination });
    const ids = (byCity.data || []).slice(0, 20).map((h) => h.hotelId).filter(Boolean);
    if (!ids.length) return [];
    const offers = await get('/v3/shopping/hotel-offers', {
      hotelIds: ids.join(','),
      adults: q.guests,
      checkInDate: q.departDate,
      checkOutDate: q.returnDate || q.departDate,
    });
    return (offers.data || []).slice(0, 5).map((h) => {
      const offer = h.offers?.[0] || {};
      return {
        name: h.hotel?.name || 'Hotel',
        pricePerNight: null,
        totalPrice: Number(offer.price?.total),
        currency: offer.price?.currency,
        nights: null,
        rating: h.hotel?.rating ? Number(h.hotel.rating) : null,
      };
    });
  }

  return {
    name: 'amadeus',
    mode: 'live',
    kinds: ['flights', 'hotels'],
    async search(kind, query) {
      return kind === 'flights' ? flights(query) : hotels(query);
    },
  };
}

module.exports = { createAmadeusProvider };
