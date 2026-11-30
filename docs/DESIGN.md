# BucketQuest: Design and Functionality

A collaborative bucket list for travel and events. Friends build shared lists, vote on ideas, comment, and use a local Ollama model for suggestions and tips.

> Working name. Rename freely; it appears in `public/index.html` and `package.json`.

---

## 1. Problem and vision

Group trips and event plans die in group chats. Ideas get buried, nobody knows what was agreed, and "we should do that someday" never becomes a plan.

**Vision:** one shared, living list per trip or event goal. Anyone in the group can add ideas, vote, discuss, and tick things off. An AI helper suggests ideas that fit the group, and it runs locally through Ollama, so the group's data stays on its own hardware.

## 2. Users

| Persona | Need | What they do in the app |
|---|---|---|
| **Organiser** (the friend who plans) | Get everyone's input without chasing them | Creates a list, shares the invite code, reviews votes |
| **Contributor** (a friend in the group) | Add an idea without a big commitment | Joins with a code, adds ideas, votes, comments |
| **Explorer** (anyone short on ideas) | Inspiration that fits the group | Taps "Get ideas", adds suggestions to the list |

## 3. Functionality

### 3.1 MVP scope (built in this repo)

| Area | Included |
|---|---|
| Accounts | Sign up, sign in, sign out; passwords hashed with scrypt; 30-day sessions |
| Lists | Create (name, description, type: Trips / Events / Mixed), delete (owner only) |
| Sharing | Invite code per list; join with code; member list shown on each list |
| Ideas | Add (title, place, category, target date, notes); edit via API; mark done or undone; delete (creator or owner) |
| Collaboration | Votes (toggle 👍); comments per idea; progress bar; filter All / To do / Done |
| AI assistant | Health pill (ready / model missing / offline); "Get ideas" returns 5 suggestions with one-click add; "Tips" per idea (summary, tips, best time, budget hint) |
| Quality | 67 automated tests (API, permissions, sign-in throttling, AI failure paths, Ollama client, demo seeding); responsive layout; light and dark theme |

### 3.2 Post-MVP backlog (prioritised)

1. **Real-time updates** (Server-Sent Events or WebSockets) so votes appear live.
2. **Map view** of ideas by place, with a route for a trip.
3. **Itinerary builder:** drag done or chosen ideas onto dates; AI proposes a day-by-day plan.
4. **Budget splitting:** who paid, what each person owes.
5. **Calendar export** (.ics) for target dates.
6. **Photo memories** attached to completed items.
7. **Event RSVPs:** "I'm in / maybe / out" per member.
8. **Notifications** (email or push) for new ideas and comments.
9. **Account hardening:** sign-in throttling per network address, email verification, password reset, OAuth.
10. **Mobile app** (React Native or PWA install).

### 3.3 Out of scope for the MVP

Payments, public discovery feeds, booking integrations, and multi-language UI.

## 4. User flows

**Start a list and invite friends**
1. Sign up, then tap **+ New list** and enter a name and type.
2. Copy the invite code from the list header and send it to the group.
3. Friends sign up, tap **Join list**, and paste the code.

**Collect and rank ideas**
1. Anyone taps **+ Add an idea** and fills in the title, place, category, and optional date.
2. Members tap 👍 to vote. Items are ordered by votes, with done items last.
3. Discussion happens in the idea's comments.

**Get AI help**
1. Tap **Get ideas**, optionally type a request ("cheap weekend trips"), then tap **Generate ideas**.
2. Review the suggestions. Tap **+ Add to list** on the ones you want.
3. On any idea, tap **Tips** for a summary, practical tips, best time, and a budget hint.

**Finish**
1. Tap the circle to mark an idea done. The progress bar updates.

## 5. Information architecture and screens

```
Sign in / Sign up
└── Your lists (dashboard)
    ├── Create list (inline form)
    ├── Join with code
    └── List detail
        ├── Header: name, type, invite code, members, progress, AI status
        ├── Actions: Add idea · Get ideas · Delete list (owner)
        ├── Idea helper panel (AI): request box, suggestion cards
        └── Ideas: filter (All / To do / Done), idea cards
            ├── Done toggle · 👍 vote · 💬 comments · ✨ Tips · Delete
            └── Comments panel
```

## 6. Data model

```
users(id, username UNIQUE NOCASE, display_name, password_hash, created_at)
sessions(token PK, user_id → users, expires_at)
lists(id, name, description, theme, invite_code UNIQUE, owner_id → users, created_at)
list_members(list_id → lists, user_id → users, joined_at)  PK(list_id, user_id)
items(id, list_id → lists, title, location, category, target_date, notes,
      done, completed_at, created_by → users, created_at)
votes(item_id → items, user_id → users)                    PK(item_id, user_id)
comments(id, item_id → items, user_id → users, body, created_at)
```

Deleting a list cascades to its members, items, votes, and comments. Categories are `travel | food | outdoors | culture | event | other`. List themes are `travel | events | mixed`.

## 7. API (summary)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Create account, returns token |
| POST | `/api/auth/login` | Sign in, returns token |
| POST | `/api/auth/logout` | Revoke current token |
| GET | `/api/me` | Current user |
| GET | `/api/lists` | Lists the user belongs to, with progress counts |
| POST | `/api/lists` | Create list |
| POST | `/api/lists/join` | Join by invite code |
| GET | `/api/lists/:id` | List detail: members, ideas, comments |
| DELETE | `/api/lists/:id` | Delete list (owner) |
| POST | `/api/lists/:id/items` | Add idea |
| PATCH | `/api/items/:id` | Edit fields or toggle done |
| DELETE | `/api/items/:id` | Delete idea (creator or owner) |
| POST | `/api/items/:id/vote` | Toggle vote |
| POST | `/api/items/:id/comments` | Add comment |
| GET | `/api/ai/status` | Ollama reachable, model installed |
| POST | `/api/lists/:id/ai/suggestions` | Generate ideas (not saved until the user adds them) |
| POST | `/api/items/:id/ai/tips` | Generate tips for one idea |

Authentication is `Authorization: Bearer <token>`. Non-members receive `404` rather than `403` for lists and ideas, so list IDs cannot be probed.

## 8. AI design (Ollama)

- **Runtime:** Ollama on the user's machine or a lab server. Default model `llama3.2`, configurable with `OLLAMA_MODEL`. Endpoint configurable with `OLLAMA_URL`.
- **Client:** plain `fetch` against `/api/generate` with `format: "json"` and `stream: false`. No SDK, no API key.
- **Contract:** every prompt asks for a fixed JSON shape. The server validates and clamps the output: maximum 8 suggestions, titles trimmed to 120 characters, unknown categories replaced with `other`, blank entries dropped.
- **Human in the loop:** suggestions are never saved automatically. A person has to tap **Add to list**.
- **Honesty:** the UI labels all AI output as AI-generated and tells users to verify prices and opening times.
- **Failure states:** the app works fully without AI. Offline Ollama gives a 503 with a plain message, and the status pill shows "AI offline". A missing model shows the exact `ollama pull` command.
- **Privacy:** list data is sent only to the configured Ollama host, never to a third-party API.

Quick check that Ollama is ready:

```bash
ollama serve            # in one terminal
ollama pull llama3.2    # once
```

## 9. Design system

**Tone:** warm, adventurous, uncluttered. Think travel journal rather than project tracker.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--brand` | `#0f766e` (teal) | `#2dd4bf` | Primary buttons, progress, active states |
| `--accent` | `#f59e0b` (amber) | `#fbbf24` | AI features (warm, "magic" feel) |
| `--bg` | `#f6f3ec` (sand) | `#0f1d1c` | Page background |
| `--ink` | `#15302f` | `#e7f1ef` | Body text |
| `--danger` | `#b42318` | `#f97066` | Delete actions |

- **Type:** system UI stack for speed and native feel. Headings 1.35 to 1.6rem, body 16px.
- **Components:** card, pill button, chip (category and theme), progress bar, toast, empty state.
- **Layout:** single column up to 960px. Cards reflow to one column under 560px. No horizontal scroll.
- **Accessibility:** visible focus rings, `aria-live` regions for toasts and results, `aria-pressed` on votes, reduced-motion support, and at least 4.5:1 text contrast in both themes.
- **Iconography:** emoji for categories and actions. They need no assets, and the meaning stays clear in text labels.

## 10. Security and privacy

- Passwords: scrypt with a random per-user salt. Never stored or logged in plaintext.
- Sessions: 32-byte random tokens, 30-day expiry, revoked on logout.
- Authorisation: every list and idea route checks membership server-side. The frontend hides buttons, but the server is the real gate.
- Input: length caps on every field, JSON-only bodies capped at 100 KB, strict date format, text escaped in the UI.
- Static files: path traversal blocked and covered by a test.
- Known gaps (documented, not hidden): sign-in is throttled per username only, tokens stored in `localStorage` (acceptable for an MVP, move to httpOnly cookies later), and no HTTPS in the dev server. Put it behind a reverse proxy with TLS for any real use.

## 11. Mapping to the final presentation guidelines

The guidelines require four sections in a 15-minute talk, 10 to 20 slides, and every member presenting. The table shows where each requirement is answered, both in this document and in the app.

| Guideline section | What the group must cover | Where it lives |
|---|---|---|
| **1. Project Overview** | What it is, the problem, goals, key features, visuals | §1, §3, screenshots from the running MVP |
| **2. Marketing Strategy** | Target market, value proposition, customer segments, how you reach customers, commercialisation plan, competitive advantage | §2 segments; add the rest in the Marketing section below |
| **3. Financial Strategy** | Development cost estimate, pricing strategy, revenue model, ROI, feasibility, simple numbers or visuals | Framework below; numbers to be filled in by the team |
| **Conclusion** | Summary, takeaways, why it matters, future improvements, a strong closing message | §3.2 roadmap |

### 11.1 Marketing strategy: draft for the team to complete

- **Target market:** friend groups planning shared trips or events (ages 20 to 35 as a starting hypothesis). *Validate with a short survey.*
- **Value proposition:** "Turn group-chat wish lists into one shared plan, with AI ideas that fit your crew."
- **Customer segments:** (1) trip planners, (2) event-goers and festival groups, (3) couples and families planning bucket lists.
- **How we reach customers:** campus groups and student unions, travel-influencer communities, referral via invite codes (every shared code is a free acquisition channel).
- **Commercialisation plan:** open-source core that is free to use forever, with AI running on the user's own Ollama, so there are no token subscriptions. Revenue comes from paid features that cost real money to run or add real value (see §11.3).
- **Competitive advantage:** collaboration built in (votes, comments, invite codes), and AI that runs locally through Ollama, so private group data never leaves the group's own hardware.

### 11.3 Business model: free core, paid features

**Positioning:** a free, open-source travel bucket list that uses an open-source LLM (Ollama) instead of a paid cloud model. Users never buy tokens and their data stays local. Competitors that rely on large hosted LLMs charge for every AI query, so our core AI is free by design.

| Free (open-source core) | Paid (what we charge for) | Why it costs money or adds value |
|---|---|---|
| Accounts, shared lists, invite codes, votes, comments | Hosted sync and backups | Servers, storage, uptime |
| AI ideas and tips via the user's own Ollama | Managed AI endpoint for users without a GPU | We run and pay for the hardware |
| Sample trip data | Live flight and hotel search | Provider API calls cost money per request |
| Shared lists with up to 5 members each | Larger groups: unlimited members per list (the paid membership tier) | Collaboration is the paid lever; enforced in `server/app.js` (`freeMemberLimit`, 402 when full) |
| Basic progress tracking | Itinerary builder, budget splitting, calendar export | Advanced planning features |
| Self-hosting from source | Priority support and a hosted team plan | Support time |

**Membership is the financial model.** Collaboration is what groups pay for, so the member cap is the main upgrade trigger. Free lists hold 5 people. Larger trip groups, such as wedding parties or festival crews, need a paid membership. Billing and plan storage are not built yet. The cap is enforced today.

**Licensing decision for the team:** choose the open-source licence before publishing. MIT allows commercial forks to compete with the paid service. AGPL requires hosted forks to share their changes, which protects the paid features better. This choice should be made deliberately and stated on the slide.

**Honest constraint:** live flight and hotel data comes from third-party APIs that charge per request, and Airbnb has no public search API. Live data therefore has to be part of the paid tier, and the free tier uses sample data. Any slide claiming free live travel search would be wrong.

### 11.2 Financial strategy: framework for the team to fill in

These are placeholders so the group can show its reasoning. Replace every number with a source or an explicit assumption.

| Item | Assumption to set | Source or reasoning |
|---|---|---|
| Development cost | Hours × team size × rate, or hosting plus tools | Track actual hours from the sprint |
| Hosting | e.g. one small VM plus backups | Provider pricing page |
| Pricing | Free core; paid plan at a monthly price (set per §11.3) | Competitor pricing, survey answers |
| Revenue model | Subscription per group, plus live-data add-on | Conversion assumption × users |
| ROI | (Revenue − cost) ÷ cost over 12 months | Show the formula and the inputs |
| Feasibility | Can the team build and run this on the timeline and budget? | Link to the MVP scope in §3.1 |

Use one simple chart (for example a break-even chart) and state each assumption on the slide.

## 12. Slide plan (15 minutes, 13 slides)

| # | Slide | Presenter | Time |
|---|---|---|---|
| 1 | Title and team | Lead | 0:30 |
| 2 | The problem: group plans die in chats | Presenter A | 0:45 |
| 3 | What BucketQuest does (one screenshot) | Presenter A | 1:00 |
| 4 | Key features and goals | Presenter A | 1:00 |
| 5 | Target market and value proposition | Presenter B | 1:00 |
| 6 | Segments, channels, commercialisation | Presenter B | 1:00 |
| 7 | Competitive advantage | Presenter B | 0:45 |
| 8 | Development cost and pricing | Presenter C | 1:00 |
| 9 | Revenue model and ROI chart | Presenter C | 1:00 |
| 10 | Feasibility and risks | Presenter C | 0:45 |
| 11 | Live demo or recorded walkthrough | Presenter D | 2:00 |
| 12 | Conclusion and key takeaways | Presenter D | 0:45 |
| 13 | Future improvements and close | Lead | 0:30 |

Timing: about 13 minutes of content plus 2 minutes of buffer. Each presenter gets roughly 3 minutes, and the section lead runs the time. Practise with a timer and keep transitions tight.

**Delivery and design rules from the guidelines:** clean slides, bullet points, no paragraphs, one visual per slide, consistent fonts and colours (reuse the teal and amber tokens from §9), and readable text sizes.

## 13. Team roles (suggested)

| Role | Responsibility | Presents |
|---|---|---|
| Lead / product | Scope, timing, final slide | Slides 1, 13 |
| Marketing owner | Market, segments, competition | Slides 5 to 7 |
| Finance owner | Costs, pricing, ROI | Slides 8 to 10 |
| Engineering owner | MVP, demo, technical risks | Slides 11 to 12 |

Adjust for your group size. Every member must present, and everyone should contribute equally, so share a slide or two across the team.

## 14. Running the MVP

See `README.md`. In short: Node 22.13 or newer, `npm start`, open `http://localhost:3000`, and optionally run Ollama for the AI features.
