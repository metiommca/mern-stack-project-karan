import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { connectDatabase, disconnectDatabase } from '../../server/config/database';
import { seedDatabaseIfEmpty } from '../../server/seed/seedData';

const app = createApp();

export async function loginAs(identifier: string, password = 'medistock-demo'): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ identifier, password });
  if (res.body.mfaRequired) {
    const mfa = await request(app)
      .post('/api/auth/mfa')
      .send({ challengeId: res.body.challengeId, code: res.body.previewOtp });
    return mfa.body.token;
  }
  return res.body.token;
}

describe('MediStock Auth, RBAC & Tenant Isolation', () => {
  beforeAll(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    await seedDatabaseIfEmpty();
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('rejects invalid login with generic 401 and protects /auth/me', async () => {
    const bad = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'asha@ashamedical.in', password: 'wrong' });
    expect(bad.status).toBe(401);
    expect(bad.body.success).toBe(false);
    expect(bad.body.error).toMatch(/invalid credentials/i);

    const noAuth = await request(app).get('/api/auth/me');
    expect(noAuth.status).toBe(401);
  });

  it('enforces admin MFA and supports logout revocation', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ identifier: 'neha@medistock.in', password: 'medistock-demo' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.mfaRequired).toBe(true);

    const mfaRes = await request(app)
      .post('/api/auth/mfa')
      .send({ challengeId: loginRes.body.challengeId, code: loginRes.body.previewOtp });
    expect(mfaRes.status).toBe(200);
    const adminToken = mfaRes.body.token;

    const overview = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(overview.status).toBe(200);

    await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${adminToken}`);
    const afterLogout = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(afterLogout.status).toBe(401);
  });

  it('enforces pharmacist rxAuthorized gate and blocks store owner without Rx authority', async () => {
    const ownerToken = await loginAs('asha@ashamedical.in');
    const pharmToken = await loginAs('rohan@ashamedical.in');

    const ownerRx = await request(app)
      .get('/api/store/rx-queue')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ownerRx.status).toBe(403);

    const pharmRx = await request(app)
      .get('/api/store/rx-queue')
      .set('Authorization', `Bearer ${pharmToken}`);
    expect(pharmRx.status).toBe(200);
    expect(Array.isArray(pharmRx.body.queue)).toBe(true);
  });

  it('denies cross-role and pending-partner transactions', async () => {
    const patientToken = await loginAs('meera@patient.in');
    const storeAttempt = await request(app)
      .get('/api/store/dashboard')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(storeAttempt.status).toBe(403);

    // Register a new pending store owner
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Pending Owner',
      email: 'pending@newstore.in',
      phone: '+91 98000 11122',
      password: 'password123',
      accountType: 'store_owner',
      orgName: 'New Pune Pharmacy',
      area: 'Pune · Baner',
      drugLicenseNumber: 'MH-PN2-999111',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.organization.status).toBe('pending');

    const createMed = await request(app)
      .post('/api/store/medicines')
      .set('Authorization', `Bearer ${reg.body.token}`)
      .send({
        name: 'Test Med 10mg',
        strength: '10mg',
        packSize: '10 tabs',
        sku: 'SKU-TEST-10',
        mrpInr: 50,
        restriction: 'OTC',
      });
    expect(createMed.status).toBe(403);
  });

  it('keeps /auth/recover non-enumerating', async () => {
    const r1 = await request(app).post('/api/auth/recover').send({ identifier: 'asha@ashamedical.in' });
    const r2 = await request(app).post('/api/auth/recover').send({ identifier: 'nobody@unknown.in' });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r1.body.message).toBe(r2.body.message);
  });
});
