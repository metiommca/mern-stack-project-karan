# MediStock — Backend TODO

- [x] Inspect PRD, Architecture PDF, existing prototype backend, and React frontend
- [x] Create `/docs` persistent AI context system and `MEMORY.md`
- [x] Install production & test dependencies (`mongoose`, `helmet`, `cors`, `zod`, `mongodb-memory-server`, `vitest`, `supertest`)
- [x] Implement config (`env`, `database`, `logger`), constants, utils, and Mongoose models
- [x] Implement middlewares (correlationId, rateLimit, auth/RBAC, verifiedOrg, rxAuthorized, validate, errorHandler)
- [x] Implement repositories & seed bootstrapper for Pune pilot dataset
- [x] Implement domain services, controllers & routes (Auth/Onboarding, Store Inventory, POS/Invoices, Procurement, Patient/Rx, Wholesaler, Admin, Alerts/Tickets)
- [x] Implement durable MongoDB Outbox worker & hold-expiry job
- [x] Write unit and integration tests (Auth, FEFO/POS concurrency, Procurement, Patient/Rx, Admin/Outbox)
- [x] Fix production startup on Render when `SESSION_SECRET` is omitted and document Render environment setup
- [x] Run full test suite (`npm test`), typecheck (`npm run lint`), and production build (`npm run build`)
- [ ] Configure `MONGODB_URI` & `SESSION_SECRET` in Render Dashboard Environment Variables for live deployment
