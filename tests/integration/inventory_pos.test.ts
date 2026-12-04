import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { connectDatabase, disconnectDatabase } from '../../server/config/database';
import { BatchStockModel } from '../../server/models';
import { seedDatabaseIfEmpty } from '../../server/seed/seedData';

const app = createApp();

async function loginAs(identifier: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ identifier, password: 'medistock-demo' });
  return res.body.token;
}

describe('Inventory FEFO, POS Idempotency, Concurrency & Reversals', () => {
  beforeAll(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    await seedDatabaseIfEmpty();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('validates import preview rows and rejects expired batch release', async () => {
    const ownerToken = await loginAs('asha@ashamedical.in');

    const preview = await request(app)
      .post('/api/store/batches/import-preview')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        rows: [
          { sku: 'SKU-CET-10', lotNumber: 'CET-999', expiryDate: '2027-08-01', qty: 20, unitCostInr: 14 },
          { sku: 'SKU-PCM-650', lotNumber: 'PCM-BAD', expiryDate: '2024-01-01', qty: 10, unitCostInr: 20 },
        ],
      });
    expect(preview.status).toBe(200);
    expect(preview.body.validCount).toBe(1);
    expect(preview.body.rejectedCount).toBe(1);

    // Insert an expired quarantined batch and verify release is blocked
    await BatchStockModel.create({
      _id: 'BAT-EXP-TEST',
      id: 'BAT-EXP-TEST',
      tenantId: 'TN-104',
      medicineId: 'MED-CET-10',
      lotNumber: 'CET-EXP',
      expiryDate: '2024-05-01',
      physicalQty: 10,
      heldQty: 0,
      quarantinedQty: 10,
      unitCostInr: 10,
      status: 'quarantined',
      receivedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const releaseRes = await request(app)
      .post('/api/store/batches/BAT-EXP-TEST/adjust')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ action: 'release', reason: 'Attempt release' });
    expect(releaseRes.status).toBe(400);
  });

  it('commits POS sale idempotently in FEFO order and quarantines stock on reversal', async () => {
    const pharmToken = await loginAs('rohan@ashamedical.in');
    const ownerToken = await loginAs('asha@ashamedical.in');
    const key = 'POS-IDEM-1001';

    // Amoxicillin has BAT-AMX-204 (18 days expiry, 42 avail) and BAT-AMX-318 (240 days expiry, 60 avail)
    const first = await request(app)
      .post('/api/store/pos/commit')
      .set('Authorization', `Bearer ${pharmToken}`)
      .send({
        idempotencyKey: key,
        paymentMethod: 'UPI',
        items: [{ medicineId: 'MED-AMX-500', qty: 5 }],
      });
    expect(first.status).toBe(201);
    expect(first.body.invoice.lines[0].lotNumber).toBe('AMX-204');

    // Retry with same idempotencyKey returns identical invoice without double deduction
    const retry = await request(app)
      .post('/api/store/pos/commit')
      .set('Authorization', `Bearer ${pharmToken}`)
      .send({
        idempotencyKey: key,
        paymentMethod: 'UPI',
        items: [{ medicineId: 'MED-AMX-500', qty: 5 }],
      });
    expect(retry.status).toBe(201);
    expect(retry.body.invoice.invoiceNumber).toBe(first.body.invoice.invoiceNumber);

    const lookup = await request(app)
      .get(`/api/store/invoices/by-key/${key}`)
      .set('Authorization', `Bearer ${pharmToken}`);
    expect(lookup.status).toBe(200);
    expect(lookup.body.invoice.id).toBe(first.body.invoice.id);

    const rev = await request(app)
      .post(`/api/store/invoices/${first.body.invoice.id}/reverse`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ reason: 'Wrong strength dispensed' });
    expect(rev.status).toBe(200);
    expect(rev.body.invoice.status).toBe('reversed');

    const batchAfter = await BatchStockModel.findOne({ id: 'BAT-AMX-204' }).lean();
    expect(batchAfter?.quarantinedQty).toBeGreaterThanOrEqual(5);
  });

  it('prevents negative stock under concurrent POS commits racing for last units', async () => {
    const staffToken = await loginAs('kiran@ashamedical.in');

    // Cetirizine BAT-CET-441 has 120 physicalQty
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/store/pos/commit')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          idempotencyKey: 'POS-RACE-1',
          paymentMethod: 'Cash',
          items: [{ medicineId: 'MED-CET-10', qty: 80 }],
        }),
      request(app)
        .post('/api/store/pos/commit')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({
          idempotencyKey: 'POS-RACE-2',
          paymentMethod: 'Cash',
          items: [{ medicineId: 'MED-CET-10', qty: 80 }],
        }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);

    const batch = await BatchStockModel.findOne({ id: 'BAT-CET-441' }).lean();
    expect(batch?.physicalQty).toBe(40);
  });
});
