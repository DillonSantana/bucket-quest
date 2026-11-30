'use strict';

const { LlmUnavailable } = require('../ollama');
const { demoFlightsPrompt, demoHotelsPrompt, parseDemoFlights, parseDemoHotels } = require('../ai');
const { createMockProvider } = require('./mock');

/**
 * Demo travel data. The local model invents flights and hotels for the demo; nothing here is real.
 * If Ollama is unavailable, the built-in sample generator is used so the demo still runs.
 */
function createDemoProvider({ ollama, fallback = createMockProvider() } = {}) {
  return {
    name: 'demo-data',
    mode: 'sample',
    kinds: ['flights', 'hotels'],
    async search(kind, query) {
      if (!ollama) return fallback.search(kind, query);
      try {
        if (kind === 'flights') {
          return parseDemoFlights(await ollama.generateJson(demoFlightsPrompt(query)), query);
        }
        return parseDemoHotels(await ollama.generateJson(demoHotelsPrompt(query)), query);
      } catch (err) {
        if (err instanceof LlmUnavailable) return fallback.search(kind, query);
        throw err;
      }
    },
  };
}

module.exports = { createDemoProvider };
