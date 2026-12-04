# PROJECT MEMORY

## Current State
- **Status:** Production-ready modular MERN backend complete in `server/`. All 19 unit & integration tests, `tsc --noEmit`, `vite build`, and live production smoke test pass.
- **Module:** Complete (all MVP + existing P1 frontend modules implemented & verified).
- **Phase:** Phase 1 — MVP / Controlled Pilot ready for Render deployment with MongoDB Atlas URI.

## Completed
- `/docs` context system + `MEMORY.md` + `README.md` + `.env.example`.
- Modular backend in `server/` (`config`, `constants`, `models`, `repositories`, `services`, `controllers`, `routes`, `middlewares`, `validators`, `integrations`, `jobs`, `utils`, `seed`, `app.ts`, `server.ts`).
- 19/19 Vitest unit + Supertest/MongoDB replica-set integration tests passing.
- Render startup fix: `env.ts` generates ephemeral `SESSION_SECRET` with warning when unset; `database.ts` falls back to embedded `MongoMemoryReplSet` with warning when `MONGODB_URI` is unset (unless `REQUIRE_MONGODB_URI=true`); `server.ts` binds HTTP port immediately so cloud health probes succeed.

## In Progress
- None (awaiting user setting `MONGODB_URI` and `SESSION_SECRET` in Render Dashboard).

## Important Decisions
- Backend stays in `server/` with `server.ts` entrypoint (DEC-001).
- Mongoose uses `MONGODB_URI` or `MongoMemoryReplSet` in dev/test (DEC-002).
- Routes mounted at both `/api` and `/api/v1`; errors return `{ success: false, message, error, code, errors, correlationId }` (DEC-003).
- HMAC-SHA256 Bearer tokens backed by MongoDB `sessions` collection (DEC-004).
- Durable MongoDB `outbox_jobs` collection with lease claiming & retries (DEC-005).

## Important Constraints
- Keep existing React frontend (`src/`) untouched.
- Enforce no negative stock, hard expiry gate, pharmacist `rxAuthorized` separation, and verified-receipt-only stock addition.

## Known Issues
- Render deployment requires `MONGODB_URI` (e.g. MongoDB Atlas) and `SESSION_SECRET` set in Render Dashboard Environment Variables.

## Next Actions
- Push latest changes to GitHub and configure `MONGODB_URI` + `SESSION_SECRET` in Render.

## Important Files
- `server.ts` & `server/app.ts` — App bootstrap & middleware pipeline.
- `server/config/env.ts` & `server/config/database.ts` — Env validation, Mongoose connection, replica-set `withDbTransaction`.
- `server/models/index.ts` — 19 Mongoose schemas & indexes.
- `server/routes/index.ts` — Full `/api` + `/api/v1` route table.
- `server/services/*` — Transactional business logic & tenant isolation.
- `server/jobs/outboxWorker.ts` — Hold-expiry sweeper & durable outbox processor.
