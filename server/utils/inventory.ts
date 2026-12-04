import type { BatchStatus, BatchStock } from '../../src/types';
import { NEAR_EXPIRY_DAYS_THRESHOLD } from '../constants/domain';

export function sanitizeString(val: unknown, maxLen = 200): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function getTodayIsoDate(nowDate = new Date()): string {
  return nowDate.toISOString().slice(0, 10);
}

export function computeBatchStatus(
  batch: Pick<BatchStock, 'expiryDate' | 'physicalQty' | 'heldQty' | 'quarantinedQty' | 'status'>,
  nowDate = new Date()
): BatchStatus {
  if (batch.status === 'quarantined' && batch.quarantinedQty > 0) {
    return 'quarantined';
  }
  const todayStr = getTodayIsoDate(nowDate);
  if (batch.expiryDate < todayStr) {
    return 'expired';
  }
  const available = Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
  if (batch.physicalQty <= 0) {
    return 'depleted';
  }
  const expTime = new Date(`${batch.expiryDate}T23:59:59Z`).getTime();
  const daysLeft = Math.ceil((expTime - nowDate.getTime()) / (1000 * 60 * 60 * 24));
  if (daysLeft <= NEAR_EXPIRY_DAYS_THRESHOLD && available > 0) {
    return 'near_expiry';
  }
  if (batch.quarantinedQty > 0 && available === 0) {
    return 'quarantined';
  }
  return 'eligible';
}

export function getAvailableQty(
  batch: Pick<BatchStock, 'expiryDate' | 'physicalQty' | 'heldQty' | 'quarantinedQty' | 'status'>,
  nowDate = new Date()
): number {
  const todayStr = getTodayIsoDate(nowDate);
  if (batch.expiryDate < todayStr || batch.status === 'expired' || batch.status === 'quarantined') {
    return 0;
  }
  return Math.max(0, batch.physicalQty - batch.heldQty - batch.quarantinedQty);
}
