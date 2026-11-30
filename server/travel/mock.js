'use strict';

const crypto = require('node:crypto');

const AIRLINES = ['Northwind Air', 'Skyline', 'Blue Meridian', 'Coastal Jet'];
const HOTEL_STYLES = ['Harbour Hotel', 'Old Town Inn', 'Garden Suites', 'Central Boutique'];

/** Deterministic pseudo-random number in [0, 1) from a seed string. */
function seeded(seed, salt) {
  const hex = crypto.createHash('sha256').update(`${seed}|${salt}`).digest('hex').slice(0, 8);
  return parseInt(hex, 16) / 0xffffffff;
}

/**
 * Offline sample provider. Returns clearly labelled, deterministic made-up data so the
 * whole pipeline (cache, prompt, AI summary, UI) can be built and tested without API keys.
 * Results are NOT real prices or availability.
 */
function createMockProvider() {
  return {
    name: 'sample-data',
    mode: 'sample',
    kinds: ['flights', 'hotels'],
    async search(kind, query) {
      const seed = `${query.origin}-${query.destination}-${query.departDate}-${query.returnDate || ''}`;
      if (kind === 'flights') {
        return AIRLINES.map((airline, i) => ({
          airline,
          price: Math.round(180 + seeded(seed, `f${i}`) * 620),
          currency: 'USD',
          stops: Math.floor(seeded(seed, `s${i}`) * 2),
          departs: `${query.departDate}T${String(6 + i * 3).padStart(2, '0')}:15`,
          route: `${query.origin} → ${query.destination}`,
          flightNumber: `${airline.slice(0, 2).toUpperCase()}${100 + Math.floor(seeded(seed, `n${i}`) * 800)}`,
          durationMinutes: 150 + Math.floor(seeded(seed, `d${i}`) * 500),
          cabin: 'Economy',
          baggage: '1 carry-on, 1 checked bag',
          from: { name: `${query.origin} International Airport`, address: `Demo Airport Road, ${query.origin}` },
          to: { name: `${query.destination} International Airport`, address: `Demo Airport Road, ${query.destination}` },
        })).sort((a, b) => a.price - b.price);
      }
      const nights = query.returnDate
        ? Math.max(1, Math.round((Date.parse(query.returnDate) - Date.parse(query.departDate)) / 864e5))
        : 2;
      return HOTEL_STYLES.map((style, i) => ({
        name: `${style} ${query.destination}`,
        pricePerNight: Math.round(70 + seeded(seed, `h${i}`) * 260),
        totalPrice: null,
        currency: 'USD',
        nights,
        rating: Math.round((3.5 + seeded(seed, `r${i}`) * 1.5) * 10) / 10,
      })).map((h, i) => ({
        ...h,
        totalPrice: h.pricePerNight * h.nights,
        address: `${10 + i * 7} Demo Street, ${query.destination}`,
        neighborhood: ['City centre', 'Old town', 'Waterfront', 'Business district'][i],
        distanceKm: Math.round((0.4 + i * 0.9) * 10) / 10,
        amenities: ['Free Wi-Fi', 'Breakfast', 'Air conditioning', 'Gym'].slice(0, 2 + (i % 3)),
        checkIn: '15:00',
        checkOut: '11:00',
      }))
        .sort((a, b) => a.totalPrice - b.totalPrice);
    },
  };
}

module.exports = { createMockProvider };
