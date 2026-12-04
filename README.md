# MediStock — Pharmacy Inventory, Procurement & Reservation Platform

City-scale (Pune pilot) MERN web application connecting medical store owners, authorized pharmacists, counter staff, patients, wholesalers, and platform administrators.

## Tech Stack

- **Backend:** Node.js 22, Express 4, TypeScript, Mongoose (MongoDB Atlas), Zod validation, Helmet, CORS
- **Frontend:** React 19, Vite, Tailwind CSS v4
- **Testing:** Vitest, Supertest, `mongodb-memory-server` (dev/test only)

## Prerequisites

- Node.js >= 20
- MongoDB Atlas replica-set URI (`MONGODB_URI`) for production (local development/tests automatically use embedded `MongoMemoryReplSet` when `MONGODB_URI` is unset).

## Installation & Environment Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your secrets for local/production use. Never commit `.env`.

## Running Locally

- **Development (Express API + Vite HMR on port 3000):**
  ```bash
  npm run dev
  ```
- **Typecheck:**
  ```bash
  npm run lint
  ```
- **Tests (Unit + Integration + Concurrency):**
  ```bash
  npm test
  ```

## Production Build & Deployment

- **Frontend (Vercel):**
  - Root directory: `.`
  - Build command: `npm run build` (`dist/`)
  - `vercel.json` handles SPA routing and `/api/*` proxy rewrites to Render.
  - Set `VITE_API_URL=https://mern-stack-project-karan-1.onrender.com`
- **Backend (Render, API-only):**
  - Root directory: `.`
  - Build command: `npm install && npm run build:server`
  - Start command: `npm start` (`node dist-server/server.mjs`)
  - Set `NODE_ENV=production`, `MONGODB_URI`, `SESSION_SECRET`, `CORS_ORIGIN=https://mern-stack-project-karan.vercel.app`

## Project Structure

- `server.ts` — Backend runtime entrypoint (Atlas connect, idempotent seed, outbox worker, Express API; Vite middleware in dev only)
- `server/` — Modular backend (`config/`, `constants/`, `models/`, `repositories/`, `services/`, `controllers/`, `routes/`, `middlewares/`, `validators/`, `integrations/`, `jobs/`, `utils/`, `seed/`, `app.ts`)
- `src/` — React frontend portals (`src/lib/api.ts` centralizes `VITE_API_URL`)
- `vercel.json` — Vercel SPA fallback + `/api/*` proxy rewrite
- `tests/` — `unit/` and `integration/` suites
- `docs/` — Persistent architecture, requirements, API contract, database, security, validation, and deployment docs
