'use strict';

const { CATEGORIES, clean } = require('./util');

/** Builds the prompt that asks the model for new ideas for a list. */
function suggestionPrompt({ list, items, request }) {
  const existing = items.map((i) => i.title).slice(0, 50).join('; ') || 'nothing yet';
  return `You are a friendly travel and events planner helping a group of friends build a shared bucket list.

List name: "${list.name}"
Theme: ${list.theme} (travel = trips and destinations, events = concerts, festivals, sports and experiences, mixed = both)
Description: ${list.description || 'none'}
Already on the list (do not repeat these): ${existing}
Group request: ${request || 'none, surprise us'}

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

module.exports = {
  suggestionPrompt, tipsPrompt, parseSuggestions, parseTips, researchPrompt, parseResearch,
};
