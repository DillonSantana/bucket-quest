'use strict';

const { CATEGORIES, clean } = require('./util');

/** Builds the prompt that asks the model for new ideas for a list. */
function suggestionPrompt({ list, items, request }) {
  const existing = items.map((i) => i.title).slice(0, 50).join('; ') || 'nothing yet';
  return `You are a friendly travel and events planner helping a group of friends build a shared bucket list.

List name: "${list.name}"
Area: ${list.area}
Theme: ${list.theme} (travel = trips and destinations, events = concerts, festivals, sports and experiences, mixed = both)
Description: ${list.description || 'none'}
Already on the list (do not repeat these): ${existing}
Group request: ${request || 'none, surprise us'}

Every idea must be in ${list.area} or within about an hour's travel of it. Do not suggest anything in other cities or countries.
Make each "location" a specific place inside that area.

Suggest 5 specific, realistic ideas. Respond with JSON only, in exactly this shape:
{"suggestions":[{"title":"short name","location":"city or venue","category":"travel|food|outdoors|culture|event|other","why":"one sentence on why the group would enjoy it"}]}`;
}

/** Builds the prompt that asks the model for practical tips on one item. */
function tipsPrompt(item) {
  return `You are a travel and events planner. Give practical, concise tips for this bucket-list item.

Title: ${item.title}
Location: ${item.location || 'not specified'}
Category: ${item.category}
Target date: ${item.targetDate || 'not set'}
Notes: ${item.notes || 'none'}

Respond with JSON only, in exactly this shape:
{"summary":"one sentence overview","tips":["3 to 5 short practical tips"],"bestTime":"when to go or book","budgetHint":"rough cost range, or 'varies'"}`;
}

/** Keeps only well-formed suggestions and enforces length and category rules. */
function parseSuggestions(raw) {
  const list = Array.isArray(raw?.suggestions) ? raw.suggestions : [];
  return list
    .slice(0, 8)
    .map((s) => ({
      title: clean(s?.title, 120),
      location: clean(s?.location, 120),
      category: CATEGORIES.includes(s?.category) ? s.category : 'other',
      why: clean(s?.why, 300),
    }))
    .filter((s) => s.title);
}

/** Normalises the tips object returned by the model. */
function parseTips(raw) {
  const tips = Array.isArray(raw?.tips)
    ? raw.tips.map((t) => clean(t, 200)).filter(Boolean).slice(0, 6)
    : [];
  return {
    summary: clean(raw?.summary, 300),
    tips,
    bestTime: clean(raw?.bestTime, 120),
    budgetHint: clean(raw?.budgetHint, 120),
  };
}

/** Asks the model to summarise real search results. The model must not invent prices or options. */
function researchPrompt({ query, flights, hotels }) {
  return `You are a travel planner. Use ONLY the data below. Do not invent flights, hotels or prices.
If a list is empty, say so. Items marked "sample" are placeholder data, so say that in the summary.

Trip: ${query.origin} to ${query.destination}, depart ${query.departDate}${query.returnDate ? `, return ${query.returnDate}` : ''}, ${query.guests} traveller(s).
Flights: ${JSON.stringify(flights.slice(0, 8))}
Hotels: ${JSON.stringify(hotels.slice(0, 8))}

Respond with JSON only, in exactly this shape:
{"summary":"two sentences on the best option and trade-offs","highlights":["up to 4 short points"]}`;
}

function parseResearch(raw) {
  const highlights = Array.isArray(raw?.highlights)
    ? raw.highlights.map((h) => clean(h, 200)).filter(Boolean).slice(0, 4)
    : [];
  return { summary: clean(raw?.summary, 500), highlights };
}

const nightsBetween = (query) => (query.returnDate
  ? Math.max(1, Math.round((Date.parse(query.returnDate) - Date.parse(query.departDate)) / 864e5))
  : 2);

function demoFlightsPrompt(query) {
  return `You are inventing FAKE flight options for a demo of a travel app. Nothing here is real.
Use invented airline names (for example "Northwind Air" or "Coastal Jet"), not real brands.

Trip: from ${query.origin} to ${query.destination}, departing ${query.departDate}, ${query.guests} traveller(s).
Make 4 options with departure times on that date, between 0 and 2 stops, and prices in USD between 120 and 1400.
For each, give a flight number, the departure and arrival airports (use the main airport for each city, with its
name and an approximate street address), the flight duration in minutes, the cabin class and the baggage allowance.

Respond with JSON only, in exactly this shape:
{"flights":[{"airline":"","flightNumber":"","departs":"${query.departDate}T09:30","durationMinutes":150,"stops":0,"price":0,"cabin":"Economy","baggage":"1 carry-on, 1 checked bag","from":{"name":"","address":""},"to":{"name":"","address":""}}]}`;
}

function demoHotelsPrompt(query) {
  return `You are inventing FAKE hotels for a demo of a travel app. Nothing here is real.
Use invented hotel names, not real chains.

Stay in ${query.destination}, check-in ${query.departDate}, ${nightsBetween(query)} night(s), ${query.guests} guest(s).
Make 4 hotels with ratings between 3.0 and 5.0 and nightly prices in USD between 60 and 420.
For each, give a street address, the neighbourhood, the distance from the city centre in km, up to 4 amenities,
and check-in and check-out times.

Respond with JSON only, in exactly this shape:
{"hotels":[{"name":"","address":"","neighborhood":"","distanceKm":1.5,"rating":4.2,"pricePerNight":0,"amenities":["Free Wi-Fi"],"checkIn":"15:00","checkOut":"11:00"}]}`;
}

const money = (v, lo, hi) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
};

const place = (p, city) => ({
  name: clean(p?.name, 100) || `${city} Airport`,
  address: clean(p?.address, 160),
});

function parseDemoFlights(raw, query) {
  const list = Array.isArray(raw?.flights) ? raw.flights : [];
  return list.slice(0, 6).map((f) => ({
    airline: clean(f?.airline, 60),
    flightNumber: clean(f?.flightNumber, 12),
    price: money(f?.price, 40, 5000),
    currency: 'USD',
    stops: Math.min(3, Math.max(0, Math.round(Number(f?.stops)) || 0)),
    departs: clean(f?.departs, 30) || `${query.departDate}T09:00`,
    durationMinutes: Math.min(1440, Math.max(30, Math.round(Number(f?.durationMinutes)) || 150)),
    cabin: clean(f?.cabin, 30) || 'Economy',
    baggage: clean(f?.baggage, 80) || '1 carry-on, 1 checked bag',
    route: `${query.origin} → ${query.destination}`,
    from: place(f?.from, query.origin),
    to: place(f?.to, query.destination),
  })).filter((f) => f.airline && f.price !== null)
    .sort((a, b) => a.price - b.price);
}

function parseDemoHotels(raw, query) {
  const nights = nightsBetween(query);
  const list = Array.isArray(raw?.hotels) ? raw.hotels : [];
  return list.slice(0, 6).map((h) => {
    const perNight = money(h?.pricePerNight, 30, 2000);
    const rating = Math.round(Math.min(5, Math.max(1, Number(h?.rating) || 4)) * 10) / 10;
    return {
      name: clean(h?.name, 80),
      address: clean(h?.address, 160),
      neighborhood: clean(h?.neighborhood, 80),
      distanceKm: Math.round(Math.min(50, Math.max(0, Number(h?.distanceKm) || 0)) * 10) / 10,
      pricePerNight: perNight,
      totalPrice: perNight === null ? null : perNight * nights,
      currency: 'USD',
      nights,
      rating,
      amenities: Array.isArray(h?.amenities) ? h.amenities.map((a) => clean(a, 40)).filter(Boolean).slice(0, 4) : [],
      checkIn: clean(h?.checkIn, 8) || '15:00',
      checkOut: clean(h?.checkOut, 8) || '11:00',
    };
  }).filter((h) => h.name && h.pricePerNight !== null)
    .sort((a, b) => a.totalPrice - b.totalPrice);
}

module.exports = {
  suggestionPrompt, tipsPrompt, parseSuggestions, parseTips, researchPrompt, parseResearch,
  demoFlightsPrompt, demoHotelsPrompt, parseDemoFlights, parseDemoHotels,
};
