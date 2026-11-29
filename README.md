# LeadScout

**LeadScout** is an AI lead-finding agent built for Indian freelancers and agencies. Enter a query in Hinglish or English (for example, *"Jaipur ke gyms jinki website kharab hai"*), choose your service (`Website`, `SEO`, `Video editing`, or `Social media`), and LeadScout discovers local businesses on Google Maps, audits their websites, calculates a deterministic 0–100 opportunity score, explains why in 2–3 lines, and drafts personalised Hinglish and English WhatsApp messages for you to review and send manually.

---

## Architecture

```
Browser (React 19 + Vite + Tailwind v4)
  ├── Home / Search ──▶ POST /api/leadscout/search { query, service, senderProfile }
  ├── Live Timeline ◀── GET  /api/leadscout/search/:id/stream (SSE + polling fallback)
  ├── Results / CSV ──▶ POST /api/leadscout/message (tone/language regeneration)
  └── History & Statuses (localStorage: leadscout:v1:*)

Express Server (server.ts -> server/leadscout/*)
  ├── parseQuery.ts       Deterministic Hinglish regex + Gemini JSON fallback
  ├── findLeads.ts        Scrapingdog Google Maps + 24h cache + Indian mobile normalization
  ├── websiteAnalyzer.ts  Scrapingdog /scrape audit (HTTPS, mobile, forms, booking, socials)
  ├── score.ts            Deterministic 0–100 rubric + batched Gemini explanations
  ├── message.ts          Batched Gemini <60-word Hinglish/English WhatsApp pitches
  └── searchJobs.ts       In-memory job runner + SSE event stream
```

---

## Environment Setup

Copy `.env.example` to `.env` (or configure secrets in your hosting environment):

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_NAME` | `LeadScout` | Application display name |
| `SCRAPINGDOG_API_KEY` | *(required for live data)* | Google Maps search & website HTML audit |
| `GEMINI_API_KEY` | *(optional)* | Hinglish query parsing, batched explanations & WhatsApp drafts |
| `MAX_LEADS` | `20` | Maximum businesses returned per search |
| `ANALYZE_TOP_N` | `10` | Maximum business websites audited per search |
| `DEMO_MODE` | `false` | Set `true` to force 12 realistic Jaipur demo leads (0 credits) |

Run locally:

```bash
npm install
npm run dev
```

Build and typecheck:

```bash
npm run lint
npm run build
```

---

## Credit Usage per Live Search

| Step | Credits | Caching |
| --- | --- | --- |
| Google Maps business search | 5 credits | Cached 24h by city + locality + category (0 credits on repeat) |
| Website audit (`/scrape`, `dynamic=false`) | 1 credit per site (up to `ANALYZE_TOP_N`) | Cached 24h by URL (0 credits on repeat) |
| Reopening saved searches in History | 0 credits | Stored in `localStorage` |

Total live search cost: **~15 Scrapingdog credits** (or **0 credits** in `DEMO_MODE=true` / cache hit).

---

## Limitations & Safety

- **No auto-sending**: LeadScout never sends messages automatically. Every WhatsApp draft opens in `wa.me` or copies to your clipboard only after you review it.
- **Public business data only**: Only public Google Maps listings and public business websites are inspected.
- **Landlines**: Landline numbers (`0141...`) are preserved for display, while `wa.me` buttons are only shown for valid 10-digit Indian mobile numbers (`91[6-9]XXXXXXXXX`).
- **Response time note**: Measured site response time includes the Scrapingdog proxy hop and is labeled *"approx. response time"*.

---

## AI Tools Used

- **Google Gemini (`@google/genai`, `gemini-4-hydrogen`)**: Server-side structured JSON parsing for Hinglish queries, batched opportunity explanations grounded in audited facts, and batched Hinglish/English WhatsApp message drafting with deterministic fallbacks.
- **AI coding assistance**: Used during hackathon development to build and integrate the LeadScout module.

---

## LeadScout Module (Add-Only Integration Guide)

### Module Layout & Public Endpoints
- **Types**: `src/types/leadscout.ts`
- **Backend (`server/leadscout/`)**: `parseQuery.ts`, `findLeads.ts`, `phone.ts`, `demoData.ts`, `analyzeWebsites.ts`, `scoreLeads.ts`, `messageWriter.ts`, `jobStore.ts`, `routes.ts`
- **Frontend (`src/leadscout/`)**: `LeadScoutApp.tsx`, `AgentTimelineView.tsx`, `LeadCard.tsx`, `api.ts`, `storage.ts`, `csvExport.ts`, `leadscout.css`
- **Public API routes (no login required, IP rate-limited)**:
  - `POST /api/leadscout/parse` — Hinglish/English query parsing
  - `POST /api/leadscout/find` — Google Maps lead discovery + Indian phone normalization
  - `POST /api/leadscout/analyze` — Top-`ANALYZE_TOP_N` website audits (concurrency 3, URL-cached)
  - `POST /api/leadscout/score` & `GET /api/leadscout/scoring-rules` — Deterministic 0–100 scoring + rules table
  - `POST /api/leadscout/messages` — Batched Hinglish/English outreach drafts (`short`, `friendly`, `formal`, `<60` words)
  - `POST /api/leadscout/search`, `GET /api/leadscout/search/:id/stream` (SSE + replay), `GET /api/leadscout/search/:id` (polling fallback)

### Optional Environment Variables (`.env.example`)
- `MAX_LEADS=20` — Maximum Google Maps leads returned per search (`1–50`).
- `ANALYZE_TOP_N=10` — Maximum business websites audited per search (`1–25`).
- `DEMO_MODE=false` — Set to `true` (or omit `SCRAPINGDOG_API_KEY` / `GOOGLE_MAPS_SEARCH_API`) to serve realistic Indian demo leads with a visible **Demo data** badge at 0 credits.

### Credit & Reliability Matrix
| Operation | Upstream API | Credits | Cache & Resilience |
| --- | --- | --- | --- |
| Query parsing | Deterministic regex + optional Gemini JSON | 0 Scrapingdog credits | Deterministic fallback if Gemini key missing/unavailable; 15s timeout |
| Maps discovery | Scrapingdog `/google_maps` | 5 credits / query | 24h cache (`0` credits repeat), 30s timeout, single retry on `202`, `401/403/429` error mapping |
| Website audit | Scrapingdog `/scrape?dynamic=false` | 1 credit / URL (up to `ANALYZE_TOP_N`) | 24h URL cache (`0` credits repeat), 20s timeout, single retry on `202`, lowers confidence only |
| Score & pitches | Single rubric + optional batched Gemini | 0 Scrapingdog credits | Deterministic score + template fallbacks; 25s Gemini timeout |
| History reopen | Browser `localStorage` | 0 credits | Reopens saved leads & `New/Contacted/Replied` statuses locally |

### AI Tools Used Disclosure
- **Runtime AI**: `@google/genai` (`gemini-4-hydrogen`) runs strictly server-side for optional Hinglish query parsing, grounded 2–3 line score explanations, and `<60`-word outreach drafts, falling back cleanly to deterministic parsing and templates when unconfigured.
- **Development AI**: Google AI Studio coding assistance was used to implement, test, and document this add-only LeadScout module.
