# MediStock — Pharmacy Inventory, Procurement & Reservation Platform

City-scale (Pune pilot) MERN web application connecting medical store owners, authorized pharmacists, counter staff, patients, wholesalers, and platform administrators.

## Tech Stack

- **Backend:** Node.js 22, Express 4, TypeScript, Mongoose (MongoDB replica set), Zod validation, Helmet, CORS
- **Frontend:** React 19, Vite, Tailwind CSS v4
- **Testing:** Vitest, Supertest, `mongodb-memory-server`

## Prerequisites

- Node.js >= 20
- MongoDB replica set URI (`MONGODB_URI`) for production, or run locally with the built-in embedded MongoDB replica set fallback in development/test.

## Installation & Environment Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure secrets (`SESSION_SECRET`, `MONGODB_URI`, `CORS_ORIGIN`) for staging/production.

## Running Locally

- **Development (Express API + Vite HMR):**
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
- **Production Build & Start:**
  ```bash
  npm run build
  NODE_ENV=production npm start
  ```

## Project Structure

- `server.ts` — Runtime entrypoint (DB connect, seed bootstrap, outbox worker, Express + Vite/static)
- `server/` — Modular monolith (`config/`, `constants/`, `models/`, `repositories/`, `services/`, `controllers/`, `routes/`, `middlewares/`, `validators/`, `integrations/`, `jobs/`, `utils/`, `seed/`, `app.ts`)
- `src/` — React frontend portals
- `tests/` — `unit/` and `integration/` suites
- `docs/` — Persistent architecture, requirements, API contract, database, security, validation, and operational docs

## API & Architecture Documentation

See [docs/API_CONTRACT.md](file:///c:/Project_work/MERN_stack/docs/API_CONTRACT.md), [docs/ARCHITECTURE.md](file:///c:/Project_work/MERN_stack/docs/ARCHITECTURE.md), [docs/DATABASE.md](file:///c:/Project_work/MERN_stack/docs/DATABASE.md), and [docs/DEPLOYMENT.md](file:///c:/Project_work/MERN_stack/docs/DEPLOYMENT.md).
