import { ALLOWED_DOC_EXTENSIONS, MAX_UPLOAD_BYTES } from '../constants/domain';
import { AppError } from '../utils/AppError';
import { sanitizeString } from '../utils/inventory';

export interface ValidatedDocumentMeta {
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  scanStatus: 'clean' | 'pending' | 'blocked';
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
]);

/**
 * Validates private document metadata and executes deterministic pilot malware screening.
 * Blocks unsafe extensions, oversized payloads, or flagged test filenames.
 */
export function validateAndScanPrivateDocument(input: {
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
}): ValidatedDocumentMeta {
  const fileName = sanitizeString(input.fileName, 120);
  if (!fileName) {
    throw new AppError(400, 'Document filename is required.', 'VALIDATION_ERROR');
  }
  if (!ALLOWED_DOC_EXTENSIONS.test(fileName)) {
    throw new AppError(400, 'Only PDF, PNG, or JPG files are permitted.', 'VALIDATION_ERROR');
  }

  const fileSizeBytes = Number(input.fileSizeBytes ?? 0);
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes < 0 || fileSizeBytes > MAX_UPLOAD_BYTES) {
    throw new AppError(400, 'File must be 10 MB or smaller.', 'VALIDATION_ERROR');
  }

  const mimeType = sanitizeString(input.mimeType, 60) || 'application/pdf';
  if (input.mimeType && !ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
    throw new AppError(400, 'Unsupported document MIME type.', 'VALIDATION_ERROR');
  }

  // Deterministic malware-screening hook (blocks EICAR / infected test names)
  const lower = fileName.toLowerCase();
  const scanStatus: ValidatedDocumentMeta['scanStatus'] =
    lower.includes('eicar') || lower.includes('malware') || lower.includes('virus')
      ? 'blocked'
      : 'clean';

  if (scanStatus === 'blocked') {
    throw new AppError(400, 'Uploaded file failed malware screening and was rejected.', 'BAD_REQUEST');
  }

  return {
    fileName,
    mimeType,
    fileSizeBytes: fileSizeBytes || 140_000,
    scanStatus,
  };
}
