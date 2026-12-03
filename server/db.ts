import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AlertNotification,
  AuditEvent,
  BatchStatus,
  BatchStock,
  MedicineMaster,
  OperatingExpense,
  Organization,
  PrescriptionSubmission,
  PurchaseOrder,
  Reservation,
  SaleInvoice,
  StockMovement,
  SupportTicket,
  UserRecord,
  UserRole,
  WholesaleOffer,
} from '../src/types';

export interface SessionRecord {
  token: string;
  userId: string;
  role: UserRole;
  tenantId: string | null;
  mfaVerified: boolean;
  expiresAt: number;
}

export interface MfaChallenge {
  challengeId: string;
  userId: string;
  code: string;
  expiresAt: number;
}

export interface ResetTokenRecord {
  token: string;
  userId: string;
  expiresAt: number;
  used: boolean;
}

export interface DatabaseState {
  users: UserRecord[];
  organizations: Organization[];
  medicines: MedicineMaster[];
  batches: BatchStock[];
  movements: StockMovement[];
  offers: WholesaleOffer[];
  purchaseOrders: PurchaseOrder[];
  invoices: SaleInvoice[];
  reservations: Reservation[];
  prescriptions: PrescriptionSubmission[];
  tickets: SupportTicket[];
  alerts: AlertNotification[];
  expenses: OperatingExpense[];
  auditLogs: AuditEvent[];
  counters: {
    invoiceSeq: number;
    poSeq: number;
    rsvSeq: number;
    tktSeq: number;
    adjSeq: number;
  };
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DATA_FILE = path.join(DATA_DIR, 'medistock.json');

const SESSION_SIGNING_KEY = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function generateCorrelationId(): string {
  return `corr_${crypto.randomBytes(3).toString('hex')}`;
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

export function computeBatchStatus(batch: Pick<BatchStock, 'expiryDate' | 'physicalQty' | 'heldQty' | 'quarantinedQty' | 'status'>, nowDate = new Date()): BatchStatus {
  if (batch.status === 'quarantined' && batch.quarantinedQty > 0) {
    return 'quarantined';
  }
  const todayStr = nowDate.toISOString().slice(0, 10);
  if (batch.expiryDate < todayStr) {
    return 'expired';
  }
  const available = Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
  if (batch.physicalQty <= 0) {
    return 'depleted';
  }
  const expTime = new Date(batch.expiryDate + 'T23:59:59Z').getTime();
  const daysLeft = Math.ceil((expTime - nowDate.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft <= 30 && available > 0) {
    return 'near_expiry';
  }
  if (batch.quarantinedQty > 0 && available === 0) {
    return 'quarantined';
  }
  return 'eligible';
}

export function getAvailableQty(batch: BatchStock): number {
  const todayStr = new Date().toISOString().slice(0, 10);
  if (batch.expiryDate < todayStr || batch.status === 'expired' || batch.status === 'quarantined') {
    return 0;
  }
  return Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
}

function createInitialSeedState(): DatabaseState {
  const now = new Date();
  const isoNow = now.toISOString();
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
  const minsAhead = (m: number) => new Date(now.getTime() + m * 60_000).toISOString();
  const daysAhead = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10);
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10);

  const demoPass = hashPassword('medistock-demo');

  const organizations: Organization[] = [
    {
      id: 'TN-104',
      type: 'store',
      name: 'Asha Medical & Chemists',
      city: 'Pune',
      area: 'Pune · Kothrud',
      address: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      drugLicenseNumber: 'MH-PN2-204918',
      status: 'verified',
      documentName: 'Drug_License_2026_Asha.pdf',
      documentVerified: true,
      licenseStatus: 'paid',
      licenseAmountInr: 4500,
      licensePaymentRef: 'LIC-PN-2026-0104',
      lowStockThresholdDefault: 25,
      nearExpiryDaysDefault: 30,
      reservationHoldMinutes: 120,
      createdAt: daysAgo(45),
      updatedAt: minsAgo(4),
    },
    {
      id: 'TN-105',
      type: 'store',
      name: 'Sahyadri Pharmacy',
      city: 'Pune',
      area: 'Pune · Kothrud',
      address: '12, Near Karve Statue, Kothrud, Pune 411038',
      drugLicenseNumber: 'MH-PN2-205411',
      status: 'verified',
      documentName: 'Drug_License_2026_Sahyadri.pdf',
      documentVerified: true,
      licenseStatus: 'paid',
      licenseAmountInr: 4500,
      licensePaymentRef: 'LIC-PN-2026-0105',
      lowStockThresholdDefault: 20,
      nearExpiryDaysDefault: 30,
      reservationHoldMinutes: 120,
      createdAt: daysAgo(38),
      updatedAt: minsAgo(7),
    },
    {
      id: 'TN-106',
      type: 'store',
      name: 'Deccan Care Chemists',
      city: 'Pune',
      area: 'Pune · Shivajinagar',
      address: '88, Fergusson College Road, Shivajinagar, Pune 411004',
      drugLicenseNumber: 'MH-PN1-198220',
      status: 'verified',
      documentName: 'Drug_License_2026_Deccan.pdf',
      documentVerified: true,
      licenseStatus: 'unpaid',
      licenseAmountInr: 4500,
      lowStockThresholdDefault: 25,
      nearExpiryDaysDefault: 30,
      reservationHoldMinutes: 120,
      createdAt: daysAgo(20),
      updatedAt: minsAgo(11),
    },
    {
      id: 'TN-107',
      type: 'store',
      name: 'Navjeevan Chemists',
      city: 'Pune',
      area: 'Pune · Baner',
      address: '19, Baner High Street, Baner, Pune 411045',
      drugLicenseNumber: 'MH-PN2-209114',
      status: 'pending',
      documentName: 'Navjeevan_Form20_21.pdf',
      documentVerified: false,
      licenseStatus: 'unpaid',
      licenseAmountInr: 4500,
      lowStockThresholdDefault: 25,
      nearExpiryDaysDefault: 30,
      reservationHoldMinutes: 120,
      createdAt: daysAgo(2),
      updatedAt: minsAgo(35),
    },
    {
      id: 'WH-201',
      type: 'wholesaler',
      name: 'MedLine Wholesale',
      city: 'Pune',
      area: 'Pune · Shivajinagar',
      address: 'Plot 14, Pharma Market Yard, Shivajinagar, Pune',
      drugLicenseNumber: 'MH-WH-114209',
      status: 'verified',
      documentName: 'MedLine_Wholesale_20B.pdf',
      documentVerified: true,
      licenseStatus: 'waived',
      licenseAmountInr: 0,
      lowStockThresholdDefault: 0,
      nearExpiryDaysDefault: 0,
      reservationHoldMinutes: 0,
      createdAt: daysAgo(60),
      updatedAt: minsAgo(15),
    },
    {
      id: 'WH-202',
      type: 'wholesaler',
      name: 'Sahyadri Distributors',
      city: 'Pune',
      area: 'Pune · Kothrud',
      address: 'Unit 8, Vanaz Industrial Estate, Kothrud, Pune',
      drugLicenseNumber: 'MH-WH-116890',
      status: 'verified',
      documentName: 'Sahyadri_Dist_20B.pdf',
      documentVerified: true,
      licenseStatus: 'waived',
      licenseAmountInr: 0,
      lowStockThresholdDefault: 0,
      nearExpiryDaysDefault: 0,
      reservationHoldMinutes: 0,
      createdAt: daysAgo(50),
      updatedAt: minsAgo(120),
    },
    {
      id: 'WH-203',
      type: 'wholesaler',
      name: 'Deccan Pharma Supply',
      city: 'Pune',
      area: 'Pune · Baner',
      address: 'Balewadi Logistics Park, Baner, Pune',
      drugLicenseNumber: 'MH-WH-118001',
      status: 'verified',
      documentName: 'Deccan_Supply_20B.pdf',
      documentVerified: true,
      licenseStatus: 'waived',
      licenseAmountInr: 0,
      lowStockThresholdDefault: 0,
      nearExpiryDaysDefault: 0,
      reservationHoldMinutes: 0,
      createdAt: daysAgo(40),
      updatedAt: minsAgo(1440),
    },
    {
      id: 'WH-204',
      type: 'wholesaler',
      name: 'Western MedSupply',
      city: 'Pune',
      area: 'Pune · Shivajinagar',
      address: 'Block C, Wakdewadi Depot, Shivajinagar, Pune',
      drugLicenseNumber: 'MH-WH-118402',
      status: 'pending',
      documentName: 'WesternMed_20B_21B.pdf',
      documentVerified: false,
      licenseStatus: 'waived',
      licenseAmountInr: 0,
      lowStockThresholdDefault: 0,
      nearExpiryDaysDefault: 0,
      reservationHoldMinutes: 0,
      createdAt: daysAgo(1),
      updatedAt: minsAgo(55),
    },
  ];

  const users: UserRecord[] = [
    {
      id: 'USR-OWNER-1',
      name: 'Asha Deshmukh',
      email: 'asha@ashamedical.in',
      phone: '+91 98230 11204',
      role: 'store_owner',
      tenantId: 'TN-104',
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: false, // Owner alone is NOT pharmacist unless separately authorized!
      notificationPrefs: { lowStock: true, nearExpiry: true, reservations: true, procurement: true },
      createdAt: daysAgo(45),
    },
    {
      id: 'USR-PHARM-1',
      name: 'Rohan Joshi',
      email: 'rohan@ashamedical.in',
      phone: '+91 98230 11209',
      role: 'pharmacist',
      tenantId: 'TN-104',
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: true,
      registrationNumber: 'MSC-PH-48219',
      notificationPrefs: { lowStock: false, nearExpiry: true, reservations: true, procurement: false },
      createdAt: daysAgo(42),
    },
    {
      id: 'USR-STAFF-1',
      name: 'Kiran Patil',
      email: 'kiran@ashamedical.in',
      phone: '+91 98230 11215',
      role: 'counter_staff',
      tenantId: 'TN-104',
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: false,
      notificationPrefs: { lowStock: false, nearExpiry: false, reservations: true, procurement: false },
      createdAt: daysAgo(30),
    },
    {
      id: 'USR-PAT-1',
      name: 'Meera Joshi',
      email: 'meera@patient.in',
      phone: '+91 97654 22108',
      role: 'patient',
      tenantId: null,
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: false,
      notificationPrefs: { lowStock: false, nearExpiry: false, reservations: true, procurement: false },
      createdAt: daysAgo(25),
    },
    {
      id: 'USR-WHO-1',
      name: 'Vikram Patel',
      email: 'vikram@medlinewholesale.in',
      phone: '+91 98220 55401',
      role: 'wholesaler',
      tenantId: 'WH-201',
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: false,
      notificationPrefs: { lowStock: false, nearExpiry: false, reservations: false, procurement: true },
      createdAt: daysAgo(60),
    },
    {
      id: 'USR-ADM-1',
      name: 'Neha Sharma',
      email: 'neha@medistock.in',
      phone: '+91 98111 00410',
      role: 'admin',
      tenantId: null,
      passwordHash: demoPass.hash,
      passwordSalt: demoPass.salt,
      isActive: true,
      rxAuthorized: false,
      notificationPrefs: { lowStock: false, nearExpiry: false, reservations: false, procurement: true },
      createdAt: daysAgo(90),
    },
  ];

  const medicines: MedicineMaster[] = [
    {
      id: 'MED-MET-500',
      tenantId: 'TN-104',
      sku: 'SKU-MET-500',
      barcode: '890123400101',
      name: 'Metformin HCl 500mg Tablets',
      genericName: 'Metformin Hydrochloride',
      strength: '500mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 48.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 40,
      isActive: true,
      updatedAt: minsAgo(10),
    },
    {
      id: 'MED-AMX-500',
      tenantId: 'TN-104',
      sku: 'SKU-AMX-500',
      barcode: '890123400112',
      name: 'Amoxicillin 500mg Capsules',
      genericName: 'Amoxicillin Trihydrate',
      strength: '500mg',
      form: 'Capsule',
      packSize: '10 caps / strip',
      baseUnit: 'strip',
      mrpInr: 112.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 30,
      isActive: true,
      updatedAt: minsAgo(8),
    },
    {
      id: 'MED-PCM-650',
      tenantId: 'TN-104',
      sku: 'SKU-PCM-650',
      barcode: '890123400208',
      name: 'Paracetamol 650mg Tablets',
      genericName: 'Paracetamol',
      strength: '650mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 34.5,
      gstPercent: 12,
      restriction: 'OTC',
      minStockThreshold: 50,
      isActive: true,
      updatedAt: minsAgo(20),
    },
    {
      id: 'MED-TLM-40',
      tenantId: 'TN-104',
      sku: 'SKU-TLM-40',
      barcode: '890123400305',
      name: 'Telmisartan 40mg Tablets',
      genericName: 'Telmisartan',
      strength: '40mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 92.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 40,
      isActive: true,
      updatedAt: minsAgo(15),
    },
    {
      id: 'MED-ATV-10',
      tenantId: 'TN-104',
      sku: 'SKU-ATV-10',
      barcode: '890123400419',
      name: 'Atorvastatin 10mg Tablets',
      genericName: 'Atorvastatin Calcium',
      strength: '10mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 74.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 35,
      isActive: true,
      updatedAt: minsAgo(30),
    },
    {
      id: 'MED-AZI-250',
      tenantId: 'TN-104',
      sku: 'SKU-AZI-250',
      barcode: '890123400522',
      name: 'Azithromycin 250mg Tablets',
      genericName: 'Azithromycin',
      strength: '250mg',
      form: 'Tablet',
      packSize: '6 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 78.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 25,
      isActive: true,
      updatedAt: minsAgo(40),
    },
    {
      id: 'MED-CET-10',
      tenantId: 'TN-104',
      sku: 'SKU-CET-10',
      barcode: '890123400610',
      name: 'Cetirizine 10mg Tablets',
      genericName: 'Cetirizine Hydrochloride',
      strength: '10mg',
      form: 'Tablet',
      packSize: '10 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 22.0,
      gstPercent: 12,
      restriction: 'OTC',
      minStockThreshold: 30,
      isActive: true,
      updatedAt: minsAgo(60),
    },
    // Other stores' public catalog records for Patient discovery
    {
      id: 'MED-SAH-AMX',
      tenantId: 'TN-105',
      sku: 'SKU-AMX-500',
      barcode: '890123400112',
      name: 'Amoxicillin 500mg Capsules',
      genericName: 'Amoxicillin Trihydrate',
      strength: '500mg',
      form: 'Capsule',
      packSize: '10 caps / strip',
      baseUnit: 'strip',
      mrpInr: 112.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 20,
      isActive: true,
      updatedAt: minsAgo(7),
    },
    {
      id: 'MED-DEC-ATV',
      tenantId: 'TN-106',
      sku: 'SKU-ATV-10',
      barcode: '890123400419',
      name: 'Atorvastatin 10mg Tablets',
      genericName: 'Atorvastatin Calcium',
      strength: '10mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 74.0,
      gstPercent: 12,
      restriction: 'RX_REQUIRED',
      minStockThreshold: 25,
      isActive: true,
      updatedAt: minsAgo(11),
    },
    {
      id: 'MED-DEC-PCM',
      tenantId: 'TN-106',
      sku: 'SKU-PCM-650',
      barcode: '890123400208',
      name: 'Paracetamol 650mg Tablets',
      genericName: 'Paracetamol',
      strength: '650mg',
      form: 'Tablet',
      packSize: '15 tabs / strip',
      baseUnit: 'strip',
      mrpInr: 34.5,
      gstPercent: 12,
      restriction: 'OTC',
      minStockThreshold: 30,
      isActive: true,
      updatedAt: minsAgo(11),
    },
  ];

  const batches: BatchStock[] = [
    {
      id: 'BAT-AMX-204',
      tenantId: 'TN-104',
      medicineId: 'MED-AMX-500',
      lotNumber: 'AMX-204',
      expiryDate: daysAhead(18),
      physicalQty: 44,
      heldQty: 2,
      quarantinedQty: 0,
      unitCostInr: 82.0,
      status: 'near_expiry',
      receivedAt: daysAgo(90),
      updatedAt: minsAgo(18),
    },
    {
      id: 'BAT-AMX-318',
      tenantId: 'TN-104',
      medicineId: 'MED-AMX-500',
      lotNumber: 'AMX-318',
      expiryDate: daysAhead(240),
      physicalQty: 60,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 84.0,
      status: 'eligible',
      receivedAt: daysAgo(15),
      updatedAt: daysAgo(15),
    },
    {
      id: 'BAT-MET-8821',
      tenantId: 'TN-104',
      medicineId: 'MED-MET-500',
      lotNumber: 'MET-8821',
      expiryDate: daysAhead(258),
      physicalQty: 246,
      heldQty: 6,
      quarantinedQty: 0,
      unitCostInr: 36.2,
      status: 'eligible',
      receivedAt: daysAgo(25),
      updatedAt: minsAgo(32),
    },
    {
      id: 'BAT-PCM-410',
      tenantId: 'TN-104',
      medicineId: 'MED-PCM-650',
      lotNumber: 'PCM-410',
      expiryDate: daysAhead(340),
      physicalQty: 180,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 23.5,
      status: 'eligible',
      receivedAt: daysAgo(20),
      updatedAt: daysAgo(20),
    },
    {
      id: 'BAT-TLM-112',
      tenantId: 'TN-104',
      medicineId: 'MED-TLM-40',
      lotNumber: 'TLM-112',
      expiryDate: daysAhead(190),
      physicalQty: 12,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 68.5,
      status: 'eligible',
      receivedAt: daysAgo(45),
      updatedAt: minsAgo(40),
    },
    {
      id: 'BAT-ATV-205',
      tenantId: 'TN-104',
      medicineId: 'MED-ATV-10',
      lotNumber: 'ATV-205',
      expiryDate: daysAhead(210),
      physicalQty: 55,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 52.0,
      status: 'eligible',
      receivedAt: daysAgo(30),
      updatedAt: daysAgo(30),
    },
    {
      id: 'BAT-AZI-109',
      tenantId: 'TN-104',
      medicineId: 'MED-AZI-250',
      lotNumber: 'AZI-109',
      expiryDate: daysAhead(120),
      physicalQty: 8,
      heldQty: 0,
      quarantinedQty: 8,
      unitCostInr: 54.0,
      quarantineReason: 'Damaged outer seal on inspection',
      status: 'quarantined',
      receivedAt: daysAgo(12),
      updatedAt: minsAgo(25),
    },
    {
      id: 'BAT-CET-441',
      tenantId: 'TN-104',
      medicineId: 'MED-CET-10',
      lotNumber: 'CET-441',
      expiryDate: daysAhead(220),
      physicalQty: 120,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 14.5,
      status: 'eligible',
      receivedAt: daysAgo(10),
      updatedAt: daysAgo(10),
    },
    // Sahyadri Pharmacy & Deccan Care batches for discovery
    {
      id: 'BAT-SAH-AMX',
      tenantId: 'TN-105',
      medicineId: 'MED-SAH-AMX',
      lotNumber: 'AMX-509',
      expiryDate: daysAhead(180),
      physicalQty: 6,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 84.0,
      status: 'eligible',
      receivedAt: daysAgo(20),
      updatedAt: minsAgo(7),
    },
    {
      id: 'BAT-DEC-ATV',
      tenantId: 'TN-106',
      medicineId: 'MED-DEC-ATV',
      lotNumber: 'ATV-701',
      expiryDate: daysAhead(260),
      physicalQty: 90,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 52.0,
      status: 'eligible',
      receivedAt: daysAgo(14),
      updatedAt: minsAgo(11),
    },
    {
      id: 'BAT-DEC-PCM',
      tenantId: 'TN-106',
      medicineId: 'MED-DEC-PCM',
      lotNumber: 'PCM-802',
      expiryDate: daysAhead(300),
      physicalQty: 110,
      heldQty: 0,
      quarantinedQty: 0,
      unitCostInr: 23.0,
      status: 'eligible',
      receivedAt: daysAgo(14),
      updatedAt: minsAgo(11),
    },
  ];

  const movements: StockMovement[] = [
    {
      id: 'MOV-1001',
      tenantId: 'TN-104',
      medicineId: 'MED-MET-500',
      medicineName: 'Metformin HCl 500mg Tablets',
      batchId: 'BAT-MET-8821',
      lotNumber: 'MET-8821',
      type: 'SALE',
      delta: -2,
      physicalAfter: 246,
      referenceId: 'INV-1083',
      reason: 'Counter sale committed via POS',
      actorId: 'USR-PHARM-1',
      actorName: 'Rohan Joshi',
      createdAt: minsAgo(32),
    },
    {
      id: 'MOV-1002',
      tenantId: 'TN-104',
      medicineId: 'MED-AZI-250',
      medicineName: 'Azithromycin 250mg Tablets',
      batchId: 'BAT-AZI-109',
      lotNumber: 'AZI-109',
      type: 'QUARANTINE',
      delta: -8,
      physicalAfter: 8,
      referenceId: 'ADJ-0192',
      reason: 'Damaged outer seal on shelf inspection',
      actorId: 'USR-OWNER-1',
      actorName: 'Asha Deshmukh',
      createdAt: minsAgo(25),
    },
    {
      id: 'MOV-1003',
      tenantId: 'TN-104',
      medicineId: 'MED-AMX-500',
      medicineName: 'Amoxicillin 500mg Capsules',
      batchId: 'BAT-AMX-204',
      lotNumber: 'AMX-204',
      type: 'RESERVATION_HOLD',
      delta: -2,
      physicalAfter: 44,
      referenceId: 'RSV-9041',
      reason: 'Patient pickup hold requested pending Rx review',
      actorId: 'USR-PAT-1',
      actorName: 'Meera Joshi',
      createdAt: minsAgo(18),
    },
  ];

  const offers: WholesaleOffer[] = [
    {
      id: 'OFR-101',
      wholesalerId: 'WH-201',
      wholesalerName: 'MedLine Wholesale',
      medicineName: 'Metformin HCl 500mg Tablets',
      genericName: 'Metformin Hydrochloride',
      strength: '500mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 36.2,
      availableQty: 400,
      validUntil: daysAhead(14),
      status: 'active',
      updatedAt: minsAgo(45),
    },
    {
      id: 'OFR-102',
      wholesalerId: 'WH-202',
      wholesalerName: 'Sahyadri Distributors',
      medicineName: 'Metformin HCl 500mg Tablets',
      genericName: 'Metformin Hydrochloride',
      strength: '500mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 38.0,
      availableQty: 250,
      validUntil: daysAhead(10),
      status: 'active',
      updatedAt: minsAgo(120),
    },
    {
      id: 'OFR-103',
      wholesalerId: 'WH-203',
      wholesalerName: 'Deccan Pharma Supply',
      medicineName: 'Metformin HCl 500mg Tablets',
      genericName: 'Metformin Hydrochloride',
      strength: '500mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 39.4,
      availableQty: 40,
      validUntil: daysAhead(4),
      status: 'active',
      updatedAt: minsAgo(1440),
    },
    {
      id: 'OFR-104',
      wholesalerId: 'WH-201',
      wholesalerName: 'MedLine Wholesale',
      medicineName: 'Telmisartan 40mg Tablets',
      genericName: 'Telmisartan',
      strength: '40mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 68.5,
      availableQty: 320,
      validUntil: daysAhead(16),
      status: 'active',
      updatedAt: minsAgo(30),
    },
    {
      id: 'OFR-105',
      wholesalerId: 'WH-201',
      wholesalerName: 'MedLine Wholesale',
      medicineName: 'Amoxicillin 500mg Capsules',
      genericName: 'Amoxicillin Trihydrate',
      strength: '500mg',
      packSize: '10 caps / strip',
      unitPriceInr: 84.0,
      availableQty: 180,
      validUntil: daysAhead(8),
      status: 'active',
      updatedAt: minsAgo(60),
    },
    {
      id: 'OFR-106',
      wholesalerId: 'WH-202',
      wholesalerName: 'Sahyadri Distributors',
      medicineName: 'Telmisartan 40mg Tablets',
      genericName: 'Telmisartan',
      strength: '40mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 69.0,
      availableQty: 200,
      validUntil: daysAhead(12),
      status: 'active',
      updatedAt: minsAgo(90),
    },
    {
      id: 'OFR-107',
      wholesalerId: 'WH-201',
      wholesalerName: 'MedLine Wholesale',
      medicineName: 'Paracetamol 650mg Tablets',
      genericName: 'Paracetamol',
      strength: '650mg',
      packSize: '15 tabs / strip',
      unitPriceInr: 23.0,
      availableQty: 600,
      validUntil: daysAhead(20),
      status: 'active',
      updatedAt: minsAgo(25),
    },
  ];

  const purchaseOrders: PurchaseOrder[] = [
    {
      id: 'PO-419',
      poNumber: 'PO-2026-0419',
      buyerTenantId: 'TN-104',
      buyerName: 'Asha Medical & Chemists',
      buyerArea: 'Kothrud',
      supplierTenantId: 'WH-201',
      supplierName: 'MedLine Wholesale',
      status: 'dispatched',
      quotedTotalInr: 8600.0,
      lines: [
        {
          id: 'POL-419-1',
          offerId: 'OFR-104',
          medicineId: 'MED-TLM-40',
          medicineName: 'Telmisartan 40mg Tablets',
          packSize: '15 tabs / strip',
          orderedQty: 80,
          quotedUnitPriceInr: 68.5,
          dispatchedQty: 80,
          dispatchedLot: 'TLM-902',
          dispatchedExpiry: daysAhead(520),
          receivedQty: 0,
          rejectedQty: 0,
        },
        {
          id: 'POL-419-2',
          medicineId: 'MED-ATV-10',
          medicineName: 'Atorvastatin 10mg Tablets',
          packSize: '15 tabs / strip',
          orderedQty: 60,
          quotedUnitPriceInr: 52.0,
          dispatchedQty: 58,
          dispatchedLot: 'ATV-314',
          dispatchedExpiry: daysAhead(290),
          receivedQty: 0,
          rejectedQty: 0,
        },
      ],
      createdAt: daysAgo(2),
      updatedAt: minsAgo(50),
    },
    {
      id: 'PO-422',
      poNumber: 'PO-2026-0422',
      buyerTenantId: 'TN-105',
      buyerName: 'Sahyadri Pharmacy',
      buyerArea: 'Kothrud',
      supplierTenantId: 'WH-201',
      supplierName: 'MedLine Wholesale',
      status: 'submitted',
      quotedTotalInr: 18420.0,
      lines: [
        {
          id: 'POL-422-1',
          offerId: 'OFR-101',
          medicineName: 'Metformin HCl 500mg Tablets',
          packSize: '15 tabs / strip',
          orderedQty: 300,
          quotedUnitPriceInr: 36.2,
          dispatchedQty: 0,
          receivedQty: 0,
          rejectedQty: 0,
        },
        {
          id: 'POL-422-2',
          offerId: 'OFR-105',
          medicineName: 'Amoxicillin 500mg Capsules',
          packSize: '10 caps / strip',
          orderedQty: 90,
          quotedUnitPriceInr: 84.0,
          dispatchedQty: 0,
          receivedQty: 0,
          rejectedQty: 0,
        },
      ],
      createdAt: minsAgo(110),
      updatedAt: minsAgo(110),
    },
    {
      id: 'PO-420',
      poNumber: 'PO-2026-0420',
      buyerTenantId: 'TN-106',
      buyerName: 'Deccan Care Chemists',
      buyerArea: 'FC Road',
      supplierTenantId: 'WH-201',
      supplierName: 'MedLine Wholesale',
      status: 'acknowledged',
      quotedTotalInr: 11950.0,
      lines: [
        {
          id: 'POL-420-1',
          offerId: 'OFR-104',
          medicineName: 'Telmisartan 40mg Tablets',
          packSize: '15 tabs / strip',
          orderedQty: 100,
          quotedUnitPriceInr: 68.5,
          dispatchedQty: 0,
          receivedQty: 0,
          rejectedQty: 0,
        },
        {
          id: 'POL-420-2',
          offerId: 'OFR-107',
          medicineName: 'Paracetamol 650mg Tablets',
          packSize: '15 tabs / strip',
          orderedQty: 220,
          quotedUnitPriceInr: 23.0,
          dispatchedQty: 0,
          receivedQty: 0,
          rejectedQty: 0,
        },
      ],
      createdAt: daysAgo(1),
      updatedAt: minsAgo(240),
    },
  ];

  const invoices: SaleInvoice[] = [
    {
      id: 'SALE-1083',
      invoiceNumber: 'INV-1083',
      tenantId: 'TN-104',
      storeName: 'Asha Medical & Chemists',
      storeAddress: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      drugLicenseNumber: 'MH-PN2-204918',
      idempotencyKey: 'POS-9839',
      lines: [
        {
          medicineId: 'MED-MET-500',
          medicineName: 'Metformin HCl 500mg Tablets',
          batchId: 'BAT-MET-8821',
          lotNumber: 'MET-8821',
          expiryDate: daysAhead(258),
          qty: 2,
          unitPriceInr: 48.0,
          unitCostInr: 36.2,
          gstPercent: 12,
          lineTotalInr: 96.0,
          rxRequired: true,
        },
      ],
      subtotalInr: 96.0,
      gstIncludedInr: 10.29,
      totalInr: 96.0,
      paymentMethod: 'UPI',
      status: 'committed',
      rxApprovedByName: 'Rohan Joshi',
      staffId: 'USR-PHARM-1',
      staffName: 'Rohan Joshi',
      createdAt: minsAgo(32),
    },
    {
      id: 'SALE-1082',
      invoiceNumber: 'INV-1082',
      tenantId: 'TN-104',
      storeName: 'Asha Medical & Chemists',
      storeAddress: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      drugLicenseNumber: 'MH-PN2-204918',
      idempotencyKey: 'POS-9835',
      lines: [
        {
          medicineId: 'MED-PCM-650',
          medicineName: 'Paracetamol 650mg Tablets',
          batchId: 'BAT-PCM-410',
          lotNumber: 'PCM-410',
          expiryDate: daysAhead(340),
          qty: 4,
          unitPriceInr: 34.5,
          unitCostInr: 23.5,
          gstPercent: 12,
          lineTotalInr: 138.0,
          rxRequired: false,
        },
        {
          medicineId: 'MED-CET-10',
          medicineName: 'Cetirizine 10mg Tablets',
          batchId: 'BAT-CET-441',
          lotNumber: 'CET-441',
          expiryDate: daysAhead(220),
          qty: 2,
          unitPriceInr: 22.0,
          unitCostInr: 14.5,
          gstPercent: 12,
          lineTotalInr: 44.0,
          rxRequired: false,
        },
      ],
      subtotalInr: 182.0,
      gstIncludedInr: 19.5,
      totalInr: 182.0,
      paymentMethod: 'Cash',
      status: 'committed',
      staffId: 'USR-STAFF-1',
      staffName: 'Kiran Patil',
      createdAt: minsAgo(95),
    },
  ];

  const prescriptions: PrescriptionSubmission[] = [
    {
      id: 'RX-9041',
      reservationId: 'RSV-9041',
      tenantId: 'TN-104',
      patientId: 'USR-PAT-1',
      patientName: 'Meera Joshi',
      fileName: 'Dr_Kulkarni_Rx_02Dec.pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 284120,
      scanStatus: 'clean',
      doctorSummary: 'Dr. S. Kulkarni Clinic · Pune (Reg. #MMC-44912)',
      fileContentPreview: 'Rx: Cap. Amoxicillin 500mg — 1 cap TID x 7 days (20 caps / 2 strips). Patient: Meera Joshi.',
      status: 'pending',
      uploadedAt: minsAgo(18),
    },
    {
      id: 'RX-9044',
      reservationId: 'RSV-9044',
      tenantId: 'TN-104',
      patientId: 'USR-PAT-2',
      patientName: 'Vikramaditya Rao',
      fileName: 'Rx_Diabetes_Care_Nov.png',
      mimeType: 'image/png',
      fileSizeBytes: 412900,
      scanStatus: 'clean',
      doctorSummary: 'Deccan Endocrine Centre · Pune (Reg. #MMC-51023)',
      fileContentPreview: 'Rx: Tab. Metformin HCl 500mg — 1 tab BD x 45 days (3 strips). Patient: Vikramaditya Rao.',
      status: 'pending',
      uploadedAt: minsAgo(12),
    },
  ];

  const reservations: Reservation[] = [
    {
      id: 'RSV-9041',
      refCode: 'RSV-9041',
      tenantId: 'TN-104',
      storeName: 'Asha Medical & Chemists',
      storeArea: 'Pune · Kothrud',
      storeAddress: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      patientId: 'USR-PAT-1',
      patientName: 'Meera Joshi',
      items: [
        {
          medicineId: 'MED-AMX-500',
          medicineName: 'Amoxicillin 500mg Capsules',
          strength: '500mg',
          packSize: '10 caps / strip',
          qty: 2,
          rxRequired: true,
          allocatedBatchId: 'BAT-AMX-204',
          allocatedLot: 'AMX-204',
          unitPriceInr: 112.0,
        },
      ],
      status: 'awaiting_rx',
      rxRequired: true,
      prescriptionId: 'RX-9041',
      createdAt: minsAgo(18),
      updatedAt: minsAgo(18),
    },
    {
      id: 'RSV-9044',
      refCode: 'RSV-9044',
      tenantId: 'TN-104',
      storeName: 'Asha Medical & Chemists',
      storeArea: 'Pune · Kothrud',
      storeAddress: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      patientId: 'USR-PAT-2',
      patientName: 'Vikramaditya Rao',
      items: [
        {
          medicineId: 'MED-MET-500',
          medicineName: 'Metformin HCl 500mg Tablets',
          strength: '500mg',
          packSize: '15 tabs / strip',
          qty: 3,
          rxRequired: true,
          allocatedBatchId: 'BAT-MET-8821',
          allocatedLot: 'MET-8821',
          unitPriceInr: 48.0,
        },
      ],
      status: 'awaiting_rx',
      rxRequired: true,
      prescriptionId: 'RX-9044',
      createdAt: minsAgo(12),
      updatedAt: minsAgo(12),
    },
    {
      id: 'RSV-9038',
      refCode: 'RSV-9038',
      tenantId: 'TN-104',
      storeName: 'Asha Medical & Chemists',
      storeArea: 'Pune · Kothrud',
      storeAddress: 'Shop 4, Paud Road, Kothrud, Pune 411038',
      patientId: 'USR-PAT-3',
      patientName: 'Siddharth Kulkarni',
      items: [
        {
          medicineId: 'MED-MET-500',
          medicineName: 'Metformin HCl 500mg Tablets',
          strength: '500mg',
          packSize: '15 tabs / strip',
          qty: 3,
          rxRequired: true,
          allocatedBatchId: 'BAT-MET-8821',
          allocatedLot: 'MET-8821',
          unitPriceInr: 48.0,
        },
      ],
      status: 'confirmed',
      rxRequired: true,
      holdExpiresAt: minsAhead(105),
      createdAt: minsAgo(40),
      updatedAt: minsAgo(15),
    },
  ];

  const tickets: SupportTicket[] = [
    {
      id: 'TKT-402',
      ticketCode: 'TKT-402',
      creatorId: 'USR-OWNER-1',
      creatorName: 'Asha Deshmukh',
      creatorRole: 'store_owner',
      tenantId: 'TN-104',
      category: 'PO / Delivery discrepancy',
      referenceId: 'PO-2026-0419',
      summary: 'Short delivery on PO-2026-0419 (2 strips Atorvastatin 10mg)',
      status: 'assigned',
      assignedTo: 'Neha Sharma',
      createdAt: minsAgo(42),
      updatedAt: minsAgo(20),
    },
    {
      id: 'TKT-389',
      ticketCode: 'TKT-389',
      creatorId: 'USR-OWNER-1',
      creatorName: 'Asha Deshmukh',
      creatorRole: 'store_owner',
      tenantId: 'TN-104',
      category: 'Invoice / POS retry',
      referenceId: 'INV-1079',
      summary: 'Barcode scanner prefix mapping updated for 13-digit EAN',
      status: 'resolved',
      assignedTo: 'Neha Sharma',
      resolutionNote: 'Scanner prefix profile confirmed; manual lookup verified.',
      createdAt: daysAgo(3),
      updatedAt: daysAgo(2),
    },
  ];

  const alerts: AlertNotification[] = [
    {
      id: 'ALT-1',
      tenantId: 'TN-104',
      severity: 'warning',
      category: 'near_expiry',
      title: 'Amoxicillin 500mg Capsules · Batch AMX-204',
      detail: '42 available strips expiring within 18 days. FEFO prioritized at counter.',
      referenceId: 'BAT-AMX-204',
      read: false,
      createdAt: minsAgo(40),
    },
    {
      id: 'ALT-2',
      tenantId: 'TN-104',
      severity: 'error',
      category: 'low_stock',
      title: 'Low stock · Telmisartan 40mg Tablets',
      detail: '12 strips left vs threshold 40. Suggested reorder: 80 strips.',
      referenceId: 'MED-TLM-40',
      read: false,
      createdAt: minsAgo(35),
    },
    {
      id: 'ALT-3',
      tenantId: 'TN-104',
      severity: 'info',
      category: 'po_dispatch',
      title: 'MedLine Wholesale delivery arrived · PO-2026-0419',
      detail: '2 line items awaiting verified batch & expiry check before stock credit.',
      referenceId: 'PO-419',
      read: false,
      createdAt: minsAgo(50),
    },
    {
      id: 'ALT-4',
      tenantId: 'TN-104',
      severity: 'warning',
      category: 'rx_pending',
      title: '2 patient reservations awaiting Rx review',
      detail: 'RSV-9041 (Meera Joshi) and RSV-9044 (Vikramaditya Rao) pending pharmacist check.',
      referenceId: 'RSV-9041',
      read: false,
      createdAt: minsAgo(12),
    },
  ];

  const expenses: OperatingExpense[] = [
    {
      id: 'EXP-101',
      tenantId: 'TN-104',
      category: 'Cold chain & utilities',
      description: 'Monthly pharmacy refrigeration & electricity bill',
      amountInr: 6850,
      date: daysAgo(5),
      status: 'recorded',
      actorName: 'Asha Deshmukh',
      createdAt: daysAgo(5),
    },
    {
      id: 'EXP-102',
      tenantId: 'TN-104',
      category: 'Counter supplies',
      description: 'Thermal invoice paper rolls & tamper-evident pickup bags',
      amountInr: 1420,
      date: daysAgo(2),
      status: 'recorded',
      actorName: 'Asha Deshmukh',
      createdAt: daysAgo(2),
    },
  ];

  const auditLogs: AuditEvent[] = [
    {
      id: 'AUD-1',
      correlationId: 'corr_8f21a',
      timestamp: minsAgo(15),
      actorId: 'USR-PHARM-1',
      actorName: 'Rohan Joshi',
      actorRole: 'pharmacist',
      tenantId: 'TN-104',
      family: 'prescription',
      action: 'rx_approved',
      entityType: 'reservation',
      entityId: 'RSV-9038',
      summary: 'rx_approved (RSV-9038 · Rx content masked)',
      outcome: 'success',
    },
    {
      id: 'AUD-2',
      correlationId: 'corr_8f19c',
      timestamp: minsAgo(25),
      actorId: 'USR-OWNER-1',
      actorName: 'Asha Deshmukh',
      actorRole: 'store_owner',
      tenantId: 'TN-104',
      family: 'stock_movement',
      action: 'batch_quarantined',
      entityType: 'batch',
      entityId: 'AZI-109',
      summary: 'batch_quarantined (AZI-109 · damaged seal)',
      outcome: 'success',
      reason: 'Damaged outer seal on shelf inspection',
    },
    {
      id: 'AUD-3',
      correlationId: 'corr_7c40e',
      timestamp: minsAgo(50),
      actorId: 'USR-WHO-1',
      actorName: 'Vikram Patel',
      actorRole: 'wholesaler',
      tenantId: 'WH-201',
      family: 'procurement',
      action: 'po_dispatched',
      entityType: 'purchase_order',
      entityId: 'PO-2026-0419',
      summary: 'po_dispatched (PO-2026-0419 · 2 lots dispatched; store stock unchanged)',
      outcome: 'success',
    },
  ];

  return {
    users,
    organizations,
    medicines,
    batches,
    movements,
    offers,
    purchaseOrders,
    invoices,
    reservations,
    prescriptions,
    tickets,
    alerts,
    expenses,
    auditLogs,
    counters: {
      invoiceSeq: 1084,
      poSeq: 423,
      rsvSeq: 9045,
      tktSeq: 403,
      adjSeq: 193,
    },
  };
}

class TransactionalStore {
  private state: DatabaseState;
  private sessions = new Map<string, SessionRecord>();
  private mfaChallenges = new Map<string, MfaChallenge>();
  private resetTokens = new Map<string, ResetTokenRecord>();
  private mutex: Promise<void> = Promise.resolve();

  constructor() {
    this.state = this.loadOrSeed();
  }

  private loadOrSeed(): DatabaseState {
    try {
      if (fs.existsSync(DATA_FILE)) {
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseState;
        if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.batches)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to clean seed if corrupted
    }
    const seeded = createInitialSeedState();
    this.persistSync(seeded);
    return seeded;
  }

  private persistSync(snapshot: DatabaseState) {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmp, DATA_FILE);
  }

  public getSnapshot(): DatabaseState {
    return this.state;
  }

  public async withTransaction<T>(fn: (db: DatabaseState) => T | Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      // Clone or mutate atomically with rollback on throw
      const backup = JSON.stringify(this.state);
      try {
        const result = await fn(this.state);
        this.persistSync(this.state);
        return result;
      } catch (err) {
        this.state = JSON.parse(backup) as DatabaseState;
        throw err;
      }
    } finally {
      release();
    }
  }

  public createSession(user: UserRecord, mfaVerified: boolean): SessionRecord {
    const payload = `${user.id}.${crypto.randomBytes(24).toString('hex')}`;
    const sig = crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(payload).digest('hex');
    const token = `${payload}.${sig}`;
    const record: SessionRecord = {
      token,
      userId: user.id,
      role: user.role,
      tenantId: user.tenantId,
      mfaVerified,
      expiresAt: Date.now() + 12 * 60 * 60 * 1000,
    };
    this.sessions.set(token, record);
    return record;
  }

  public getSession(token: string): SessionRecord | null {
    const rec = this.sessions.get(token);
    if (!rec) return null;
    if (Date.now() > rec.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    const user = this.state.users.find((u) => u.id === rec.userId);
    if (!user || !user.isActive) {
      this.sessions.delete(token);
      return null;
    }
    // Reflect current role/tenant revocation immediately
    rec.role = user.role;
    rec.tenantId = user.tenantId;
    return rec;
  }

  public revokeSession(token: string) {
    this.sessions.delete(token);
  }

  public revokeUserSessions(userId: string) {
    for (const [k, v] of this.sessions.entries()) {
      if (v.userId === userId) this.sessions.delete(k);
    }
  }

  public createMfaChallenge(userId: string): MfaChallenge {
    const challengeId = `mfa_${crypto.randomBytes(6).toString('hex')}`;
    const code = String(crypto.randomInt(100000, 999999));
    const challenge: MfaChallenge = {
      challengeId,
      userId,
      code,
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    this.mfaChallenges.set(challengeId, challenge);
    return challenge;
  }

  public verifyMfaChallenge(challengeId: string, code: string): UserRecord | null {
    const ch = this.mfaChallenges.get(challengeId);
    if (!ch) return null;
    if (Date.now() > ch.expiresAt) {
      this.mfaChallenges.delete(challengeId);
      return null;
    }
    if (ch.code !== code.trim()) return null;
    this.mfaChallenges.delete(challengeId);
    return this.state.users.find((u) => u.id === ch.userId && u.isActive) || null;
  }

  public createResetToken(userId: string): ResetTokenRecord {
    const token = `rst_${crypto.randomBytes(10).toString('hex')}`;
    const rec: ResetTokenRecord = {
      token,
      userId,
      expiresAt: Date.now() + 15 * 60 * 1000,
      used: false,
    };
    this.resetTokens.set(token, rec);
    return rec;
  }

  public consumeResetToken(token: string): UserRecord | null {
    const rec = this.resetTokens.get(token);
    if (!rec || rec.used || Date.now() > rec.expiresAt) return null;
    rec.used = true;
    return this.state.users.find((u) => u.id === rec.userId && u.isActive) || null;
  }

  public appendAudit(
    db: DatabaseState,
    event: Omit<AuditEvent, 'id' | 'timestamp' | 'correlationId'> & { correlationId?: string }
  ): AuditEvent {
    const entry: AuditEvent = {
      id: generateId('AUD'),
      correlationId: event.correlationId || generateCorrelationId(),
      timestamp: new Date().toISOString(),
      ...event,
    };
    db.auditLogs.unshift(entry);
    if (db.auditLogs.length > 500) db.auditLogs.length = 500;
    return entry;
  }

  public async expireStaleHolds(): Promise<number> {
    const nowMs = Date.now();
    const expired = this.state.reservations.filter(
      (r) => r.status === 'confirmed' && r.holdExpiresAt && new Date(r.holdExpiresAt).getTime() <= nowMs
    );
    if (expired.length === 0) return 0;

    return this.withTransaction((db) => {
      let count = 0;
      for (const rsv of db.reservations) {
        if (rsv.status === 'confirmed' && rsv.holdExpiresAt && new Date(rsv.holdExpiresAt).getTime() <= nowMs) {
          rsv.status = 'expired';
          rsv.updatedAt = new Date().toISOString();
          for (const item of rsv.items) {
            if (item.allocatedBatchId) {
              const batch = db.batches.find((b) => b.id === item.allocatedBatchId && b.tenantId === rsv.tenantId);
              if (batch && batch.heldQty >= item.qty) {
                batch.heldQty -= item.qty;
                batch.status = computeBatchStatus(batch);
                batch.updatedAt = new Date().toISOString();
                db.movements.unshift({
                  id: generateId('MOV'),
                  tenantId: rsv.tenantId,
                  medicineId: item.medicineId,
                  medicineName: item.medicineName,
                  batchId: batch.id,
                  lotNumber: batch.lotNumber,
                  type: 'RESERVATION_RELEASE',
                  delta: item.qty,
                  physicalAfter: batch.physicalQty,
                  referenceId: rsv.refCode,
                  reason: 'Hold window expired automatically (2h limit)',
                  actorId: 'SYSTEM',
                  actorName: 'Expiry Worker',
                  createdAt: new Date().toISOString(),
                });
              }
            }
          }
          this.appendAudit(db, {
            actorId: 'SYSTEM',
            actorName: 'Expiry Worker',
            actorRole: 'system',
            tenantId: rsv.tenantId,
            family: 'reservation',
            action: 'reservation_expired',
            entityType: 'reservation',
            entityId: rsv.refCode,
            summary: `reservation_expired (${rsv.refCode} · hold released)`,
            outcome: 'success',
          });
          count++;
        }
      }
      return count;
    });
  }
}

export const store = new TransactionalStore();
