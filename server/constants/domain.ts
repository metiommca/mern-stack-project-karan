export const LAUNCH_CITY = 'Pune';

export const LAUNCH_AREAS = [
  'All Pune',
  'Pune · Kothrud',
  'Pune · Shivajinagar',
  'Pune · Baner',
] as const;

export const ALLOWED_DOC_EXTENSIONS = /\.(pdf|png|jpg|jpeg)$/i;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB (NFR-19)

export const STORE_LICENSE_DEFAULT_INR = 4500;
export const DEFAULT_HOLD_MINUTES = 120;
export const NEAR_EXPIRY_DAYS_THRESHOLD = 30;

export const USER_ROLES = [
  'store_owner',
  'pharmacist',
  'counter_staff',
  'patient',
  'wholesaler',
  'admin',
] as const;

export const MEDICINE_FORMS = [
  'Tablet',
  'Capsule',
  'Syrup',
  'Injection',
  'Inhaler',
  'Ointment',
] as const;

export const RESTRICTION_POLICIES = ['OTC', 'RX_REQUIRED', 'UNDER_REVIEW'] as const;

export const PAYMENT_METHODS = ['UPI', 'Cash', 'Card'] as const;

export const AUDIT_FAMILIES = [
  'identity_access',
  'partner_eligibility',
  'stock_movement',
  'sale_reversal',
  'prescription',
  'procurement',
  'reservation',
  'license_finance',
  'data_config',
] as const;
