# MediStock — Deployment & Operations

## Environment Variables (`.env.example`)

| Variable | Required | Default (Dev/Test) | Description |
|---|---|---|---|
| `NODE_ENV` | No | `development` | `development`, `test`, or `production` |
| `PORT` | No | `3000` | HTTP server listen port |
| `MONGODB_URI` | Prod: Yes | Embedded memory replica set | MongoDB replica-set connection string |
| `SESSION_SECRET` | Prod: Yes | Ephemeral dev secret | HMAC signing key for Bearer session tokens |
| `CORS_ORIGIN` | No | `*` (dev) / strict in prod | Comma-separated allowed frontend origins |
| `LOG_LEVEL` | No | `info` | `debug`, `info`, `warn`, `error` |
| `SEED_DEMO_DATA` | No | `true` in dev | Seeds pilot Pune dataset when DB is empty |
| `APP_URL` | No | `http://localhost:3000` | Public application URL |
| `GEMINI_API_KEY` | No | — | Optional AI Studio runtime variable |

## Build & Run Commands

- **Install:** `npm install`
- **Development (Express + Vite HMR):** `npm run dev`
- **Typecheck:** `npm run lint`
- **Test suite:** `npm test`
- **Production build:** `npm run build`
- **Production start:** `NODE_ENV=production npm start`

## Health & Monitoring

- `GET /api/health` (and `/api/v1/health`): verifies API process + MongoDB connection readiness (`200 OK` when ready, `503` if DB disconnected).
- Structured JSON logs include `timestamp`, `level`, `correlationId`, `method`, `path`, `status`, `latencyMs`, and opaque `tenantId`/`actorId` (no secrets, passwords, tokens, or Rx content).
- Outbox worker runs inside the backend runtime (or separate worker entrypoint) with lease locking (`30s` sweep interval) for hold expiry and async alert/event jobs.

## Render Deployment Settings

- **Build Command:** `npm install && npm run build`
- **Start Command:** `npm start` (or `npm run dev`)
- **Required Environment Variables in Render Dashboard:**
  - `NODE_ENV=production`
  - `MONGODB_URI=<your MongoDB Atlas replica-set URI>` (recommended for persistence; if omitted, falls back to an ephemeral embedded `MongoMemoryReplSet` with a startup warning unless `REQUIRE_MONGODB_URI=true`)
  - `SESSION_SECRET=<32+ byte random secret>` (recommended; if omitted, an ephemeral secret is generated per process with a warning)
  - `CORS_ORIGIN=https://<your-service>.onrender.com`
