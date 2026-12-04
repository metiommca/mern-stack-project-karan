# MediStock — Backend Requirements

Derived from [MediStock_PRD_cd986043.pdf](file:///c:/Project_work/MERN_stack/public/assets/aistudio/MediStock_PRD_cd986043.pdf) and existing frontend expectations.

| ID | Description | Source | Priority | Backend Impact | Status |
|---|---|---|---|---|---|
| REQ-001 | Register and authenticate users via verified email/phone and scrypt-hashed password; generic login error; session created only after auth | FR-AUTH-01 | High (P0) | Auth routes/service + `User` & `Session` models | Completed |
| REQ-002 | Role-based portal routing, logout session invalidation, single-use expiring password reset without identifier enumeration | FR-AUTH-02 | High (P0) | Auth middleware, `ResetToken` model, `/auth/logout`, `/auth/recover`, `/auth/reset` | Completed |
| REQ-003 | Owners/wholesalers submit org & drug license evidence; pending/rejected/suspended orgs cannot transact | FR-AUTH-03 | High (P0) | `Organization` model, `/onboarding/submit`, verified-org guard | Completed |
| REQ-004 | Store owner invites/revokes store staff (`pharmacist`, `counter_staff`) and grants Rx authority | FR-AUTH-04 | High (P0) | `/store/staff/invite`, `/store/staff/:id`, session revocation | Completed |
| REQ-005 | Users manage own profile and notification preferences | FR-AUTH-05 | High (P0) | `/auth/me`, `/auth/profile` | Completed |
| REQ-006 | Enforce session expiry, mandatory Admin 2FA/MFA, and rate limiting on auth/upload/search | FR-AUTH-06, NFR-08 | High (P0) | `MfaChallenge` model, `/auth/mfa`, rate limiter middleware | Completed |
| REQ-007 | Owner views one-time store license status; admin records unique payment reference | FR-AUTH-07 | High (P0) | `Organization` license fields, `/admin/licenses/record` | Completed |
| REQ-008 | Owner maintains store medicine master (name, strength, form, pack, SKU, barcode, MRP, restriction flag) with duplicate check | FR-INV-01 | High (P0) | `MedicineMaster` model, `/store/medicines` | Completed |
| REQ-009 | Owner previews and commits opening/bulk batch stock; rejects invalid dates, expired lots, negative qty, duplicates | FR-INV-02 | High (P0) | `BatchStock` model, `/store/batches/import-preview`, `/import-commit` | Completed |
| REQ-010 | Search medicines by name, SKU, or barcode | FR-INV-03 | High (P0) | Inventory query + indexes | Completed |
| REQ-011 | Track physical, held, quarantined, and available stock per batch atomically; prevent negative stock under concurrency | FR-INV-04, NFR-05 | High (P0) | MongoDB transactions + conditional atomic updates | Completed |
| REQ-012 | Allocate eligible stock in FEFO order; exclude expired/quarantined/held units | FR-INV-05 | High (P0) | FEFO sorting & batch allocation service | Completed |
| REQ-013 | Generate and resolve low-stock and near-expiry alerts | FR-INV-06 | High (P0) | `AlertNotification` model + alert check in transactions | Completed |
| REQ-014 | Record physical count corrections and quarantine/release; block releasing expired batches | FR-INV-07 | High (P0) | `/store/batches/:id/adjust` + `StockMovement` ledger | Completed |
| REQ-015 | View searchable stock movement ledger scoped to store | FR-INV-08 | High (P0) | `StockMovement` repository + `/store/batches` | Completed |
| REQ-016 | Build and commit POS sale atomically with idempotency key, counter payment method, FEFO deduction, and Rx gate | FR-SALE-01..03 | High (P0) | `SaleInvoice` model, `/store/pos/commit`, tx lookup by key | Completed |
| REQ-017 | View sales history and immutable invoice detail; retry print/query without duplicate sale | FR-SALE-04..05 | High (P0) | `/store/invoices`, `/store/invoices/:id` | Completed |
| REQ-018 | Owner records compensating sale reversal; returned stock quarantined by default | FR-SALE-06 | High (P0) | `/store/invoices/:id/reverse` | Completed |
| REQ-019 | Owner records operating expenses with category/date/amount (P1 already exposed in frontend) | FR-SALE-08, FR-RPT-03 | Medium (P1) | `OperatingExpense` model, `/store/expenses` | Completed |
| REQ-020 | Compare verified wholesaler active offers; draft, approve/submit, accept change, or cancel PO | FR-PO-01..04 | High (P0) | `WholesaleOffer` & `PurchaseOrder` models, `/store/procurement/*` | Completed |
| REQ-021 | Verify received PO batches/expiry/cost and post stock + cost ledger atomically; block excess/expired receipts | FR-PO-05..07 | High (P0) | `/store/procurement/orders/:id/receive` | Completed |
| REQ-022 | Patient searches verified city stores by medicine/area with public allowlisted availability bands (`Available`/`Limited`/`Unavailable`) and freshness | FR-PAT-01..02 | High (P0) | `/public/availability` projection | Completed |
| REQ-023 | Patient creates/views/cancels pickup reservation; OTC holds atomically; system expires stale 2h holds via outbox/worker | FR-PAT-03..04 | High (P0) | `Reservation` model, `/patient/reservations*`, expiry worker | Completed |
| REQ-024 | Patient uploads private Rx metadata/file (type/size/scan validated); authorized pharmacist only reviews and approves/rejects/clarifies | FR-RX-01..03 | High (P0) | `PrescriptionSubmission` model, `/store/rx-queue*` | Completed |
| REQ-025 | Wholesaler manages own offers, responds to submitted POs, and dispatches with lot/expiry (no store stock credit) | FR-WHO-01..04 | High (P0) | `/wholesaler/*` routes & participant scoping | Completed |
| REQ-026 | Admin verifies/rejects/suspends partners, manages support tickets, views scoped audit logs (Rx content masked) | FR-ADM-01..04 | High (P0) | `/admin/*` routes, `AuditEvent` & `SupportTicket` models | Completed |
| REQ-027 | In-app alerts and scoped support tickets across roles | FR-NOT-01, FR-PAT-05 | High (P0) | `/alerts*`, `/tickets` | Completed |
| REQ-028 | Rule-based reorder suggestions and reconciled sales/margin/expense reports | FR-REC-01, FR-RPT-01..03 | High (P0/P1) | `/store/dashboard`, `/store/reports` | Completed |
| REQ-029 | Append-only audit events with correlation ID, actor, tenant, entity, outcome, and masked sensitive data | NFR-09, Sec 18 | High (P0) | `AuditEvent` repository + audit middleware | Completed |
| REQ-030 | ASSUMPTION: Support both `/api` and `/api/v1` base paths and include `error` alongside `message` in error JSON for existing React frontend compatibility | Frontend (`src/lib/api.ts`) | High (P0) | Express router mounting + error formatter | Completed |
