import { describe, expect, it } from 'vitest';
import { hashPassword, signSessionToken, verifyPassword, verifySessionSignature } from '../../server/utils/crypto';
import { computeBatchStatus, getAvailableQty } from '../../server/utils/inventory';

describe('Crypto utilities', () => {
  it('hashes and verifies passwords with scrypt timing-safe check', () => {
    const { hash, salt } = hashPassword('medistock-demo');
    expect(verifyPassword('medistock-demo', hash, salt)).toBe(true);
    expect(verifyPassword('wrong-password', hash, salt)).toBe(false);
  });

  it('signs and verifies session tokens', () => {
    const token = signSessionToken('USR-OWNER-1');
    expect(verifySessionSignature(token)).toBe(true);
    expect(verifySessionSignature(`${token}tamper`)).toBe(false);
  });
});

describe('Inventory batch status & available quantity', () => {
  const now = new Date('2026-12-04T12:00:00Z');

  it('excludes expired and quarantined batches from available quantity', () => {
    expect(
      getAvailableQty(
        { expiryDate: '2026-12-01', physicalQty: 50, heldQty: 0, quarantinedQty: 0, status: 'eligible' },
        now
      )
    ).toBe(0);
    expect(
      getAvailableQty(
        { expiryDate: '2027-06-01', physicalQty: 50, heldQty: 5, quarantinedQty: 50, status: 'quarantined' },
        now
      )
    ).toBe(0);
  });

  it('computes available = physical - held - quarantined and marks near_expiry within 30 days', () => {
    const batch = {
      expiryDate: '2026-12-20',
      physicalQty: 44,
      heldQty: 2,
      quarantinedQty: 0,
      status: 'eligible' as const,
    };
    expect(getAvailableQty(batch, now)).toBe(42);
    expect(computeBatchStatus(batch, now)).toBe('near_expiry');
  });
});
