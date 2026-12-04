# PROJECT MEMORY

## Current State
- **Status:** Modular MERN backend implemented in `server/` (`server.ts` entrypoint); TypeScript lint (`tsc --noEmit`), Vite frontend build (`npm run build`), and 8 unit tests pass.
- **Module:** Final integration test verification against embedded MongoDB 6.0.15 replica set + live server smoke check.
- **Phase:** Phase 1 — MVP / Controlled Pilot (P0 + existing frontend P1 expenses/margin).

## Completed
- `/docs` context system (`CONTEXT.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `API_CONTRACT.md`, `DATABASE.md`, `DECISIONS.md`, `BUSINESS_RULES.md`, `SECURITY.md`, `ERROR_HANDLING.md`, `VALIDATION.md`, `TESTING.md`, `DEPLOYMENT.md`, `CHANGELOG.md`, `TODO.md`).
- Core config (`env.ts`, `logger.ts`, `database.ts` with Mongoose + `MongoMemoryReplSet` fallback), constants, crypto/inventory/error utils.
- All 19 Mongoose models + compound tenant/uniqueness indexes (`server/models/index.ts`).
- Middlewares (`correlationId`, `rateLimit`, `auth`/`RBAC`/`requireVerifiedOrg`/`requireRxAuthorized`, `validateBody`/`validateQuery`, `errorHandler`).
- Zod schemas (`server/validators/schemas.ts`) & private file validation/scan integration (`server/integrations/storage.ts`).
- Domain services, controllers, and routes mounted on `/api` & `/api/v1` (`authService`, `publicService`, `storeInventoryService`, `storePosService`, `storeProcurementService`, `storeReportsStaffService`, `rxService`, `patientService`, `wholesalerService`, `adminService`, `alertTicketService`, `outboxService`).
- Lease-based outbox worker (`server/jobs/outboxWorker.ts`) & Pune pilot seed loader (`server/seed/seedData.ts`).
- Unit tests (`tests/unit/utils.test.ts`, `tests/unit/validators.test.ts`).

## In Progress
- Running full MongoDB replica-set integration suite (`tests/integration/*.test.ts`) and live Express server verification.

## Important Decisions
- Backend stays in `server/` (root `package.json` + `server.ts` Vite integration) per DEC-001.
- Mongoose uses `MONGODB_URI` or `MongoMemoryReplSet` (`6.0.15`) in dev/test when `MONGODB_URI` is unset (DEC-002).
- Mounted at both `/api` and `/api/v1`; errors include both `message` and `error` for untouched frontend compatibility (DEC-003).
- HMAC-SHA256 Bearer tokens backed by MongoDB `sessions` collection for stateless scaling + immediate revocation (DEC-004).

## Important Constraints
- Do not modify existing React frontend (`src/`).
- No negative stock, no expired batch sale/release, no stock credit on wholesaler dispatch, `rxAuthorized` required for Rx queue/decision.

## Known Issues
- Embedded MongoDB 6.0.15 binary download (`505 MB`) from `fastdl.mongodb.org` was in progress when previous turn restarted.

## Next Actions
- Ensure MongoDB 6.0.15 binary is cached, run `npm test`, verify live `server.ts` HTTP endpoints, and update `REQUIREMENTS.md`, `TODO.md`, `CHANGELOG.md`, `MEMORY.md`.

## Important Files
- `server.ts` & `server/app.ts` — App bootstrap & middleware pipeline.
- `server/config/database.ts` — Mongoose connection + replica-set `withDbTransaction`.
- `server/models/index.ts` — All Mongoose schemas and indexes.
- `server/routes/index.ts` — Full `/api` + `/api/v1` route table.
- `server/services/*` — Transactional business logic & tenant isolation.
- `server/jobs/outboxWorker.ts` — Hold-expiry sweeper & durable outbox processor.
