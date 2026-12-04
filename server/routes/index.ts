import express from 'express';
import * as authController from '../controllers/authController';
import * as portalController from '../controllers/portalController';
import * as storeController from '../controllers/storeController';
import { requireAuth, requireRxAuthorized, requireVerifiedOrg } from '../middlewares/auth';
import { rateLimit } from '../middlewares/rateLimit';
import { validateBody } from '../middlewares/validate';
import {
  adminUpdateUserSchema,
  batchAdjustSchema,
  batchImportCommitSchema,
  batchImportPreviewSchema,
  createExpenseSchema,
  createMedicineSchema,
  createOfferSchema,
  createPoSchema,
  createReservationSchema,
  createTicketSchema,
  dispatchPoSchema,
  invoiceReverseSchema,
  inviteStaffSchema,
  loginSchema,
  mfaVerifySchema,
  onboardingSubmitSchema,
  partnerDecisionSchema,
  posCommitSchema,
  profileUpdateSchema,
  receivePoSchema,
  recordLicenseSchema,
  recoverSchema,
  registerSchema,
  resetPasswordSchema,
  respondPoSchema,
  rxDecisionSchema,
  updateMedicineSchema,
  updateStaffSchema,
  updateTicketSchema,
} from '../validators/schemas';

export function createApiRouter() {
  const router = express.Router();

  // Health & Public Discovery
  router.get('/health', authController.healthCheck);
  router.get('/public/availability', rateLimit(120, 60_000), authController.getPublicAvailability);

  // Auth & Partner Onboarding
  router.post('/auth/login', rateLimit(30, 60_000), validateBody(loginSchema), authController.login);
  router.post('/auth/mfa', rateLimit(20, 60_000), validateBody(mfaVerifySchema), authController.verifyMfa);
  router.post('/auth/register', rateLimit(15, 60_000), validateBody(registerSchema), authController.register);
  router.post('/auth/logout', requireAuth(), authController.logout);
  router.post('/auth/recover', rateLimit(10, 60_000), validateBody(recoverSchema), authController.recover);
  router.post('/auth/reset', rateLimit(10, 60_000), validateBody(resetPasswordSchema), authController.reset);
  router.get('/auth/me', requireAuth(), authController.me);
  router.patch('/auth/profile', requireAuth(), validateBody(profileUpdateSchema), authController.updateProfile);
  router.post(
    '/onboarding/submit',
    rateLimit(20, 60_000),
    requireAuth(['store_owner', 'wholesaler']),
    validateBody(onboardingSubmitSchema),
    authController.submitOnboarding
  );

  // Store Portal
  router.get('/store/dashboard', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.getDashboard);
  router.get('/store/medicines', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.listMedicines);
  router.post(
    '/store/medicines',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(createMedicineSchema),
    storeController.createMedicine
  );
  router.patch(
    '/store/medicines/:id',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(updateMedicineSchema),
    storeController.updateMedicine
  );
  router.get('/store/batches', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.listBatches);
  router.post(
    '/store/batches/import-preview',
    requireAuth(['store_owner']),
    validateBody(batchImportPreviewSchema),
    storeController.importPreview
  );
  router.post(
    '/store/batches/import-commit',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(batchImportCommitSchema),
    storeController.importCommit
  );
  router.post(
    '/store/batches/:id/adjust',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(batchAdjustSchema),
    storeController.adjustBatch
  );

  // POS & Invoices
  router.post(
    '/store/pos/commit',
    requireAuth(['store_owner', 'pharmacist', 'counter_staff']),
    requireVerifiedOrg(),
    validateBody(posCommitSchema),
    storeController.commitPosSale
  );
  router.get('/store/invoices', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.listInvoices);
  router.get('/store/invoices/by-key/:key', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.getInvoiceByKey);
  router.get('/store/invoices/:id', requireAuth(['store_owner', 'pharmacist', 'counter_staff']), storeController.getInvoice);
  router.post(
    '/store/invoices/:id/reverse',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(invoiceReverseSchema),
    storeController.reverseInvoice
  );

  // Rx Queue (Pharmacist Authority Gate)
  router.get(
    '/store/rx-queue',
    requireAuth(['store_owner', 'pharmacist', 'counter_staff']),
    requireRxAuthorized(),
    storeController.getRxQueue
  );
  router.post(
    '/store/rx-queue/:rxId/decide',
    requireAuth(['store_owner', 'pharmacist']),
    requireRxAuthorized(),
    requireVerifiedOrg(),
    validateBody(rxDecisionSchema),
    storeController.decideRx
  );

  // Procurement
  router.get('/store/procurement', requireAuth(['store_owner', 'pharmacist']), storeController.getProcurement);
  router.post(
    '/store/procurement/orders',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(createPoSchema),
    storeController.createPo
  );
  router.post(
    '/store/procurement/orders/:id/submit',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    storeController.submitPo
  );
  router.post(
    '/store/procurement/orders/:id/accept-change',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    storeController.acceptPoChange
  );
  router.post(
    '/store/procurement/orders/:id/cancel',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    storeController.cancelPo
  );
  router.post(
    '/store/procurement/orders/:id/receive',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(receivePoSchema),
    storeController.receivePo
  );

  // Reports, Expenses & Staff
  router.get('/store/reports', requireAuth(['store_owner', 'pharmacist']), storeController.getReports);
  router.post(
    '/store/expenses',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(createExpenseSchema),
    storeController.recordExpense
  );
  router.post(
    '/store/staff/invite',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(inviteStaffSchema),
    storeController.inviteStaff
  );
  router.patch(
    '/store/staff/:id',
    requireAuth(['store_owner']),
    requireVerifiedOrg(),
    validateBody(updateStaffSchema),
    storeController.updateStaff
  );

  // Patient Portal
  router.get('/patient/reservations', requireAuth(['patient']), portalController.listPatientReservations);
  router.post(
    '/patient/reservations',
    rateLimit(20, 60_000),
    requireAuth(['patient']),
    validateBody(createReservationSchema),
    portalController.createPatientReservation
  );
  router.post('/patient/reservations/:id/cancel', requireAuth(['patient']), portalController.cancelPatientReservation);

  // Wholesaler Portal
  router.get('/wholesaler/dashboard', requireAuth(['wholesaler']), portalController.getWholesalerDashboard);
  router.post(
    '/wholesaler/offers',
    requireAuth(['wholesaler']),
    requireVerifiedOrg(),
    validateBody(createOfferSchema),
    portalController.publishOffer
  );
  router.post(
    '/wholesaler/orders/:id/respond',
    requireAuth(['wholesaler']),
    requireVerifiedOrg(),
    validateBody(respondPoSchema),
    portalController.respondToOrder
  );
  router.post(
    '/wholesaler/orders/:id/dispatch',
    requireAuth(['wholesaler']),
    requireVerifiedOrg(),
    validateBody(dispatchPoSchema),
    portalController.dispatchOrder
  );

  // Platform Admin Portal
  router.get('/admin/overview', requireAuth(['admin']), portalController.getAdminOverview);
  router.post(
    '/admin/partners/:id/decide',
    requireAuth(['admin']),
    validateBody(partnerDecisionSchema),
    portalController.decidePartner
  );
  router.post(
    '/admin/licenses/record',
    requireAuth(['admin']),
    validateBody(recordLicenseSchema),
    portalController.recordLicense
  );
  router.patch(
    '/admin/tickets/:id',
    requireAuth(['admin']),
    validateBody(updateTicketSchema),
    portalController.updateTicket
  );
  router.patch(
    '/admin/users/:id',
    requireAuth(['admin']),
    validateBody(adminUpdateUserSchema),
    portalController.adminUpdateUser
  );

  // Shared Alerts & Tickets
  router.get('/alerts', requireAuth(), portalController.listAlertsAndTickets);
  router.post('/alerts/:id/read', requireAuth(), portalController.markAlertRead);
  router.post('/tickets', requireAuth(), validateBody(createTicketSchema), portalController.createTicket);

  return router;
}
