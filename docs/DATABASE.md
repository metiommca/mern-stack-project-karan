# MediStock — Database Design (MongoDB / Mongoose)

Derived from PRD Section 14, Architecture PDF p.2–3, and `src/types.ts`.

## Collections & Core Fields

| Collection | Key Fields & Types | Indexes & Uniqueness | Isolation / Lifecycle |
|---|---|---|---|
| `users` | `id` (string, unique), `name`, `email`, `phone`, `role` (enum), `tenantId` (nullable), `passwordHash`, `passwordSalt`, `isActive`, `rxAuthorized`, `registrationNumber`, `notificationPrefs`, `createdAt` | Unique `email`; unique `id`; index `{ tenantId, role }` | Platform identity; `isActive` revocation |
| `organizations` | `id` (unique `TN-*`/`WH-*`), `type` (`store`\|`wholesaler`), `name`, `city`, `area`, `address`, `drugLicenseNumber`, `status` (`pending`\|`verified`\|`rejected`\|`suspended`), `documentName`, `documentVerified`, `rejectionReason`, `licenseStatus`, `licenseAmountInr`, `licensePaymentRef`, defaults (`lowStockThresholdDefault`, `nearExpiryDaysDefault`, `reservationHoldMinutes`) | Unique `id`; sparse unique `licensePaymentRef`; index `{ type, status, area }` | Partner org; soft status lifecycle |
| `sessions` | `tokenHash` (SHA-256 of Bearer token), `userId`, `role`, `tenantId`, `mfaVerified`, `expiresAt` | Unique `tokenHash`; TTL index on `expiresAt`; index `userId` | Revocable server-side session |
| `mfa_challenges` | `challengeId`, `userId`, `codeHash`, `attempts`, `expiresAt` | Unique `challengeId`; TTL index on `expiresAt` | Admin 2FA (5 min expiry) |
| `reset_tokens` | `tokenHash`, `userId`, `used`, `expiresAt` | Unique `tokenHash`; TTL index on `expiresAt` | Single-use recovery (15 min) |
| `medicines` | `id`, `tenantId`, `sku`, `barcode`, `name`, `genericName`, `strength`, `form`, `packSize`, `baseUnit`, `mrpInr`, `gstPercent`, `restriction` (`OTC`\|`RX_REQUIRED`\|`UNDER_REVIEW`), `minStockThreshold`, `isActive` | Unique `{ tenantId, sku }`; sparse unique `{ tenantId, barcode }`; index `{ tenantId, isActive }` | Store-scoped catalog; `isActive` soft disable |
| `batches` | `id`, `tenantId`, `medicineId`, `lotNumber`, `expiryDate` (`YYYY-MM-DD`), `physicalQty`, `heldQty`, `quarantinedQty`, `unitCostInr`, `quarantineReason`, `status`, `receivedAt` | Unique `{ tenantId, medicineId, lotNumber }`; index `{ tenantId, medicineId, expiryDate }` (FEFO) | Store-scoped; non-negative constraints enforced |
| `stock_movements` | `id`, `tenantId`, `medicineId`, `medicineName`, `batchId`, `lotNumber`, `type`, `delta`, `physicalAfter`, `referenceId`, `reason`, `actorId`, `actorName`, `createdAt` | Index `{ tenantId, createdAt: -1 }`; index `{ tenantId, batchId }` | Append-only immutable ledger |
| `wholesale_offers` | `id`, `wholesalerId`, `wholesalerName`, `medicineName`, `genericName`, `strength`, `packSize`, `unitPriceInr`, `availableQty`, `validUntil`, `status` | Index `{ wholesalerId, status }`; index `{ medicineName, status }` | Wholesaler-scoped offers |
| `purchase_orders` | `id`, `poNumber`, `buyerTenantId`, `buyerName`, `buyerArea`, `supplierTenantId`, `supplierName`, `status`, `lines[]`, `quotedTotalInr`, `changeNote`, `rejectionReason` | Unique `poNumber`; index `{ buyerTenantId, createdAt: -1 }`; index `{ supplierTenantId, status }` | Shared buyer/supplier participant scope |
| `sale_invoices` | `id`, `invoiceNumber`, `tenantId`, `storeName`, `storeAddress`, `drugLicenseNumber`, `idempotencyKey`, `lines[]`, `subtotalInr`, `gstIncludedInr`, `totalInr`, `paymentMethod`, `status`, `reversalReason`, `reversedAt`, `reversedByName`, `reservationId`, `rxVerificationId`, `rxApprovedByName`, `staffId`, `staffName` | Unique `{ tenantId, invoiceNumber }`; unique `{ tenantId, idempotencyKey }`; index `{ tenantId, createdAt: -1 }` | Immutable financial record; compensating reversal only |
| `reservations` | `id`, `refCode`, `tenantId`, `storeName`, `storeArea`, `storeAddress`, `patientId`, `patientName`, `items[]`, `status`, `rxRequired`, `prescriptionId`, `holdExpiresAt`, `rejectionReason`, `invoiceId` | Unique `refCode`; index `{ patientId, createdAt: -1 }`; index `{ tenantId, status }`; index `{ status, holdExpiresAt }` | Shared store + patient scope |
| `prescriptions` | `id`, `reservationId`, `tenantId`, `patientId`, `patientName`, `fileName`, `mimeType`, `fileSizeBytes`, `scanStatus`, `doctorSummary`, `fileContentPreview`, `status`, `permittedQty`, `decisionReason`, `reviewerId`, `reviewerName`, `reviewerRegNo`, `reviewedAt`, `uploadedAt` | Unique `id`; index `{ tenantId, status }`; index `patientId` | Private Rx record; accessible only to patient & `rxAuthorized` store pharmacist |
| `support_tickets` | `id`, `ticketCode`, `creatorId`, `creatorName`, `creatorRole`, `tenantId`, `category`, `referenceId`, `summary`, `status`, `assignedTo`, `resolutionNote` | Unique `ticketCode`; index `{ tenantId, status }`; index `creatorId` | Scoped to creator/org + admin |
| `alerts` | `id`, `tenantId`, `userId`, `severity`, `category`, `title`, `detail`, `referenceId`, `read` | Index `{ tenantId, read, createdAt: -1 }`; index `{ userId, read }` | Scoped notifications |
| `expenses` | `id`, `tenantId`, `category`, `description`, `amountInr`, `date`, `status`, `actorName` | Index `{ tenantId, date: -1 }` | Store-scoped; soft-cancelled (`status`) |
| `audit_events` | `id`, `correlationId`, `timestamp`, `actorId`, `actorName`, `actorRole`, `tenantId`, `family`, `action`, `entityType`, `entityId`, `summary`, `outcome`, `reason` | Index `{ timestamp: -1 }`; index `{ family, timestamp: -1 }`; index `{ tenantId, timestamp: -1 }` | Append-only; sensitive Rx/credential data masked |
| `outbox_jobs` | `id`, `eventType`, `dedupeKey`, `tenantId`, `payload`, `status` (`pending`\|`leased`\|`completed`\|`dead`), `attempts`, `maxAttempts`, `leaseOwner`, `leaseExpiresAt`, `nextRunAt`, `lastError` | Sparse unique `dedupeKey`; index `{ status, nextRunAt }` | Durable outbox/worker queue |
| `counters` | `key` (unique string), `seq` (number) | Unique `key` | Atomic `$inc` sequence generator (`INV`, `PO`, `RSV`, `TKT`, `ADJ`) |

## Soft Deletion & Audit Policy

- Financial records (`sale_invoices`), `stock_movements`, `purchase_orders`, and `audit_events` are **never hard-deleted**.
- Medicines use `isActive: false`; users use `isActive: false`; expenses use `status: 'cancelled'`; partners use `status: 'suspended' | 'rejected'`.
