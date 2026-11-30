'use strict';

/** Thrown when Ollama cannot be reached or returns something unusable. */
class LlmUnavailable extends Error {
  constructor(message) {
    super(message);
    this.name = 'LlmUnavailable';
  }
}

/**
 * Minimal client for the Ollama HTTP API (https://github.com/ollama/ollama/blob/main/docs/api.md).
 * No SDK needed. Configure with OLLAMA_URL and OLLAMA_MODEL.
 */
function createOllamaClient({
  baseUrl = process.env.OLLAMA_URL || 'http://localhost:11434',
  model = process.env.OLLAMA_MODEL || 'llama3.2',
  timeoutMs = Number(process.env.OLLAMA_TIMEOUT_MS || 60000),
  fetchImpl = globalThis.fetch,
} = {}) {
  const base = baseUrl.replace(/\/+$/, '');

  /** Sends a prompt and returns the parsed JSON object the model produced. */
  async function generateJson(prompt) {
    let res;
    try {
      res = await fetchImpl(`${base}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          prompt,
          stream: false,
          format: 'json',
          options: { temperature: 0.7 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new LlmUnavailable(`The AI assistant is offline. Start Ollama at ${base} and try again.`);
    }
    if (!res.ok) {
      throw new LlmUnavailable(`Ollama responded with status ${res.status}. Is "${model}" pulled?`);
    }
    const data = await res.json().catch(() => ({}));
    try {
      return JSON.parse(data.response);
    } catch {
      throw new LlmUnavailable('The AI assistant returned an unreadable answer. Try again.');
    }
  }

  /** Reports whether Ollama is running and whether the configured model is installed. */
  async function status() {
    try {
      const res = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) return { online: false, model };
      const data = await res.json();
      const norm = (name) => (name.includes(':') ? name : `${name}:latest`);
      const installed = (data.models || []).map((m) => norm(m.name));
      return { online: true, model, modelReady: installed.includes(norm(model)) };
    } catch {
      return { online: false, model };
    }
  }

  return { generateJson, status, model, baseUrl: base };
}

module.exports = { createOllamaClient, LlmUnavailable };
