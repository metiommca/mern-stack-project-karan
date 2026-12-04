# MediStock — Testing Strategy

## Test Runner & Harness

- **Framework:** `vitest` + `supertest` against the Express app (`createApp`) connected to an isolated `mongodb-memory-server` replica set.
- **Run command:** `npm test`

## Prioritized Test Coverage

1. **Unit Tests (`tests/unit/`):**
   - Password hashing/verification (`scrypt` + timing-safe comparison).
   - Batch status & available quantity calculation (`eligible`, `near_expiry`, `quarantined`, `expired`, `depleted`).
   - Zod validator schemas and error normalization.
2. **Authentication & Authorization (`tests/integration/auth.test.ts`):**
   - Login success, generic error on bad credentials, rate limiting (429).
   - Admin MFA enforcement (cannot access `/admin/*` without MFA completion).
   - Registration (`patient`, `store_owner`, `wholesaler`), duplicate email/phone rejection (409).
   - Non-enumerating `/auth/recover` + single-use `/auth/reset` + session revocation on logout & staff disable.
   - Cross-role & cross-tenant isolation negative tests (403/404).
   - Pharmacist `rxAuthorized` gate (store owner without `rxAuthorized` denied Rx queue).
3. **Inventory, FEFO & Concurrency (`tests/integration/inventory_pos.test.ts`):**
   - Bulk import preview validation (expired, duplicate, negative qty rejected) & commit.
   - Expiry release guardrail (cannot release expired batch from quarantine).
   - POS FEFO deduction (earliest valid expiry consumed first).
   - Idempotent POS retry (same `idempotencyKey` returns original invoice with zero extra stock deduction).
   - Concurrent POS commits racing for last units (one succeeds, second gets 409 conflict, zero negative stock).
   - Compensating invoice reversal quarantines returned stock.
4. **Procurement & Patient Reservations (`tests/integration/procurement_patient.test.ts`):**
   - Unverified wholesaler blocked; PO dispatch does NOT add store stock; verified receipt increments stock once and blocks excess/expired receipts.
   - Public availability projection excludes unverified stores and hides cost/exact qty.
   - OTC reservation creates atomic hold; expired hold sweeper/outbox worker releases held stock once; Rx reservation requires pharmacist approval before hold creation.
5. **Admin & Outbox Worker (`tests/integration/admin_outbox.test.ts`):**
   - Partner verify/suspend, duplicate license payment ref rejection, support ticket resolution, audit logging, and outbox lease retry/dedupe.
