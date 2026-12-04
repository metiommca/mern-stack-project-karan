# MediStock — Architecture

Derived from [MediStock_SaaS_Architecture_48dad4b3.pdf](file:///c:/Project_work/MERN_stack/public/assets/aistudio/MediStock_SaaS_Architecture_48dad4b3.pdf).

## System Context (Modular Monolith)

- **Frontend:** React 19 + Vite SPA (4 role-scoped portals: Store, Patient, Wholesaler, Platform Admin + Public City Discovery).
- **Public Edge / Security Middleware:** Trust proxy, Helmet security headers, CORS, JSON body size limits (`2mb`), correlation ID injection, sliding-window rate limiting on auth/upload/search.
- **Backend Runtime (Node.js + Express):** Stateless API layer in `server/` mounted at `/api` and `/api/v1`.
  - **Core Transactions:** Inventory, POS Billing, Invoices & Reversals, Procurement & Verified Receipt.
  - **Patient & Partner:** Public Availability Projection, Reservations & Holds, Pharmacist Rx Review, Wholesaler Offers/Dispatch.
  - **Platform Control:** Identity/Auth/MFA, Partner Onboarding, One-Time License Ledger, Support Tickets, Append-Only Audit.
  - **Intelligence:** Reconciled Sales/Margin/Expense Reports, Rule-Based Reorder Suggestions (P1 ML forecasting deferred).
- **Database:** Shared MongoDB replica set (`Mongoose`) with explicit `tenantId` isolation and multi-document ACID transactions (`ClientSession.withTransaction`).
- **Private Storage Integration:** Allowlisted document validation (`.pdf`, `.png`, `.jpg`, `.jpeg`, <= 10 MB), malware-screen status check, private scoped metadata storage.
- **Outbox / Background Jobs:** Durable `outbox_jobs` MongoDB collection with lease-based claiming, bounded retries, dead-letter status, and periodic 2-hour reservation hold expiry sweeper.
- **External Integrations:** Email/SMS recovery & notification adapter (pilot log/outbox stub), PDF/print data via committed invoice endpoints.

## Request & Data Flow

```text
React Portal
   ↓  (HTTPS REST / Bearer Token)
Express Edge Middlewares (Helmet, CORS, CorrelationId, RateLimit)
   ↓
Router (/api/* and /api/v1/*)
   ↓
Auth & RBAC / Verified-Org / Zod Validation Middleware
   ↓
Controller (HTTP parsing, status codes, safe DTO response)
   ↓
Service (Business rules, FEFO, idempotency, state machines, MongoDB transaction boundary)
   ↓
Policy-Enforcing Repository (Server-derived tenantId / participant scoping)
   ↓
Mongoose Models → MongoDB Replica Set (+ Outbox Jobs & Append-Only Audit)
```

## Multi-Tenant Isolation Rules

1. **Never trust client-supplied `tenantId`, `userId`, or `role`** on protected endpoints; derive exclusively from verified `Session` + active `User`.
2. **Store-owned collections** (`medicines`, `batches`, `stock_movements`, `sale_invoices`, `expenses`) require `tenantId` in every query, update, and compound unique index.
3. **Cross-party collections** enforce explicit participant policies:
   - `purchase_orders`: `buyerTenantId` (store) + `supplierTenantId` (wholesaler).
   - `reservations` / `prescriptions`: `tenantId` (store) + `patientId` (global patient).
4. **Public discovery projection** (`/public/availability`) exposes only verified active stores, medicine attributes, MRP, availability band (`Available`/`Limited`/`Unavailable`), and freshness — never unit cost, exact batch counts, or patient data.
