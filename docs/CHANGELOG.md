# MediStock — Changelog

## [2026-12-04]
- **Added:** `/docs` persistent AI context system, `vercel.json` (SPA routing + `/api/*` proxy to Render), `build:server` (`esbuild` -> `dist-server/server.mjs`) and production `start` (`node dist-server/server.mjs`) scripts.
- **Added:** Modular MERN backend in `server/` with Mongoose replica-set ACID transactions, Zod validation, Helmet/CORS, centralized error handling, lease-based outbox worker, and 22 Vitest/Supertest tests covering all 6 roles.
- **Changed:** Separated production frontend (Vercel) and API-only backend (Render): removed production Vite/static `index.html` serving from Render, added `"MediStock Backend API is Running"` dark root page, enforced `MONGODB_URI` (Atlas) and `SESSION_SECRET` in production without `MongoMemoryReplSet` fallback, configured CORS for `https://mern-stack-project-karan.vercel.app`, and centralized `VITE_API_URL` in `src/lib/api.ts`.
- **Removed:** Obsolete AI Studio prototype monolith files (`server/db.ts`, `server/routes.ts`).
