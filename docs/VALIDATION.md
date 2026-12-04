# MediStock — Input Validation Rules

All untrusted `req.body`, `req.query`, and `req.params` are validated via **Zod** schemas in `server/validators/` before controllers execute business logic.

## Core Validation Rules

- **Strings:** Trimmed, bounded max lengths (e.g., names <= 120, reasons <= 200, identifiers <= 120).
- **Auth & Users:**
  - `email`: valid email format, lowercased.
  - `phone`: 8–24 chars trimmed.
  - `password` / `newPassword`: minimum 6 characters (matches existing registration form), max 128 characters.
  - `accountType` (registration): enum `['patient', 'store_owner', 'wholesaler']` (cannot self-register as `admin`).
  - `staff role` (invite): enum `['pharmacist', 'counter_staff']`; `pharmacist` requires non-empty `registrationNumber`.
- **Medicine Master:**
  - `sku`: non-empty uppercase <= 40 chars.
  - `mrpInr`: finite number > 0.
  - `minStockThreshold`: integer >= 1.
  - `restriction`: enum `['OTC', 'RX_REQUIRED', 'UNDER_REVIEW']`.
  - `form`: enum `['Tablet', 'Capsule', 'Syrup', 'Injection', 'Inhaler', 'Ointment']`.
- **Batch Stock & Import:**
  - `expiryDate`: strict `YYYY-MM-DD` format; opening import and PO receipt reject `expiryDate <= today`.
  - `qty` / `physicalQty`: integer >= 1 (or >= 0 for `count_adjust`).
  - `unitCostInr`: positive finite number.
- **POS Commit:**
  - `idempotencyKey`: non-empty string <= 64 chars.
  - `paymentMethod`: enum `['UPI', 'Cash', 'Card']`.
  - `items`: non-empty array of `{ medicineId, qty (int >= 1) }`.
- **Procurement & Offers:**
  - `unitPriceInr` > 0, `orderedQty` int >= 1, `availableQty` int >= 0, `validUntil` `YYYY-MM-DD`.
  - Receipt `acceptedQty` / `rejectedQty` int >= 0; cumulative accepted <= ordered.
- **Reservations & Prescriptions:**
  - `qty`: integer 1..20.
  - Prescription / Onboarding documents: filename ending in `.pdf`, `.png`, `.jpg`, or `.jpeg`; `fileSizeBytes <= 10 * 1024 * 1024` (10 MB).
- **Reversals / Rejections / Suspensions / Adjustments:**
  - Mandatory non-empty `reason` string.
