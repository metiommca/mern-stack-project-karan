# MediStock — Deployment & Operations

## Split Production Architecture

- **Frontend (Vercel):** `https://mern-stack-project-karan.vercel.app`
  - Root directory: `.`
  - Build command: `npm run build`
  - Output directory: `dist`
  - SPA routing & `/api/*` rewrite: [vercel.json](file:///c:/Project_work/MERN_stack/vercel.json)
- **Backend (Render):** `https://mern-stack-project-karan-1.onrender.com`
  - Root directory: `.`
  - Build command: `npm install && npm run build:server`
  - Start command: `npm start`
  - Health check path: `/api/health`
  - Serves API-only (`GET /` returns `"MediStock Backend API is Running"`, never serves React `index.html`).
- **Database:** MongoDB Atlas (`MONGODB_URI` required in production; embedded fallback disabled in production).

## Environment Variables (`.env.example`)

| Variable | Target | Required | Description |
|---|---|---|---|
| `NODE_ENV` | Render | Yes | `production` |
| `PORT` | Render | Auto | Provided by Render (`3000` default locally) |
| `MONGODB_URI` | Render | Yes (Prod) | MongoDB Atlas replica-set connection string |
| `SESSION_SECRET` | Render | Yes (Prod) | 32+ byte random HMAC signing secret |
| `CORS_ORIGIN` | Render | Recommended | `https://mern-stack-project-karan.vercel.app` (also allowed by default in prod) |
| `LOG_LEVEL` | Render | No | `info` (default) |
| `SEED_DEMO_DATA` | Render | No | `true` (idempotent; only seeds if DB has zero users/orgs/medicines) |
| `VITE_API_URL` | Vercel | Recommended | `https://mern-stack-project-karan-1.onrender.com` |

## Build & Run Commands

- **Install:** `npm install`
- **Local Development (Express + Vite HMR):** `npm run dev`
- **Typecheck:** `npm run lint`
- **Test suite:** `npm test`
- **Frontend Production Build:** `npm run build`
- **Backend Production Build:** `npm run build:server`
- **Backend Production Start:** `npm start` (`node dist-server/server.mjs`)
