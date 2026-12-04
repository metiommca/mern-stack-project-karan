import { describe, expect, it } from 'vitest';
import { validateAndScanPrivateDocument } from '../../server/integrations/storage';
import {
  batchAdjustSchema,
  createReservationSchema,
  posCommitSchema,
  registerSchema,
  rxDecisionSchema,
} from '../../server/validators/schemas';

describe('Zod validation schemas', () => {
  it('blocks self-registration as admin and requires org fields for store_owner', () => {
    const adminAttempt = registerSchema.safeParse({
      name: 'Evil',
      email: 'evil@test.in',
      phone: '+919999999999',
      password: 'password123',
      accountType: 'admin',
    });
    expect(adminAttempt.success).toBe(false);

    const missingOrg = registerSchema.safeParse({
      name: 'Owner',
      email: 'owner@test.in',
      phone: '+919999999999',
      password: 'password123',
      accountType: 'store_owner',
    });
    expect(missingOrg.success).toBe(false);
  });

  it('validates POS commit cart, payment method, and idempotency key', () => {
    expect(
      posCommitSchema.safeParse({
        idempotencyKey: 'KEY-1',
        paymentMethod: 'UPI',
        items: [],
      }).success
    ).toBe(false);

    expect(
      posCommitSchema.safeParse({
        idempotencyKey: 'KEY-1',
        paymentMethod: 'Crypto',
        items: [{ medicineId: 'MED-1', qty: 1 }],
      }).success
    ).toBe(false);

    expect(
      posCommitSchema.safeParse({
        idempotencyKey: 'KEY-1',
        paymentMethod: 'UPI',
        items: [{ medicineId: 'MED-1', qty: 2 }],
      }).success
    ).toBe(true);
  });

  it('requires reason on rx reject/clarify and physicalQty on count_adjust', () => {
    expect(rxDecisionSchema.safeParse({ decision: 'reject' }).success).toBe(false);
    expect(rxDecisionSchema.safeParse({ decision: 'reject', reason: 'Blurry image' }).success).toBe(true);
    expect(batchAdjustSchema.safeParse({ action: 'count_adjust', reason: 'Count' }).success).toBe(false);
    expect(createReservationSchema.safeParse({ storeId: 'TN-104', medicineId: 'MED-1', qty: 25 }).success).toBe(false);
  });
});

describe('Private document validation & malware screening', () => {
  it('rejects disallowed extensions, oversized files, and flagged malware filenames', () => {
    expect(() => validateAndScanPrivateDocument({ fileName: 'script.exe', fileSizeBytes: 100 })).toThrow();
    expect(() =>
      validateAndScanPrivateDocument({ fileName: 'rx.pdf', fileSizeBytes: 15 * 1024 * 1024 })
    ).toThrow();
    expect(() =>
      validateAndScanPrivateDocument({ fileName: 'eicar_test.pdf', fileSizeBytes: 500 })
    ).toThrow();

    const ok = validateAndScanPrivateDocument({
      fileName: 'Dr_Kulkarni_Rx.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 250_000,
    });
    expect(ok.scanStatus).toBe('clean');
  });
});
