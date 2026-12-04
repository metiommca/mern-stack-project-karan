import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import { connectDatabase, disconnectDatabase } from '../../server/config/database';
import { OrganizationModel, UserModel } from '../../server/models';
import { seedDatabaseIfEmpty } from '../../server/seed/seedData';

const app = createApp();

async function loginRole(identifier: string) {
  const res = await request(app).post('/api/auth/login').send({
    identifier,
    password: 'medistock-demo',
  });
  expect(res.status).toBe(200);
  if (res.body.mfaRequired) {
    const mfa = await request(app).post('/api/auth/mfa').send({
      challengeId: res.body.challengeId,
      code: res.body.previewOtp,
    });
    expect(mfa.status).toBe(200);
    return mfa.body;
  }
  return res.body;
}

describe('All 6 Roles, CORS, Health & Idempotent Persistence', () => {
  beforeAll(async () => {
    await connectDatabase();
    await mongoose.connection.dropDatabase();
    const seeded = await seedDatabaseIfEmpty();
    expect(seeded).toBe(true);
  });

  afterAll(async () => {
    await disconnectDatabase();
  });

  it('serves /api/health and applies CORS allowlist for Vercel origin', async () => {
    const health = await request(app)
      .get('/api/health')
      .set('Origin', 'https://mern-stack-project-karan.vercel.app');
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.db).toBe('connected');
    expect(health.headers['access-control-allow-origin']).toBe(
      'https://mern-stack-project-karan.vercel.app'
    );
    expect(health.headers['access-control-allow-credentials']).toBe('true');

    const blockedCors = await request(app)
      .get('/api/health')
      .set('Origin', 'https://untrusted-origin.example.com');
    expect(blockedCors.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('authenticates all 6 roles and verifies their portal endpoints', async () => {
    // 1. Store Owner
    const owner = await loginRole('asha@ashamedical.in');
    expect(owner.user.role).toBe('store_owner');
    const storeDash = await request(app)
      .get('/api/store/dashboard')
      .set('Authorization', `Bearer ${owner.token}`);
    expect(storeDash.status).toBe(200);
    expect(storeDash.body.organization.id).toBe('TN-104');

    // 2. Pharmacist
    const pharm = await loginRole('rohan@ashamedical.in');
    expect(pharm.user.role).toBe('pharmacist');
    const rxQueue = await request(app)
      .get('/api/store/rx-queue')
      .set('Authorization', `Bearer ${pharm.token}`);
    expect(rxQueue.status).toBe(200);

    // 3. Counter POS
    const counter = await loginRole('kiran@ashamedical.in');
    expect(counter.user.role).toBe('counter_staff');
    const batches = await request(app)
      .get('/api/store/batches')
      .set('Authorization', `Bearer ${counter.token}`);
    expect(batches.status).toBe(200);
    expect(batches.body.batches.length).toBeGreaterThan(0);

    // 4. Patient
    const patient = await loginRole('meera@patient.in');
    expect(patient.user.role).toBe('patient');
    const patientRsvs = await request(app)
      .get('/api/patient/reservations')
      .set('Authorization', `Bearer ${patient.token}`);
    expect(patientRsvs.status).toBe(200);

    // 5. Wholesaler
    const wholesaler = await loginRole('vikram@medlinewholesale.in');
    expect(wholesaler.user.role).toBe('wholesaler');
    const whoDash = await request(app)
      .get('/api/wholesaler/dashboard')
      .set('Authorization', `Bearer ${wholesaler.token}`);
    expect(whoDash.status).toBe(200);
    expect(whoDash.body.offers.length).toBeGreaterThan(0);

    // 6. Platform Admin (with MFA)
    const admin = await loginRole('neha@medistock.in');
    expect(admin.user.role).toBe('admin');
    const adminOverview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(adminOverview.status).toBe(200);
    expect(adminOverview.body.stats.verifiedStores).toBeGreaterThanOrEqual(3);
  });

  it('persists writes in MongoDB and does not overwrite existing data on re-seed', async () => {
    const owner = await loginRole('asha@ashamedical.in');
    const createdMed = await request(app)
      .post('/api/store/medicines')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Pantoprazole 40mg Tablets',
        strength: '40mg',
        packSize: '15 tabs / strip',
        sku: 'SKU-PAN-40',
        mrpInr: 105,
        restriction: 'OTC',
      });
    expect(createdMed.status).toBe(201);

    // Mutate an org name and confirm re-running seedDatabaseIfEmpty() is a strict no-op
    await OrganizationModel.updateOne({ id: 'TN-104' }, { $set: { name: 'Asha Medical Verified' } });
    const reseeded = await seedDatabaseIfEmpty();
    expect(reseeded).toBe(false);

    const org = await OrganizationModel.findOne({ id: 'TN-104' }).lean();
    expect(org?.name).toBe('Asha Medical Verified');
    const userCount = await UserModel.countDocuments();
    expect(userCount).toBe(6);
  });
});
