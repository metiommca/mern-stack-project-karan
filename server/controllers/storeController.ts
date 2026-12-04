import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middlewares/auth';
import * as rxService from '../services/rxService';
import * as storeInventoryService from '../services/storeInventoryService';
import * as storePosService from '../services/storePosService';
import * as storeProcurementService from '../services/storeProcurementService';
import * as storeReportsStaffService from '../services/storeReportsStaffService';
import { asyncHandler } from '../utils/asyncHandler';
import { sanitizeString } from '../utils/inventory';

export const getDashboard = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await storeInventoryService.getStoreDashboard(req.auth!.tenantId!);
  res.json(data);
});

export const listMedicines = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const medicines = await storeInventoryService.listMedicines(
    req.auth!.tenantId!,
    sanitizeString(req.query.q, 100)
  );
  res.json({ medicines });
});

export const createMedicine = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const medicine = await storeInventoryService.createMedicine(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ medicine });
});

export const updateMedicine = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const medicine = await storeInventoryService.updateMedicine(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ medicine });
});

export const listBatches = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await storeInventoryService.listStoreBatchesAndMovements(req.auth!.tenantId!);
  res.json(data);
});

export const importPreview = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await storeInventoryService.previewBatchImport(
    req.auth!.tenantId!,
    req.body.rows
  );
  res.json(data);
});

export const importCommit = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await storeInventoryService.commitBatchImport(
    req.verifiedOrg!,
    req.auth!.user,
    req.body.rows,
    req.correlationId
  );
  res.status(201).json(result);
});

export const adjustBatch = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const batch = await storeInventoryService.adjustBatch(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ batch });
});

export const commitPosSale = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invoice = await storePosService.commitPosSale(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ invoice });
});

export const listInvoices = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invoices = await storePosService.listStoreInvoices(req.auth!.tenantId!);
  res.json({ invoices });
});

export const getInvoice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invoice = await storePosService.getStoreInvoiceByIdOrKey(req.auth!.tenantId!, {
    id: String(req.params.id),
  });
  res.json({ invoice });
});

export const getInvoiceByKey = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invoice = await storePosService.getStoreInvoiceByIdOrKey(req.auth!.tenantId!, {
    idempotencyKey: String(req.params.key),
  });
  res.json({ invoice });
});

export const reverseInvoice = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const invoice = await storePosService.reverseStoreInvoice(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body.reason,
    req.correlationId
  );
  res.json({ invoice });
});

export const getRxQueue = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const queue = await rxService.getStoreRxQueue(
    req.auth!.tenantId!,
    req.auth!.user,
    req.correlationId
  );
  res.json({ queue });
});

export const decideRx = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await rxService.decideRxSubmission(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.rxId),
    req.body,
    req.correlationId
  );
  res.json(result);
});

export const getProcurement = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await storeProcurementService.getStoreProcurement(req.auth!.tenantId!);
  res.json(data);
});

export const createPo = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await storeProcurementService.createPurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ purchaseOrder });
});

export const submitPo = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await storeProcurementService.submitDraftPurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.correlationId
  );
  res.json({ purchaseOrder });
});

export const acceptPoChange = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await storeProcurementService.acceptPurchaseOrderChange(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.correlationId
  );
  res.json({ purchaseOrder });
});

export const cancelPo = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await storeProcurementService.cancelPurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    sanitizeString(req.body?.reason, 200),
    req.correlationId
  );
  res.json({ purchaseOrder });
});

export const receivePo = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const purchaseOrder = await storeProcurementService.receivePurchaseOrder(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body.lines,
    req.correlationId
  );
  res.json({ purchaseOrder });
});

export const getReports = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = await storeReportsStaffService.getStoreReports(req.auth!.tenantId!);
  res.json(data);
});

export const recordExpense = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const expense = await storeReportsStaffService.recordStoreExpense(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ expense });
});

export const inviteStaff = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const staffMember = await storeReportsStaffService.inviteStoreStaff(
    req.verifiedOrg!,
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.status(201).json({ staffMember });
});

export const updateStaff = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const staffMember = await storeReportsStaffService.updateStoreStaff(
    req.verifiedOrg!,
    req.auth!.user,
    String(req.params.id),
    req.body,
    req.correlationId
  );
  res.json({ staffMember });
});
