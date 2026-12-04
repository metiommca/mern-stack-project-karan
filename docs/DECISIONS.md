# MediStock — Architecture Decision Log

## DEC-001
- **Decision:** Keep backend source in `server/` (with `server.ts` entrypoint) organized into modular layers (`config`, `constants`, `models`, `repositories`, `services`, `controllers`, `routes`, `middlewares`, `validators`, `jobs`, `utils`) rather than moving to `/backend`.
- **Why:** The existing repository boots Vite + Express from root `package.json` via `tsx server.ts`. Section 18 permits adapting to an existing backend structure instead of restructuring unnecessarily.
- **Alternatives considered:** Moving everything into `/backend` with a separate `package.json`.
- **Impact:** Preserves `npm run dev`, `npm run build`, and `npm run start` single-process dev/prod ergonomics while enforcing clean layered architecture.
- **Date:** 2026-12-04

## DEC-002
- **Decision:** Use MongoDB via Mongoose with replica-set ACID transactions (`ClientSession.withTransaction`), and fall back to an embedded `mongodb-memory-server` replica set in `development`/`test` when `MONGODB_URI` is unset.
- **Why:** PRD and Architecture PDF mandate MongoDB replica-set transactions, while local dev environments without a system `mongod` service must still boot and pass full integration/concurrency tests.
- **Alternatives considered:** Failing fast without `MONGODB_URI`, or keeping `.data/medistock.json`.
- **Impact:** Production uses external MongoDB replica set via `MONGODB_URI`; local dev & CI tests exercise real MongoDB queries, indexes, and transactions with zero manual setup.
- **Date:** 2026-12-04

## DEC-003
- **Decision:** Mount the modular API router at both `/api` and `/api/v1`, and format error responses as `{ success: false, message, error, code, errors, correlationId }`.
- **Why:** Existing frontend (`src/lib/api.ts`) calls `/api/*` and reads `data.error`, whereas the backend standard recommends `/api/v1/*` and `{ success: false, message, code, errors }`.
- **Alternatives considered:** Changing all frontend calls to `/api/v1/*` and modifying `src/lib/api.ts`.
- **Impact:** Full backward compatibility with the existing untouched frontend plus standard `/api/v1` contract support.
- **Date:** 2026-12-04

## DEC-004
- **Decision:** Use HMAC-SHA256 signed Bearer tokens backed by a MongoDB `sessions` collection (with TTL and `tokenHash` lookup).
- **Why:** Preserves `Authorization: Bearer <token>` compatibility with `src/lib/api.ts` while ensuring stateless API replicas can validate signatures, revoke sessions on logout/staff-disable/password-reset, and reflect live role/tenant changes.
- **Alternatives considered:** Pure stateless JWT without revocation store, or `HttpOnly` cookie-only refresh flow (which would require rewriting frontend auth).
- **Impact:** Satisfies FR-AUTH-02/06 revocation guarantees and stateless scaling without breaking frontend auth.
- **Date:** 2026-12-04

## DEC-005
- **Decision:** Implement durable outbox/worker jobs via a MongoDB `outbox_jobs` collection with lease claiming, bounded retries, and dead-job tracking (instead of adding Redis).
- **Why:** Architecture PDF ADR-06 explicitly specifies MongoDB transactional outbox and leased jobs initially, avoiding Redis dependency at pilot scale.
- **Alternatives considered:** `node-cron` / `setInterval` only without persistence, or BullMQ + Redis.
- **Impact:** Hold-expiry and async event processing survive restarts and avoid duplicate execution across workers.
- **Date:** 2026-12-04

## DEC-006
- **Decision:** Use Node built-in `crypto.scryptSync` + `crypto.timingSafeEqual` for passwords, `zod` for request validation, `helmet` + `cors` for HTTP hardening, and `vitest` + `supertest` for automated testing.
- **Why:** Minimizes dependency bloat while guaranteeing strong cryptographic hashing, declarative schema validation, security headers, and fast TypeScript test execution.
- **Alternatives considered:** `bcryptjs`, `joi`/`express-validator`, `jest`.
- **Impact:** Small, maintainable dependency footprint aligned with Section 26.
- **Date:** 2026-12-04

## DEC-007
- **Decision:** Preserve existing P1 endpoints already wired into the UI (`POST /store/expenses`, expense/margin summary in `GET /store/reports`) alongside P0 MVP scope.
- **Why:** The existing AI Studio frontend already consumes `/api/store/expenses` and `netOperatingEstimateInr` in `StoreReportsStaffAlertsView.tsx`.
- **Alternatives considered:** Removing P1 endpoints and breaking the frontend reports tab.
- **Impact:** All existing UI tabs continue functioning cleanly.
- **Date:** 2026-12-04

## DEC-008
- **Decision:** Separate production deployments while keeping root repository layout: Vercel builds/serves React SPA (`dist/` + `vercel.json`), Render builds/runs API-only Node bundle (`dist-server/server.mjs` via `esbuild`) without Vite or static `index.html`, and production requires `MONGODB_URI` (Atlas) + `SESSION_SECRET` with embedded `MongoMemoryReplSet` disabled.
- **Why:** Prevents Render from serving frontend HTML, stops `npm run dev` usage in production, enforces persistent MongoDB Atlas storage, and fixes Vercel `/api/*` 404s via `VITE_API_URL` + `vercel.json` proxy rewrites.
- **Alternatives considered:** Moving files into separate `/frontend` and `/backend` packages.
- **Impact:** Zero broken imports; independent Vercel & Render deploys from repo root `.`.
- **Date:** 2026-12-04
