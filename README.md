# BucketQuest

Collaborative travel and event bucket lists for friend groups, with an AI idea helper powered by [Ollama](https://ollama.com).

- Zero npm dependencies (Node's built-in HTTP server, SQLite, and crypto)
- Shared lists with invite codes, votes, comments, and progress tracking
- AI suggestions and per-item tips from a local model; the app works fully without AI

See [`docs/DESIGN.md`](docs/DESIGN.md) for the design, data model, API, and presentation mapping.

## Requirements

- Node.js 22.13 or newer
- Optional: Ollama for AI features

## Run it

```bash
npm start
```

Open http://localhost:3000, create an account, and make a list.

### Enable the AI assistant (optional)

```bash
ollama serve            # terminal 1
ollama pull llama3.2    # once
npm start               # terminal 2
```

Configuration (environment variables):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_PATH` | `data/bucketquest.db` | SQLite file |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama server |
| `OLLAMA_MODEL` | `llama3.2` | Model name |
| `OLLAMA_TIMEOUT_MS` | `60000` | Max wait per AI request |

## Demo data

To fill the app with demo friends and lists (two current, two past), run this once:

```bash
npm run seed:demo
```

It is safe to run again. It adds three friends, the demo account's lists and some votes and comments. The people it creates can't be signed into.

## Test

```bash
npm test
```

29 tests cover auth, membership rules, item permissions, votes and comments, AI failure handling, and the Ollama client. The Ollama client tests use a local stub, so Ollama does not need to be running.

## Project layout

```
server/
  index.js    entry point
  app.js      HTTP routes and business rules
  db.js       SQLite schema
  ollama.js   Ollama HTTP client
  ai.js       prompts and output validation
  util.js     shared validation helpers
public/       single-page front end (HTML, CSS, vanilla JS)
test/         node:test suite
docs/         design and presentation plan
```

## Known limitations (MVP)

- No login rate limiting, password reset, or email verification.
- Session tokens live in `localStorage`. Use httpOnly cookies and HTTPS before real deployment.
- Updates happen on refresh or after your own actions; there is no live sync yet.
