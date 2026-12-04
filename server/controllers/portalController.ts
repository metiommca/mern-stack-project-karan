import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth';
import * as adminService from '../services/adminService';
import * as alertTicketService from '../services/alertTicketService';
import * as patientService from '../services/patientService';
import * as wholesalerService from '../services/wholesalerService';
import { asyncHandler } from '../utils/asyncHandler';
import { sanitizeString } from '../utils/inventory';

// Patient
export const listPatientReservations = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const reservations = await patientService.listPatientReservations(req.auth!.user.id);
    res.json({ reservations });
  }
);

export const createPatientReservation = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const reservation = await patientService.createPatientReservation(
      req.auth!.user,
      req.body,
      req.correlationId
    );
    res.status(201).json({ reservation });
  }
);

export const cancelPatientReservation = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const reservation = await patientService.cancelPatientReservation(
      req.auth!.user,
      String(req.params.id),
      req.correlationId
    );
    res.json({ reservation });
  }
);

// Wholesaler
export const getWholesalerDashboard = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const data = await wholesalerService.getWholesalerDashboard(req.auth!.tenantId!);
    res.json(data);
  }
);

export const publishOffer = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const offer = await wholesalerService.publishWholesalerOffer(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ offer });
});

export const respondToOrder = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await wholesalerService.respondToPurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ purchaseOrder });
});

export const dispatchOrder = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await wholesalerService.dispatchPurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body.lines,
    req.correlationId
  );
  res.json({ purchaseOrder });
});

// Admin
export const getAdminOverview = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await adminService.getAdminOverview(sanitizeString(req.query.family, 40));
  res.json(data);
});

export const decidePartner = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const organization = await adminService.decidePartnerStatus(
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ organization });
});

export const recordLicense = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const organization = await adminService.recordStoreLicensePayment(
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.json({ organization });
});

export const updateTicket = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const ticket = await adminService.updateSupportTicket(
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ ticket });
});

export const adminUpdateUser = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const user = await adminService.adminUpdateUser(
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ user });
});

// Shared Alerts & Tickets
export const listAlertsAndTickets = asyncHandler(
  async (req: AuthenticatedRequest, res: Response) => {
    const data = await alertTicketService.listUserAlertsAndTickets(req.auth!.user);
    res.json(data);
  }
);

export const markAlertRead = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  await alertTicketService.markAlertRead(req.auth!.user, String(req.params.id));
  res.json({ ok: true });
});

export const createTicket = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const ticket = await alertTicketService.createSupportTicket(
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ ticket });
});
