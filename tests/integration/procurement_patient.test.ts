import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { connectDatabase, disconnectDatabase } from '../../server/config/database';
import { BatchStockModel, OutboxJobModel, ReservationModel } from '../../server/models';
import { seedDatabaseIfEmpty } from '../../server/seed/seedData';
import { expireStaleHolds, processPendingOutboxJobs } from '../../server/services/outboxService';

const app = createApp();

async function loginAs(identifier: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ identifier, password: 'medistock-demo' });
  if (res.body.mfaRequired) {
    const mfa = await request(app)
      .post('/api/auth/mfa')
      .send({ challengeId: res.body.challengeId, code: res.body.previewOtp });
    return mfa.body.token;
  }
  return res.body.token;
}

describe('Procurement, Patient Reservations, Admin & Outbox', () => {
  beforeAll(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    await seedDatabaseIfEmpty();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('keeps store stock unchanged on wholesaler dispatch and credits stock only on verified receipt', async () => {
    const ownerToken = await loginAs('asha@ashamedical.in');
    const whoToken = await loginAs('vikram@medlinewholesale.in');

    const poRes = await request(app)
      .post('/api/store/procurement/orders')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        supplierTenantId: 'WH-201',
        submitNow: true,
        lines: [
          {
            offerId: 'OFR-107',
            medicineId: 'MED-PCM-650',
            medicineName: 'Paracetamol 650mg Tablets',
            orderedQty: 50,
            quotedUnitPriceInr: 23,
          },
        ],
      });
    expect(poRes.status).toBe(201);
    const po = poRes.body.purchaseOrder;

    const beforeBatches = await BatchStockModel.find({ tenantId: 'TN-104', medicineId: 'MED-PCM-650' }).lean();
    const beforeQty = beforeBatches.reduce((s, b) => s + b.physicalQty, 0);

    const dispRes = await request(app)
      .post(`/api/wholesaler/orders/${po.id}/dispatch`)
      .set('Authorization', `Bearer ${whoToken}`)
      .send({
        lines: [
          {
            lineId: po.lines[0].id,
            dispatchedQty: 50,
            dispatchedLot: 'PCM-NEW-99',
            dispatchedExpiry: '2028-06-30',
          },
        ],
      });
    expect(dispRes.status).toBe(200);

    const afterDispatchBatches = await BatchStockModel.find({ tenantId: 'TN-104', medicineId: 'MED-PCM-650' }).lean();
    const afterDispatchQty = afterDispatchBatches.reduce((s, b) => s + b.physicalQty, 0);
    expect(afterDispatchQty).toBe(beforeQty);

    const recvRes = await request(app)
      .post(`/api/store/procurement/orders/${po.id}/receive`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        lines: [
          {
            lineId: po.lines[0].id,
            acceptedQty: 50,
            rejectedQty: 0,
            lotNumber: 'PCM-NEW-99',
            expiryDate: '2028-06-30',
            unitCostInr: 23,
          },
        ],
      });
    expect(recvRes.status).toBe(200);
    expect(recvRes.body.purchaseOrder.status).toBe('received');

    const afterRecvBatches = await BatchStockModel.find({ tenantId: 'TN-104', medicineId: 'MED-PCM-650' }).lean();
    const afterRecvQty = afterRecvBatches.reduce((s, b) => s + b.physicalQty, 0);
    expect(afterRecvQty).toBe(beforeQty + 50);
  });

  it('creates OTC hold, expires stale hold via worker, and enforces public projection allowlist', async () => {
    const pub = await request(app).get('/api/public/availability?q=Paracetamol');
    expect(pub.status).toBe(200);
    expect(pub.body.results.length).toBeGreaterThan(0);
    expect(pub.body.results[0]).not.toHaveProperty('unitCostInr');

    const patientToken = await loginAs('meera@patient.in');
    const rsvRes = await request(app)
      .post('/api/patient/reservations')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        storeId: 'TN-104',
        medicineId: 'MED-PCM-650',
        qty: 3,
      });
    expect(rsvRes.status).toBe(201);
    expect(rsvRes.body.reservation.status).toBe('confirmed');

    // Simulate 2h expiry window elapsed
    await ReservationModel.updateOne(
      { id: rsvRes.body.reservation.id },
      { $set: { holdExpiresAt: new Date(Date.now() - 60_000).toISOString() } }
    );
    const released = await expireStaleHolds();
    expect(released).toBeGreaterThanOrEqual(1);

    const expiredRsv = await ReservationModel.findOne({ id: rsvRes.body.reservation.id }).lean();
    expect(expiredRsv?.status).toBe('expired');
  });

  it('rejects duplicate license payment refs and processes outbox jobs', async () => {
    const adminToken = await loginAs('neha@medistock.in');
    const dup = await request(app)
      .post('/api/admin/licenses/record')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationId: 'TN-106',
        paymentReference: 'LIC-PN-2026-0104',
        amountInr: 4500,
      });
    expect(dup.status).toBe(409);

    const ok = await request(app)
      .post('/api/admin/licenses/record')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        organizationId: 'TN-106',
        paymentReference: 'LIC-PN-2026-0106',
        amountInr: 4500,
      });
    expect(ok.status).toBe(200);
    expect(ok.body.organization.licenseStatus).toBe('paid');

    await OutboxJobModel.create({
      id: 'JOB-TEST-1',
      eventType: 'hold.expire_sweep',
      tenantId: null,
      payload: {},
      status: 'pending',
      attempts: 0,
      maxAttempts: 5,
      nextRunAt: new Date(Date.now() - 1000),
    });
    const processed = await processPendingOutboxJobs('test-worker', 5);
    expect(processed).toBeGreaterThanOrEqual(1);
  });
});
