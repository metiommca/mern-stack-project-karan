# PROJECT MEMORY

## Current State
- **Status:** Frontend (Vercel) and Backend (Render API-only) cleanly separated and verified. All 22 unit & integration tests, `tsc --noEmit`, `vite build`, and `esbuild` backend bundle (`dist-server/server.mjs`) pass.
- **Module:** Production deployment split & MongoDB Atlas enforcement complete.
- **Phase:** Phase 1 — Ready to push and redeploy to Render + Vercel.

## Completed
- `/docs` context system + `MEMORY.md` + `README.md` + `.env.example` + `vercel.json`.
- API-only production runtime (`server.ts`, `server/app.ts`, `npm run build:server` -> `npm start` running `node dist-server/server.mjs`); returns `"MediStock Backend API is Running"` on `GET /` in production with zero React/Vite serving.
- Production strict checks (`server/config/env.ts`, `server/config/database.ts`): requires `MONGODB_URI` (Atlas) and `SESSION_SECRET`; disables `MongoMemoryReplSet` in `NODE_ENV=production`.
- Centralized frontend API client (`src/lib/api.ts`) using `VITE_API_URL` (`https://mern-stack-project-karan-1.onrender.com` in prod), duplicate `/api` prefix stripping, `vercel.json` SPA + `/api/*` rewrite, and CORS allowlist for `https://mern-stack-project-karan.vercel.app`.
- 22/22 Vitest unit & Supertest/MongoDB replica-set integration tests passing across all 6 roles.

## In Progress
- None (ready for user to push to GitHub and ensure `MONGODB_URI` + `SESSION_SECRET` are set in Render).

## Important Decisions
- Root repo layout preserved for both Vercel (`.`) and Render (`.`) with `build:server` + `start` scripts (DEC-008).
- Production fails fast if `MONGODB_URI` or `SESSION_SECRET` is missing; embedded `MongoMemoryReplSet` runs in `development`/`test` only.

## Important Constraints
- Do not overwrite existing production Atlas data during seeding (`seedDatabaseIfEmpty` checks users/orgs/medicines counts).
- Never commit `.env` files.

## Known Issues
- None in code; Render requires `MONGODB_URI` and `SESSION_SECRET` configured in Dashboard Environment Variables.

## Next Actions
- Push branch to GitHub, update Render Build/Start commands & env vars, and verify Vercel + Render live endpoints.

## Important Files
- `vercel.json` — Vercel SPA fallback + `/api/*` rewrite to Render.
- `src/lib/api.ts` — Centralized `API_BASE_URL` + `buildApiUrl` + `apiRequest`.
- `server.ts` & `server/app.ts` — API-only prod server, dark root status page, CORS, `/api/health`.
- `server/config/env.ts` & `server/config/database.ts` — Strict Atlas/secret validation in production.
- `package.json` — `build` (Vercel), `build:server` & `start` (Render).
