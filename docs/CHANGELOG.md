# MediStock — Changelog

## [2026-12-04]
- **Added:** `/docs` persistent AI context system (`CONTEXT.md`, `REQUIREMENTS.md`, `ARCHITECTURE.md`, `API_CONTRACT.md`, `DATABASE.md`, `DECISIONS.md`, `BUSINESS_RULES.md`, `SECURITY.md`, `ERROR_HANDLING.md`, `VALIDATION.md`, `TESTING.md`, `DEPLOYMENT.md`, `CHANGELOG.md`, `TODO.md`, `MEMORY.md`).
- **Added:** Modular MERN backend in `server/` (`config/`, `constants/`, `models/`, `repositories/`, `services/`, `controllers/`, `routes/`, `middlewares/`, `validators/`, `integrations/`, `jobs/`, `utils/`, `seed/`, `app.ts`) with Mongoose replica-set ACID transactions, Zod validation, Helmet/CORS, centralized error handling, and lease-based outbox worker.
- **Added:** Unit and integration test suites (`tests/unit/*.test.ts`, `tests/integration/*.test.ts`) covering auth/MFA, RBAC/tenant isolation, FEFO/POS idempotency/concurrency, reversals, procurement verified receipt, patient holds/expiry, and outbox processing.
- **Changed:** Updated `server/config/env.ts`, `server/config/database.ts`, `server/app.ts`, `server.ts`, and `package.json` so Render production deployments bind the HTTP port immediately and fall back cleanly to an ephemeral secret / `MongoMemoryReplSet` with warnings when `SESSION_SECRET` or `MONGODB_URI` are not yet configured.
- **Removed:** Obsolete AI Studio prototype monolith files (`server/db.ts`, `server/routes.ts`).
