import mongoose, { Schema, type Document } from 'mongoose';
import type {
  AlertNotification,
  AuditEvent,
  BatchStock,
  MedicineMaster,
  OperatingExpense,
  Organization,
  PrescriptionSubmission,
  PurchaseOrder,
  Reservation,
  SaleInvoice,
  StockMovement,
  SupportTicket,
  UserRecord,
  WholesaleOffer,
} from '../../src/types';

// 1. User
export interface UserDoc extends UserRecord, Document<string> {
  _id: string;
}

const UserSchema = new Schema<UserDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
    role: {
      type: String,
      required: true,
      enum: ['store_owner', 'pharmacist', 'counter_staff', 'patient', 'wholesaler', 'admin'],
    },
    tenantId: { type: String, default: null, index: true },
    passwordHash: { type: String, required: true },
    passwordSalt: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    rxAuthorized: { type: Boolean, default: false },
    registrationNumber: { type: String },
    notificationPrefs: {
      lowStock: { type: Boolean, default: true },
      nearExpiry: { type: Boolean, default: true },
      reservations: { type: Boolean, default: true },
      procurement: { type: Boolean, default: true },
    },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'users' }
);
UserSchema.index({ tenantId: 1, role: 1 });
UserSchema.index({ phone: 1 });

// 2. Organization (Store / Wholesaler)
export interface OrganizationDoc extends Organization, Document<string> {
  _id: string;
}

const OrganizationSchema = new Schema<OrganizationDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    type: { type: String, required: true, enum: ['store', 'wholesaler'] },
    name: { type: String, required: true, trim: true },
    city: { type: String, required: true, default: 'Pune' },
    area: { type: String, required: true },
    address: { type: String, required: true },
    drugLicenseNumber: { type: String, required: true, trim: true },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'verified', 'rejected', 'suspended'],
      default: 'pending',
    },
    documentName: { type: String },
    documentVerified: { type: Boolean, default: false },
    rejectionReason: { type: String },
    licenseStatus: { type: String, required: true, enum: ['unpaid', 'paid', 'waived'], default: 'unpaid' },
    licenseAmountInr: { type: Number, required: true, default: 4500 },
    licensePaymentRef: { type: String, sparse: true, unique: true },
    lowStockThresholdDefault: { type: Number, default: 25 },
    nearExpiryDaysDefault: { type: Number, default: 30 },
    reservationHoldMinutes: { type: Number, default: 120 },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'organizations' }
);
OrganizationSchema.index({ type: 1, status: 1, area: 1 });

// 3. Session (Revocable server-side sessions)
export interface SessionDoc extends Document {
  tokenHash: string;
  userId: string;
  role: UserRecord['role'];
  tenantId: string | null;
  mfaVerified: boolean;
  expiresAt: Date;
}

const SessionSchema = new Schema<SessionDoc>(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: String, required: true, index: true },
    role: { type: String, required: true },
    tenantId: { type: String, default: null },
    mfaVerified: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { versionKey: false, collection: 'sessions' }
);

// 4. MFA Challenge (Admin second factor)
export interface MfaChallengeDoc extends Document {
  challengeId: string;
  userId: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
}

const MfaChallengeSchema = new Schema<MfaChallengeDoc>(
  {
    challengeId: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { versionKey: false, collection: 'mfa_challenges' }
);

// 5. Reset Token (Single-use credential recovery)
export interface ResetTokenDoc extends Document {
  tokenHash: string;
  userId: string;
  used: boolean;
  expiresAt: Date;
}

const ResetTokenSchema = new Schema<ResetTokenDoc>(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    used: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
  },
  { versionKey: false, collection: 'reset_tokens' }
);

// 6. Medicine Master
export interface MedicineMasterDoc extends MedicineMaster, Document<string> {
  _id: string;
}

const MedicineMasterSchema = new Schema<MedicineMasterDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    tenantId: { type: String, required: true, index: true },
    sku: { type: String, required: true },
    barcode: { type: String, default: '' },
    name: { type: String, required: true },
    genericName: { type: String, required: true },
    strength: { type: String, default: '' },
    form: {
      type: String,
      required: true,
      enum: ['Tablet', 'Capsule', 'Syrup', 'Injection', 'Inhaler', 'Ointment'],
      default: 'Tablet',
    },
    packSize: { type: String, required: true },
    baseUnit: { type: String, required: true, default: 'strip' },
    mrpInr: { type: Number, required: true, min: 0.01 },
    gstPercent: { type: Number, required: true, default: 12 },
    restriction: { type: String, required: true, enum: ['OTC', 'RX_REQUIRED', 'UNDER_REVIEW'] },
    minStockThreshold: { type: Number, required: true, min: 1, default: 25 },
    isActive: { type: Boolean, default: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'medicines' }
);
MedicineMasterSchema.index({ tenantId: 1, sku: 1 }, { unique: true });
MedicineMasterSchema.index(
  { tenantId: 1, barcode: 1 },
  { unique: true, partialFilterExpression: { barcode: { $gt: '' } } }
);
MedicineMasterSchema.index({ tenantId: 1, isActive: 1 });

// 7. Batch Stock
export interface BatchStockDoc extends BatchStock, Document<string> {
  _id: string;
}

const BatchStockSchema = new Schema<BatchStockDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    tenantId: { type: String, required: true },
    medicineId: { type: String, required: true },
    lotNumber: { type: String, required: true },
    expiryDate: { type: String, required: true },
    physicalQty: { type: Number, required: true, min: 0 },
    heldQty: { type: Number, required: true, min: 0, default: 0 },
    quarantinedQty: { type: Number, required: true, min: 0, default: 0 },
    unitCostInr: { type: Number, required: true, min: 0 },
    quarantineReason: { type: String },
    status: {
      type: String,
      required: true,
      enum: ['eligible', 'near_expiry', 'quarantined', 'expired', 'depleted'],
    },
    receivedAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'batches' }
);
BatchStockSchema.index({ tenantId: 1, medicineId: 1, lotNumber: 1 }, { unique: true });
BatchStockSchema.index({ tenantId: 1, medicineId: 1, expiryDate: 1 });

// 8. Stock Movement (Append-only)
export interface StockMovementDoc extends StockMovement, Document<string> {
  _id: string;
}

const StockMovementSchema = new Schema<StockMovementDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    tenantId: { type: String, required: true },
    medicineId: { type: String, required: true },
    medicineName: { type: String, required: true },
    batchId: { type: String, required: true },
    lotNumber: { type: String, required: true },
    type: {
      type: String,
      required: true,
      enum: [
        'OPENING',
        'RECEIPT',
        'SALE',
        'RESERVATION_HOLD',
        'RESERVATION_RELEASE',
        'REVERSAL_QUARANTINE',
        'ADJUSTMENT',
        'QUARANTINE',
        'RELEASE',
      ],
    },
    delta: { type: Number, required: true },
    physicalAfter: { type: Number, required: true, min: 0 },
    referenceId: { type: String, required: true },
    reason: { type: String, required: true },
    actorId: { type: String, required: true },
    actorName: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'stock_movements' }
);
StockMovementSchema.index({ tenantId: 1, createdAt: -1 });
StockMovementSchema.index({ tenantId: 1, batchId: 1 });

// 9. Wholesale Offer
export interface WholesaleOfferDoc extends WholesaleOffer, Document<string> {
  _id: string;
}

const WholesaleOfferSchema = new Schema<WholesaleOfferDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    wholesalerId: { type: String, required: true },
    wholesalerName: { type: String, required: true },
    medicineName: { type: String, required: true },
    genericName: { type: String, required: true },
    strength: { type: String, default: '' },
    packSize: { type: String, required: true },
    unitPriceInr: { type: Number, required: true, min: 0.01 },
    availableQty: { type: Number, required: true, min: 0 },
    validUntil: { type: String, required: true },
    status: { type: String, required: true, enum: ['active', 'expired', 'draft'], default: 'active' },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'wholesale_offers' }
);
WholesaleOfferSchema.index({ wholesalerId: 1, status: 1 });
WholesaleOfferSchema.index({ medicineName: 1, status: 1 });

// 10. Purchase Order
export interface PurchaseOrderDoc extends PurchaseOrder, Document<string> {
  _id: string;
}

const PoLineSchema = new Schema(
  {
    id: { type: String, required: true },
    offerId: { type: String },
    medicineId: { type: String },
    medicineName: { type: String, required: true },
    packSize: { type: String, required: true },
    orderedQty: { type: Number, required: true, min: 1 },
    proposedQty: { type: Number },
    quotedUnitPriceInr: { type: Number, required: true, min: 0.01 },
    proposedUnitPriceInr: { type: Number },
    dispatchedQty: { type: Number, default: 0 },
    dispatchedLot: { type: String },
    dispatchedExpiry: { type: String },
    receivedQty: { type: Number, default: 0 },
    rejectedQty: { type: Number, default: 0 },
  },
  { _id: false }
);

const PurchaseOrderSchema = new Schema<PurchaseOrderDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    poNumber: { type: String, required: true, unique: true },
    buyerTenantId: { type: String, required: true },
    buyerName: { type: String, required: true },
    buyerArea: { type: String, required: true },
    supplierTenantId: { type: String, required: true },
    supplierName: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: [
        'draft',
        'submitted',
        'acknowledged',
        'change_proposed',
        'dispatched',
        'partially_received',
        'received',
        'rejected',
        'cancelled',
      ],
    },
    lines: { type: [PoLineSchema], required: true },
    quotedTotalInr: { type: Number, required: true },
    changeNote: { type: String },
    rejectionReason: { type: String },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'purchase_orders' }
);
PurchaseOrderSchema.index({ buyerTenantId: 1, createdAt: -1 });
PurchaseOrderSchema.index({ supplierTenantId: 1, status: 1 });

// 11. Sale Invoice
export interface SaleInvoiceDoc extends SaleInvoice, Document<string> {
  _id: string;
}

const SaleLineSchema = new Schema(
  {
    medicineId: { type: String, required: true },
    medicineName: { type: String, required: true },
    batchId: { type: String, required: true },
    lotNumber: { type: String, required: true },
    expiryDate: { type: String, required: true },
    qty: { type: Number, required: true, min: 1 },
    unitPriceInr: { type: Number, required: true },
    unitCostInr: { type: Number, required: true },
    gstPercent: { type: Number, required: true },
    lineTotalInr: { type: Number, required: true },
    rxRequired: { type: Boolean, required: true },
  },
  { _id: false }
);

const SaleInvoiceSchema = new Schema<SaleInvoiceDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    invoiceNumber: { type: String, required: true },
    tenantId: { type: String, required: true },
    storeName: { type: String, required: true },
    storeAddress: { type: String, required: true },
    drugLicenseNumber: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    lines: { type: [SaleLineSchema], required: true },
    subtotalInr: { type: Number, required: true },
    gstIncludedInr: { type: Number, required: true },
    totalInr: { type: Number, required: true },
    paymentMethod: { type: String, required: true, enum: ['UPI', 'Cash', 'Card'] },
    status: { type: String, required: true, enum: ['committed', 'partially_reversed', 'reversed'] },
    reversalReason: { type: String },
    reversedAt: { type: String },
    reversedByName: { type: String },
    reservationId: { type: String },
    rxVerificationId: { type: String },
    rxApprovedByName: { type: String },
    staffId: { type: String, required: true },
    staffName: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'sale_invoices' }
);
SaleInvoiceSchema.index({ tenantId: 1, invoiceNumber: 1 }, { unique: true });
SaleInvoiceSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
SaleInvoiceSchema.index({ tenantId: 1, createdAt: -1 });

// 12. Reservation
export interface ReservationDoc extends Reservation, Document<string> {
  _id: string;
}

const ReservationItemSchema = new Schema(
  {
    medicineId: { type: String, required: true },
    medicineName: { type: String, required: true },
    strength: { type: String, default: '' },
    packSize: { type: String, required: true },
    qty: { type: Number, required: true, min: 1 },
    rxRequired: { type: Boolean, required: true },
    allocatedBatchId: { type: String },
    allocatedLot: { type: String },
    unitPriceInr: { type: Number, required: true },
  },
  { _id: false }
);

const ReservationSchema = new Schema<ReservationDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    refCode: { type: String, required: true, unique: true },
    tenantId: { type: String, required: true },
    storeName: { type: String, required: true },
    storeArea: { type: String, required: true },
    storeAddress: { type: String, required: true },
    patientId: { type: String, required: true },
    patientName: { type: String, required: true },
    items: { type: [ReservationItemSchema], required: true },
    status: {
      type: String,
      required: true,
      enum: ['requested', 'awaiting_rx', 'confirmed', 'collected', 'rejected', 'cancelled', 'expired'],
    },
    rxRequired: { type: Boolean, required: true },
    prescriptionId: { type: String },
    holdExpiresAt: { type: String },
    rejectionReason: { type: String },
    invoiceId: { type: String },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'reservations' }
);
ReservationSchema.index({ patientId: 1, createdAt: -1 });
ReservationSchema.index({ tenantId: 1, status: 1 });
ReservationSchema.index({ status: 1, holdExpiresAt: 1 });

// 13. Prescription Submission
export interface PrescriptionDoc extends PrescriptionSubmission, Document<string> {
  _id: string;
}

const PrescriptionSchema = new Schema<PrescriptionDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    reservationId: { type: String, required: true },
    tenantId: { type: String, required: true },
    patientId: { type: String, required: true },
    patientName: { type: String, required: true },
    fileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    fileSizeBytes: { type: Number, required: true },
    scanStatus: { type: String, required: true, enum: ['clean', 'pending', 'blocked'] },
    doctorSummary: { type: String, required: true },
    fileContentPreview: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'approved', 'rejected', 'clarification_requested'],
    },
    permittedQty: { type: Number },
    decisionReason: { type: String },
    reviewerId: { type: String },
    reviewerName: { type: String },
    reviewerRegNo: { type: String },
    reviewedAt: { type: String },
    uploadedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'prescriptions' }
);
PrescriptionSchema.index({ tenantId: 1, status: 1 });
PrescriptionSchema.index({ patientId: 1 });

// 14. Support Ticket
export interface SupportTicketDoc extends SupportTicket, Document<string> {
  _id: string;
}

const SupportTicketSchema = new Schema<SupportTicketDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    ticketCode: { type: String, required: true, unique: true },
    creatorId: { type: String, required: true },
    creatorName: { type: String, required: true },
    creatorRole: { type: String, required: true },
    tenantId: { type: String, default: null },
    category: { type: String, required: true },
    referenceId: { type: String, required: true },
    summary: { type: String, required: true },
    status: { type: String, required: true, enum: ['open', 'assigned', 'resolved', 'escalated'] },
    assignedTo: { type: String },
    resolutionNote: { type: String },
    createdAt: { type: String, required: true },
    updatedAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'support_tickets' }
);
SupportTicketSchema.index({ tenantId: 1, status: 1 });
SupportTicketSchema.index({ creatorId: 1 });

// 15. Alert Notification
export interface AlertNotificationDoc extends AlertNotification, Document<string> {
  _id: string;
}

const AlertNotificationSchema = new Schema<AlertNotificationDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    tenantId: { type: String, default: null },
    userId: { type: String },
    severity: { type: String, required: true, enum: ['info', 'warning', 'error'] },
    category: {
      type: String,
      required: true,
      enum: ['near_expiry', 'low_stock', 'po_dispatch', 'rx_pending', 'reservation', 'system'],
    },
    title: { type: String, required: true },
    detail: { type: String, required: true },
    referenceId: { type: String },
    read: { type: Boolean, default: false },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'alerts' }
);
AlertNotificationSchema.index({ tenantId: 1, read: 1, createdAt: -1 });
AlertNotificationSchema.index({ userId: 1, read: 1 });

// 16. Operating Expense
export interface OperatingExpenseDoc extends OperatingExpense, Document<string> {
  _id: string;
}

const OperatingExpenseSchema = new Schema<OperatingExpenseDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    tenantId: { type: String, required: true },
    category: { type: String, required: true },
    description: { type: String, required: true },
    amountInr: { type: Number, required: true, min: 0.01 },
    date: { type: String, required: true },
    status: { type: String, required: true, enum: ['recorded', 'cancelled'], default: 'recorded' },
    actorName: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false, collection: 'expenses' }
);
OperatingExpenseSchema.index({ tenantId: 1, date: -1 });

// 17. Audit Event (Append-only)
export interface AuditEventDoc extends AuditEvent, Document<string> {
  _id: string;
}

const AuditEventSchema = new Schema<AuditEventDoc>(
  {
    _id: { type: String, required: true },
    id: { type: String, required: true, unique: true },
    correlationId: { type: String, required: true },
    timestamp: { type: String, required: true },
    actorId: { type: String, required: true },
    actorName: { type: String, required: true },
    actorRole: { type: String, required: true },
    tenantId: { type: String, default: null },
    family: {
      type: String,
      required: true,
      enum: [
        'identity_access',
        'partner_eligibility',
        'stock_movement',
        'sale_reversal',
        'prescription',
        'procurement',
        'reservation',
        'license_finance',
        'data_config',
      ],
    },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    summary: { type: String, required: true },
    outcome: { type: String, required: true, enum: ['success', 'denied', 'failed'] },
    reason: { type: String },
  },
  { versionKey: false, collection: 'audit_events' }
);
AuditEventSchema.index({ timestamp: -1 });
AuditEventSchema.index({ family: 1, timestamp: -1 });
AuditEventSchema.index({ tenantId: 1, timestamp: -1 });

// 18. Outbox Job (Durable async queue with leases, retries, dead-letter)
export interface OutboxJobDoc extends Document {
  id: string;
  eventType: string;
  dedupeKey?: string;
  tenantId: string | null;
  payload: Record<string, unknown>;
  status: 'pending' | 'leased' | 'completed' | 'dead';
  attempts: number;
  maxAttempts: number;
  leaseOwner?: string;
  leaseExpiresAt?: Date;
  nextRunAt: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OutboxJobSchema = new Schema<OutboxJobDoc>(
  {
    id: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    dedupeKey: { type: String, sparse: true, unique: true },
    tenantId: { type: String, default: null },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, required: true, enum: ['pending', 'leased', 'completed', 'dead'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    leaseOwner: { type: String },
    leaseExpiresAt: { type: Date },
    nextRunAt: { type: Date, required: true, default: () => new Date() },
    lastError: { type: String },
  },
  { timestamps: true, versionKey: false, collection: 'outbox_jobs' }
);
OutboxJobSchema.index({ status: 1, nextRunAt: 1 });

// 19. Atomic Sequence Counters
export interface CounterDoc extends Document {
  key: string;
  seq: number;
}

const CounterSchema = new Schema<CounterDoc>(
  {
    key: { type: String, required: true, unique: true },
    seq: { type: Number, required: true, default: 1 },
  },
  { versionKey: false, collection: 'counters' }
);

export const UserModel = mongoose.models.User || mongoose.model<UserDoc>('User', UserSchema);
export const OrganizationModel =
  mongoose.models.Organization || mongoose.model<OrganizationDoc>('Organization', OrganizationSchema);
export const SessionModel =
  mongoose.models.Session || mongoose.model<SessionDoc>('Session', SessionSchema);
export const MfaChallengeModel =
  mongoose.models.MfaChallenge || mongoose.model<MfaChallengeDoc>('MfaChallenge', MfaChallengeSchema);
export const ResetTokenModel =
  mongoose.models.ResetToken || mongoose.model<ResetTokenDoc>('ResetToken', ResetTokenSchema);
export const MedicineMasterModel =
  mongoose.models.MedicineMaster || mongoose.model<MedicineMasterDoc>('MedicineMaster', MedicineMasterSchema);
export const BatchStockModel =
  mongoose.models.BatchStock || mongoose.model<BatchStockDoc>('BatchStock', BatchStockSchema);
export const StockMovementModel =
  mongoose.models.StockMovement || mongoose.model<StockMovementDoc>('StockMovement', StockMovementSchema);
export const WholesaleOfferModel =
  mongoose.models.WholesaleOffer || mongoose.model<WholesaleOfferDoc>('WholesaleOffer', WholesaleOfferSchema);
export const PurchaseOrderModel =
  mongoose.models.PurchaseOrder || mongoose.model<PurchaseOrderDoc>('PurchaseOrder', PurchaseOrderSchema);
export const SaleInvoiceModel =
  mongoose.models.SaleInvoice || mongoose.model<SaleInvoiceDoc>('SaleInvoice', SaleInvoiceSchema);
export const ReservationModel =
  mongoose.models.Reservation || mongoose.model<ReservationDoc>('Reservation', ReservationSchema);
export const PrescriptionModel =
  mongoose.models.Prescription || mongoose.model<PrescriptionDoc>('Prescription', PrescriptionSchema);
export const SupportTicketModel =
  mongoose.models.SupportTicket || mongoose.model<SupportTicketDoc>('SupportTicket', SupportTicketSchema);
export const AlertNotificationModel =
  mongoose.models.AlertNotification ||
  mongoose.model<AlertNotificationDoc>('AlertNotification', AlertNotificationSchema);
export const OperatingExpenseModel =
  mongoose.models.OperatingExpense ||
  mongoose.model<OperatingExpenseDoc>('OperatingExpense', OperatingExpenseSchema);
export const AuditEventModel =
  mongoose.models.AuditEvent || mongoose.model<AuditEventDoc>('AuditEvent', AuditEventSchema);
export const OutboxJobModel =
  mongoose.models.OutboxJob || mongoose.model<OutboxJobDoc>('OutboxJob', OutboxJobSchema);
export const CounterModel =
  mongoose.models.Counter || mongoose.model<CounterDoc>('Counter', CounterSchema);
