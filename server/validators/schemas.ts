import { z } from 'zod';
import {
  MEDICINE_FORMS,
  PAYMENT_METHODS,
  RESTRICTION_POLICIES,
} from '../constants/domain';

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email/phone and password are required.').max(120),
  password: z.string().min(1, 'Email/phone and password are required.').max(128),
});

export const mfaVerifySchema = z.object({
  challengeId: z.string().trim().min(1, 'Verification challenge and 6-digit code are required.').max(80),
  code: z.string().trim().min(1, 'Verification challenge and 6-digit code are required.').max(12),
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(1, 'Name, valid email, phone, and password (6+ chars) are required.').max(80),
    email: z.string().trim().email('Valid email address is required.').max(120),
    phone: z.string().trim().min(6, 'Valid phone number is required.').max(24),
    password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
    accountType: z.enum(['patient', 'store_owner', 'wholesaler'], {
      message: 'Invalid registration role.',
    }),
    orgName: z.string().trim().max(100).optional(),
    area: z.string().trim().max(60).optional(),
    address: z.string().trim().max(180).optional(),
    drugLicenseNumber: z.string().trim().max(40).optional(),
    documentName: z.string().trim().max(120).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.accountType === 'store_owner' || data.accountType === 'wholesaler') {
      if (!data.orgName) {
        ctx.addIssue({
          code: 'custom',
          path: ['orgName'],
          message: 'Organization name and drug license number are required.',
        });
      }
      if (!data.drugLicenseNumber) {
        ctx.addIssue({
          code: 'custom',
          path: ['drugLicenseNumber'],
          message: 'Organization name and drug license number are required.',
        });
      }
    }
  });

export const recoverSchema = z.object({
  identifier: z.string().trim().min(1, 'Please provide your email or phone number.').max(120),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(1, 'Valid reset token and new password (6+ chars) are required.').max(100),
  newPassword: z.string().min(6, 'Valid reset token and new password (6+ chars) are required.').max(128),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().min(6).max(24).optional(),
  notificationPrefs: z
    .object({
      lowStock: z.boolean().optional(),
      nearExpiry: z.boolean().optional(),
      reservations: z.boolean().optional(),
      procurement: z.boolean().optional(),
    })
    .optional(),
});

export const onboardingSubmitSchema = z.object({
  type: z.enum(['store', 'wholesaler']).optional(),
  name: z.string().trim().min(1, 'All organization and license fields are required.').max(100),
  area: z.string().trim().min(1, 'All organization and license fields are required.').max(60),
  address: z.string().trim().max(180).optional(),
  drugLicenseNumber: z.string().trim().min(1, 'All organization and license fields are required.').max(40),
  documentName: z.string().trim().min(1, 'All organization and license fields are required.').max(120),
  fileSizeBytes: z.number().nonnegative().optional(),
});

export const createMedicineSchema = z.object({
  name: z.string().trim().min(1, 'Name, strength, pack size, SKU, and positive MRP are required.').max(120),
  genericName: z.string().trim().max(120).optional(),
  strength: z.string().trim().min(1, 'Strength is required.').max(40),
  form: z.enum(MEDICINE_FORMS).optional(),
  packSize: z.string().trim().min(1, 'Pack size is required.').max(50),
  baseUnit: z.string().trim().max(24).optional(),
  sku: z.string().trim().min(1, 'SKU is required.').max(40),
  barcode: z.string().trim().max(40).optional(),
  mrpInr: z.number().positive('MRP must be positive.'),
  gstPercent: z.number().min(0).max(28).optional(),
  minStockThreshold: z.number().int().min(1).optional(),
  restriction: z.enum(RESTRICTION_POLICIES, { message: 'Invalid prescription restriction policy.' }),
});

export const updateMedicineSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  genericName: z.string().trim().min(1).max(120).optional(),
  strength: z.string().trim().min(1).max(40).optional(),
  form: z.enum(MEDICINE_FORMS).optional(),
  packSize: z.string().trim().min(1).max(50).optional(),
  mrpInr: z.number().positive().optional(),
  minStockThreshold: z.number().int().min(1).optional(),
  restriction: z.enum(RESTRICTION_POLICIES).optional(),
  isActive: z.boolean().optional(),
});

export const batchImportPreviewSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).max(100),
});

export const batchImportCommitSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).max(100),
});

export const batchAdjustSchema = z
  .object({
    action: z.enum(['quarantine', 'release', 'count_adjust'], { message: 'Invalid adjustment action.' }),
    reason: z.string().trim().min(1, 'Audit reason is required for batch adjustments.').max(200),
    physicalQty: z.number().int().min(0).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'count_adjust' && data.physicalQty === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['physicalQty'],
        message: 'Physical quantity is required for count adjustment.',
      });
    }
  });

export const posCommitSchema = z.object({
  idempotencyKey: z.string().trim().min(1, 'Idempotency key is required for safe counter commit.').max(64),
  paymentMethod: z.enum(PAYMENT_METHODS, {
    message: 'Valid counter payment method (UPI, Cash, or Card) required.',
  }),
  reservationId: z.string().trim().max(64).optional(),
  rxApprovedNote: z.string().trim().max(160).optional(),
  items: z
    .array(
      z.object({
        medicineId: z.string().trim().min(1).max(64),
        qty: z.number().int().min(1, 'Quantity must be a positive integer.'),
      })
    )
    .min(1, 'Cannot complete an empty POS cart.'),
});

export const invoiceReverseSchema = z.object({
  reason: z.string().trim().min(1, 'Audit reason is required to record a compensating reversal.').max(200),
});

export const rxDecisionSchema = z
  .object({
    decision: z.enum(['approve', 'reject', 'clarify'], { message: 'Invalid decision.' }),
    permittedQty: z.number().int().min(1).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.decision === 'reject' || data.decision === 'clarify') && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Reason is required when rejecting or requesting clarification.',
      });
    }
  });

export const createPoSchema = z.object({
  supplierTenantId: z.string().trim().min(1, 'Verified supplier is required.').max(64),
  submitNow: z.boolean().optional(),
  lines: z
    .array(
      z.object({
        offerId: z.string().trim().max(64).optional(),
        medicineId: z.string().trim().max(64).optional(),
        medicineName: z.string().trim().min(1).max(120),
        packSize: z.string().trim().max(50).optional(),
        orderedQty: z.number().int().min(1),
        quotedUnitPriceInr: z.number().positive(),
      })
    )
    .min(1, 'At least one order line is required.'),
});

export const receivePoSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.string().trim().min(1).max(64),
        acceptedQty: z.number().int().min(0).default(0),
        rejectedQty: z.number().int().min(0).default(0),
        lotNumber: z.string().trim().max(40).optional(),
        expiryDate: z.string().trim().max(20).optional(),
        unitCostInr: z.number().positive().optional(),
      })
    )
    .min(1),
});

export const createExpenseSchema = z.object({
  category: z.string().trim().min(1, 'Category is required.').max(60),
  description: z.string().trim().min(1, 'Description is required.').max(160),
  amountInr: z.number().positive('Positive amount is required.'),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const inviteStaffSchema = z
  .object({
    name: z.string().trim().min(1, 'Name, email, and valid staff role are required.').max(80),
    email: z.string().trim().email('Valid email is required.').max(120),
    phone: z.string().trim().max(24).optional(),
    role: z.enum(['pharmacist', 'counter_staff'], {
      message: 'Valid staff role (pharmacist or counter_staff) is required.',
    }),
    registrationNumber: z.string().trim().max(40).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.role === 'pharmacist' && !data.registrationNumber) {
      ctx.addIssue({
        code: 'custom',
        path: ['registrationNumber'],
        message: 'Pharmacist state registration number is required for Rx verification authority.',
      });
    }
  });

export const updateStaffSchema = z.object({
  isActive: z.boolean().optional(),
  rxAuthorized: z.boolean().optional(),
});

export const createReservationSchema = z.object({
  storeId: z.string().trim().min(1, 'Store ID is required.').max(64),
  medicineId: z.string().trim().min(1, 'Medicine ID is required.').max(64),
  qty: z.number().int().min(1).max(20, 'Quantity must be between 1 and 20.'),
  prescription: z
    .object({
      fileName: z.string().trim().max(120).optional(),
      mimeType: z.string().trim().max(60).optional(),
      fileSizeBytes: z.number().nonnegative().optional(),
      doctorSummary: z.string().trim().max(160).optional(),
      fileContentPreview: z.string().trim().max(500).optional(),
    })
    .optional(),
});

export const createOfferSchema = z.object({
  medicineName: z.string().trim().min(1).max(120),
  genericName: z.string().trim().max(120).optional(),
  strength: z.string().trim().max(40).optional(),
  packSize: z.string().trim().min(1).max(50),
  unitPriceInr: z.number().positive(),
  availableQty: z.number().int().min(0),
  validUntil: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid YYYY-MM-DD date required.'),
});

export const respondPoSchema = z
  .object({
    action: z.enum(['acknowledge', 'reject', 'propose_change'], { message: 'Invalid response action.' }),
    reason: z.string().trim().max(200).optional(),
    lines: z
      .array(
        z.object({
          lineId: z.string().trim().min(1),
          proposedQty: z.number().int().positive().optional(),
          proposedUnitPriceInr: z.number().positive().optional(),
        })
      )
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'reject' && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Rejection reason is required.',
      });
    }
  });

export const dispatchPoSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.string().trim().min(1),
        dispatchedQty: z.number().int().min(0),
        dispatchedLot: z.string().trim().max(40).optional(),
        dispatchedExpiry: z.string().trim().max(20).optional(),
      })
    )
    .min(1),
});

export const partnerDecisionSchema = z
  .object({
    decision: z.enum(['verified', 'rejected', 'suspended'], { message: 'Invalid partner decision.' }),
    reason: z.string().trim().max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if ((data.decision === 'rejected' || data.decision === 'suspended') && !data.reason) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: 'Reason is required when rejecting or suspending a partner.',
      });
    }
  });

export const recordLicenseSchema = z.object({
  organizationId: z.string().trim().min(1, 'Store ID is required.').max(64),
  paymentReference: z.string().trim().min(1, 'Unique payment reference is required.').max(64),
  amountInr: z.number().positive('Positive amount is required.').default(4500),
});

export const updateTicketSchema = z.object({
  status: z.enum(['assigned', 'resolved', 'escalated'], { message: 'Invalid ticket status.' }),
  resolutionNote: z.string().trim().max(200).optional(),
});

export const adminUpdateUserSchema = z.object({
  isActive: z.boolean().optional(),
  role: z.enum(['store_owner', 'pharmacist', 'counter_staff', 'patient', 'wholesaler']).optional(),
  rxAuthorized: z.boolean().optional(),
  reason: z.string().trim().min(1, 'Audit reason is required.').max(200),
});

export const createTicketSchema = z.object({
  category: z.string().trim().min(1, 'Category and issue summary are required.').max(80),
  referenceId: z.string().trim().max(64).optional(),
  summary: z.string().trim().min(1, 'Category and issue summary are required.').max(240),
});
