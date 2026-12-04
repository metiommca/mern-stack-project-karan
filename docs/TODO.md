# MediStock — Backend TODO

- [x] Inspect PRD, Architecture PDF, existing prototype backend, and React frontend
- [x] Create `/docs` persistent AI context system
- [ ] Install production & test dependencies (`mongoose`, `helmet`, `cors`, `zod`, `mongodb-memory-server`, `vitest`, `supertest`)
- [ ] Implement config (`env`, `database`, `logger`), constants, utils, and Mongoose models
- [ ] Implement middlewares (correlationId, rateLimit, auth/RBAC, verifiedOrg, validate, errorHandler)
- [ ] Implement repositories & seed bootstrapper for Pune pilot dataset
- [ ] Implement domain services & controllers/routes (Auth/Onboarding, Store Inventory, POS/Invoices, Procurement, Patient/Rx, Wholesaler, Admin, Alerts/Tickets)
- [ ] Implement durable MongoDB Outbox worker & hold-expiry job
- [ ] Write unit and integration tests (Auth, FEFO/POS concurrency, Procurement, Patient/Rx, Admin/Outbox)
- [ ] Run full test suite, typecheck (`npm run lint`), production build (`npm run build`), and update `API_CONTRACT.md`, `CHANGELOG.md`, `README.md`
