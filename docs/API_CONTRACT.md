# MediStock — API Contract

All endpoints are mounted at `/api/*` (for existing React frontend compatibility) and mirrored at `/api/v1/*`.
Errors conform to [ERROR_HANDLING.md](file:///c:/Project_work/MERN_stack/docs/ERROR_HANDLING.md).

## 1. Health & Public Discovery

### `GET /api/health`
- **Auth:** Public
- **Response (`200`):** `{ ok: true, db: "connected", serverTime: ISO8601 }`

### `GET /api/public/availability?q=&area=`
- **Auth:** Public
- **Response (`200`):** `{ city: "Pune", areas: string[], verifiedStoreCount: number, verifiedWholesalerCount: number, results: PublicAvailabilityResult[] }`
- **Rules:** Only `verified` active stores; excludes internal unit costs, exact batch qty, and patient identities.

## 2. Authentication & Onboarding

### `POST /api/auth/login`
- **Auth:** Public (Rate limited)
- **Request:** `{ identifier, password }`
- **Response (`200`):** `{ mfaRequired: false, token, user, organization }` OR (for `admin`) `{ mfaRequired: true, challengeId, deliveryHint, previewOtp }`
- **Errors:** `400` validation, `401` generic invalid credentials, `429` rate limit.

### `POST /api/auth/mfa`
- **Auth:** Public (Rate limited)
- **Request:** `{ challengeId, code }`
- **Response (`200`):** `{ token, user, organization: null }`

### `POST /api/auth/register`
- **Auth:** Public (Rate limited)
- **Request:** `{ name, email, phone, password, accountType: "patient"|"store_owner"|"wholesaler", orgName?, area?, address?, drugLicenseNumber?, documentName? }`
- **Response (`201`):** `{ token, user, organization }`
- **Errors:** `409` duplicate email/phone, `400` validation.

### `POST /api/auth/logout`
- **Auth:** Bearer token
- **Response (`200`):** `{ ok: true }`

### `POST /api/auth/recover` & `POST /api/auth/reset`
- **Auth:** Public (Rate limited)
- **Recover Request:** `{ identifier }` → `200` generic non-enumerating message.
- **Reset Request:** `{ token, newPassword }` → `200 { ok: true, message }` (`400` invalid/expired/used token).

### `GET /api/auth/me` & `PATCH /api/auth/profile`
- **Auth:** Bearer token
- **GET Response (`200`):** `{ user, organization, unreadAlerts }`
- **PATCH Request:** `{ name?, phone?, notificationPrefs? }` → `200 { user }`

### `POST /api/onboarding/submit`
- **Auth:** Bearer (`store_owner`, `wholesaler`)
- **Request:** `{ type?, name, area, address?, drugLicenseNumber, documentName, fileSizeBytes? }`
- **Validation:** `.pdf/.png/.jpg/.jpeg`, max 10 MB.
- **Response (`200`):** `{ organization }` (status set to `pending`).

## 3. Store Inventory, POS & Reports

### `GET /api/store/dashboard`
- **Auth:** Bearer (`store_owner`, `pharmacist`, `counter_staff`)
- **Response (`200`):** `{ organization, kpis, alerts, reservations, reorderSuggestions, dispatchedPOs }`

### `GET /api/store/medicines`
- **Auth:** Bearer (`store_owner`, `pharmacist`, `counter_staff`)
- **Response (`200`):** `{ medicines }`

### `POST /api/store/medicines` & `PATCH /api/store/medicines/:id`
- **Auth:** Bearer (`store_owner`, verified org)
- **Response:** `201 { medicine }` / `200 { medicine }` (`409` duplicate SKU/barcode).

### `GET /api/store/batches`
- **Auth:** Bearer (`store_owner`, `pharmacist`, `counter_staff`)
- **Response (`200`):** `{ batches, movements }` (FEFO sorted).

### `POST /api/store/batches/import-preview` & `POST /api/store/batches/import-commit`
- **Auth:** Bearer (`store_owner`; commit requires verified org)
- **Preview Response (`200`):** `{ validCount, rejectedCount, rows }`
- **Commit Response (`201`):** `{ committedCount }`

### `POST /api/store/batches/:id/adjust`
- **Auth:** Bearer (`store_owner`, verified org)
- **Request:** `{ action: "quarantine"|"release"|"count_adjust", reason, physicalQty? }`
- **Response (`200`):** `{ batch }` (`400`/`422` expired release or hold conflict).

### `POST /api/store/pos/commit`
- **Auth:** Bearer (`store_owner`, `pharmacist`, `counter_staff`, verified org)
- **Request:** `{ idempotencyKey, paymentMethod: "UPI"|"Cash"|"Card", reservationId?, rxApprovedNote?, items: [{ medicineId, qty }] }`
- **Response (`201`):** `{ invoice }` (retries with same `idempotencyKey` return existing invoice).
- **Errors:** `409` insufficient FEFO stock / reservation state, `403` Rx verification or `UNDER_REVIEW` block.

### `GET /api/store/invoices`, `GET /api/store/invoices/:id`, `GET /api/store/invoices/by-key/:key`
- **Auth:** Bearer (`store_owner`, `pharmacist`, `counter_staff`)
- **Response (`200`):** `{ invoices }` / `{ invoice }` (supports failure recovery lookup by `idempotencyKey`).

### `POST /api/store/invoices/:id/reverse`
- **Auth:** Bearer (`store_owner`, verified org)
- **Request:** `{ reason }` → `200 { invoice }` (quarantines returned stock).

### `GET /api/store/rx-queue` & `POST /api/store/rx-queue/:rxId/decide`
- **Auth:** Bearer (`rxAuthorized === true`; decide also requires `store_owner`\|`pharmacist` & verified org)
- **Decide Request:** `{ decision: "approve"|"reject"|"clarify", permittedQty?, reason? }`
- **Response (`200`):** `{ reservation, prescription }`

### `GET /api/store/procurement`
- **Auth:** Bearer (`store_owner`, `pharmacist`)
- **Response (`200`):** `{ offers, purchaseOrders }`

### `POST /api/store/procurement/orders`, `/:id/submit`, `/:id/accept-change`, `/:id/cancel`, `/:id/receive`
- **Auth:** Bearer (`store_owner`, verified org)
- **Receive Request:** `{ lines: [{ lineId, acceptedQty, rejectedQty?, lotNumber?, expiryDate?, unitCostInr? }] }`
- **Response:** `{ purchaseOrder }` (only `receive` adds store stock).

### `GET /api/store/reports`, `POST /api/store/expenses`, `POST /api/store/staff/invite`, `PATCH /api/store/staff/:id`
- **GET `/store/reports`:** `store_owner`, `pharmacist` → `{ summary, expenses, staff }`
- **POST `/store/expenses`:** `store_owner` (verified org) → `201 { expense }`
- **POST `/store/staff/invite`:** `store_owner` (verified org) → `201 { staffMember }`
- **PATCH `/store/staff/:id`:** `store_owner` (verified org) → `200 { staffMember }`

## 4. Patient, Wholesaler, Admin & Shared

### Patient (`patient`)
- `GET /api/patient/reservations` → `200 { reservations }`
- `POST /api/patient/reservations` → `201 { reservation }` (rate limited; Rx upload validated)
- `POST /api/patient/reservations/:id/cancel` → `200 { reservation }`

### Wholesaler (`wholesaler`)
- `GET /api/wholesaler/dashboard` → `200 { organization, orders, offers }`
- `POST /api/wholesaler/offers` (verified org) → `201 { offer }`
- `POST /api/wholesaler/orders/:id/respond` (verified org) → `200 { purchaseOrder }` (`acknowledge`\|`reject`\|`propose_change`)
- `POST /api/wholesaler/orders/:id/dispatch` (verified org) → `200 { purchaseOrder }` (no store stock credit)

### Platform Admin (`admin`, MFA required)
- `GET /api/admin/overview?family=` → `200 { stats, organizations, tickets, auditLogs }`
- `POST /api/admin/partners/:id/decide` → `200 { organization }`
- `POST /api/admin/licenses/record` → `200 { organization }` (`409` duplicate payment ref)
- `PATCH /api/admin/tickets/:id` → `200 { ticket }`
- `PATCH /api/admin/users/:id` → `200 { user }` (manage status/role; self-elevation blocked)

### Shared (`requireAuth()`)
- `GET /api/alerts` → `200 { alerts, tickets }`
- `POST /api/alerts/:id/read` → `200 { ok: true }`
- `POST /api/tickets` → `201 { ticket }`
