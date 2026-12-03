export type UserRole =
  | 'store_owner'
  | 'pharmacist'
  | 'counter_staff'
  | 'patient'
  | 'wholesaler'
  | 'admin';

export type PartnerStatus = 'pending' | 'verified' | 'rejected' | 'suspended';
export type PartnerType = 'store' | 'wholesaler';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  tenantId: string | null; // Store or Wholesaler org ID; null for patient/admin
  passwordHash: string;
  passwordSalt: string;
  isActive: boolean;
  rxAuthorized: boolean; // True only for verified qualified pharmacists
  registrationNumber?: string; // e.g. MMC/PCI registration for pharmacists
  notificationPrefs: {
    lowStock: boolean;
    nearExpiry: boolean;
    reservations: boolean;
    procurement: boolean;
  };
  createdAt: string;
}

export interface Organization {
  id: string;
  type: PartnerType;
  name: string;
  city: string;
  area: string;
  address: string;
  drugLicenseNumber: string;
  status: PartnerStatus;
  documentName?: string;
  documentVerified?: boolean;
  rejectionReason?: string;
  licenseStatus: 'unpaid' | 'paid' | 'waived';
  licenseAmountInr: number;
  licensePaymentRef?: string;
  lowStockThresholdDefault: number;
  nearExpiryDaysDefault: number;
  reservationHoldMinutes: number;
  createdAt: string;
  updatedAt: string;
}

export type RestrictionPolicy = 'OTC' | 'RX_REQUIRED' | 'UNDER_REVIEW';

export interface MedicineMaster {
  id: string;
  tenantId: string;
  sku: string;
  barcode: string;
  name: string;
  genericName: string;
  strength: string;
  form: 'Tablet' | 'Capsule' | 'Syrup' | 'Injection' | 'Inhaler' | 'Ointment';
  packSize: string; // e.g. "10 caps / strip"
  baseUnit: string; // e.g. "strip"
  mrpInr: number;
  gstPercent: number;
  restriction: RestrictionPolicy;
  minStockThreshold: number;
  isActive: boolean;
  updatedAt: string;
}

export type BatchStatus = 'eligible' | 'near_expiry' | 'quarantined' | 'expired' | 'depleted';

export interface BatchStock {
  id: string;
  tenantId: string;
  medicineId: string;
  lotNumber: string;
  expiryDate: string; // YYYY-MM-DD
  physicalQty: number;
  heldQty: number;
  quarantinedQty: number;
  unitCostInr: number;
  quarantineReason?: string;
  status: BatchStatus;
  receivedAt: string;
  updatedAt: string;
}

export type MovementType =
  | 'OPENING'
  | 'RECEIPT'
  | 'SALE'
  | 'RESERVATION_HOLD'
  | 'RESERVATION_RELEASE'
  | 'REVERSAL_QUARANTINE'
  | 'ADJUSTMENT'
  | 'QUARANTINE'
  | 'RELEASE';

export interface StockMovement {
  id: string;
  tenantId: string;
  medicineId: string;
  medicineName: string;
  batchId: string;
  lotNumber: string;
  type: MovementType;
  delta: number;
  physicalAfter: number;
  referenceId: string;
  reason: string;
  actorId: string;
  actorName: string;
  createdAt: string;
}

export interface WholesaleOffer {
  id: string;
  wholesalerId: string;
  wholesalerName: string;
  medicineName: string;
  genericName: string;
  strength: string;
  packSize: string;
  unitPriceInr: number;
  availableQty: number;
  validUntil: string; // YYYY-MM-DD
  status: 'active' | 'expired' | 'draft';
  updatedAt: string;
}

export type PoStatus =
  | 'draft'
  | 'submitted'
  | 'acknowledged'
  | 'change_proposed'
  | 'dispatched'
  | 'partially_received'
  | 'received'
  | 'rejected'
  | 'cancelled';

export interface PoLine {
  id: string;
  offerId?: string;
  medicineId?: string;
  medicineName: string;
  packSize: string;
  orderedQty: number;
  proposedQty?: number;
  quotedUnitPriceInr: number;
  proposedUnitPriceInr?: number;
  dispatchedQty: number;
  dispatchedLot?: string;
  dispatchedExpiry?: string;
  receivedQty: number;
  rejectedQty: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  buyerTenantId: string;
  buyerName: string;
  buyerArea: string;
  supplierTenantId: string;
  supplierName: string;
  status: PoStatus;
  lines: PoLine[];
  quotedTotalInr: number;
  changeNote?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaleLine {
  medicineId: string;
  medicineName: string;
  batchId: string;
  lotNumber: string;
  expiryDate: string;
  qty: number;
  unitPriceInr: number;
  unitCostInr: number;
  gstPercent: number;
  lineTotalInr: number;
  rxRequired: boolean;
}

export interface SaleInvoice {
  id: string;
  invoiceNumber: string;
  tenantId: string;
  storeName: string;
  storeAddress: string;
  drugLicenseNumber: string;
  idempotencyKey: string;
  lines: SaleLine[];
  subtotalInr: number;
  gstIncludedInr: number;
  totalInr: number;
  paymentMethod: 'UPI' | 'Cash' | 'Card';
  status: 'committed' | 'partially_reversed' | 'reversed';
  reversalReason?: string;
  reversedAt?: string;
  reversedByName?: string;
  reservationId?: string;
  rxVerificationId?: string;
  rxApprovedByName?: string;
  staffId: string;
  staffName: string;
  createdAt: string;
}

export type ReservationStatus =
  | 'requested'
  | 'awaiting_rx'
  | 'confirmed'
  | 'collected'
  | 'rejected'
  | 'cancelled'
  | 'expired';

export interface ReservationItem {
  medicineId: string;
  medicineName: string;
  strength: string;
  packSize: string;
  qty: number;
  rxRequired: boolean;
  allocatedBatchId?: string;
  allocatedLot?: string;
  unitPriceInr: number;
}

export interface PrescriptionSubmission {
  id: string;
  reservationId: string;
  tenantId: string;
  patientId: string;
  patientName: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  scanStatus: 'clean' | 'pending' | 'blocked';
  doctorSummary: string;
  fileContentPreview: string; // Safe structured preview or base64 data URL for uploaded image
  status: 'pending' | 'approved' | 'rejected' | 'clarification_requested';
  permittedQty?: number;
  decisionReason?: string;
  reviewerId?: string;
  reviewerName?: string;
  reviewerRegNo?: string;
  reviewedAt?: string;
  uploadedAt: string;
}

export interface Reservation {
  id: string;
  refCode: string;
  tenantId: string;
  storeName: string;
  storeArea: string;
  storeAddress: string;
  patientId: string;
  patientName: string;
  items: ReservationItem[];
  status: ReservationStatus;
  rxRequired: boolean;
  prescriptionId?: string;
  holdExpiresAt?: string;
  rejectionReason?: string;
  invoiceId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicket {
  id: string;
  ticketCode: string;
  creatorId: string;
  creatorName: string;
  creatorRole: UserRole;
  tenantId: string | null;
  category: string;
  referenceId: string;
  summary: string;
  status: 'open' | 'assigned' | 'resolved' | 'escalated';
  assignedTo?: string;
  resolutionNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AlertNotification {
  id: string;
  tenantId: string | null;
  userId?: string;
  severity: 'info' | 'warning' | 'error';
  category: 'near_expiry' | 'low_stock' | 'po_dispatch' | 'rx_pending' | 'reservation' | 'system';
  title: string;
  detail: string;
  referenceId?: string;
  read: boolean;
  createdAt: string;
}

export interface OperatingExpense {
  id: string;
  tenantId: string;
  category: string;
  description: string;
  amountInr: number;
  date: string;
  status: 'recorded' | 'cancelled';
  actorName: string;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  correlationId: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'system';
  tenantId: string | null;
  family:
    | 'identity_access'
    | 'partner_eligibility'
    | 'stock_movement'
    | 'sale_reversal'
    | 'prescription'
    | 'procurement'
    | 'reservation'
    | 'license_finance'
    | 'data_config';
  action: string;
  entityType: string;
  entityId: string;
  summary: string; // Masked for sensitive Rx/patient payloads
  outcome: 'success' | 'denied' | 'failed';
  reason?: string;
}

export interface PublicAvailabilityResult {
  storeId: string;
  storeName: string;
  area: string;
  address: string;
  medicineId: string;
  medicineName: string;
  genericName: string;
  strength: string;
  form: string;
  packSize: string;
  mrpInr: number;
  rxRequired: boolean;
  availabilityBand: 'Available' | 'Limited' | 'Unavailable';
  updatedAt: string;
  stale: boolean;
}
