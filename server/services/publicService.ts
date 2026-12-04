import type {
  BatchStock,
  MedicineMaster,
  Organization,
  PublicAvailabilityResult,
} from '../../src/types';
import { LAUNCH_AREAS, LAUNCH_CITY } from '../constants/domain';
import { BatchStockModel, MedicineMasterModel, OrganizationModel } from '../models';
import { getAvailableQty, sanitizeString } from '../utils/inventory';
import { expireStaleHolds } from './outboxService';

export async function getPublicAvailability(queryInput: {
  q?: string;
  area?: string;
}): Promise<{
  city: string;
  areas: string[];
  verifiedStoreCount: number;
  verifiedWholesalerCount: number;
  results: PublicAvailabilityResult[];
}> {
  await expireStaleHolds();

  const q = sanitizeString(queryInput.q, 100).toLowerCase();
  const area = sanitizeString(queryInput.area, 100);

  const storeFilter: Record<string, unknown> = { type: 'store', status: 'verified' };
  if (area && area !== 'All Pune') {
    storeFilter.area = area;
  }

  const [verifiedStores, verifiedWholesalerCount] = await Promise.all([
    OrganizationModel.find(storeFilter).lean<Organization[]>(),
    OrganizationModel.countDocuments({ type: 'wholesaler', status: 'verified' }),
  ]);

  const storeIds = verifiedStores.map((s) => s.id);
  const storeMap = new Map(verifiedStores.map((s) => [s.id, s]));

  const [medicines, batches] =
    storeIds.length > 0
      ? await Promise.all([
          MedicineMasterModel.find({ tenantId: { $in: storeIds }, isActive: true }).lean<
            MedicineMaster[]
          >(),
          BatchStockModel.find({ tenantId: { $in: storeIds } }).lean<BatchStock[]>(),
        ])
      : [[], []];

  const batchesByStoreMed = new Map<string, BatchStock[]>();
  for (const b of batches) {
    const key = `${b.tenantId}:${b.medicineId}`;
    const arr = batchesByStoreMed.get(key) || [];
    arr.push(b);
    batchesByStoreMed.set(key, arr);
  }

  const results: PublicAvailabilityResult[] = [];
  const nowMs = Date.now();

  for (const med of medicines) {
    const org = storeMap.get(med.tenantId);
    if (!org) continue;

    if (q) {
      const hay = `${med.name} ${med.genericName} ${med.strength} ${med.form}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const medBatches = batchesByStoreMed.get(`${org.id}:${med.id}`) || [];
    const totalAvailable = medBatches.reduce((sum, b) => sum + getAvailableQty(b), 0);

    let availabilityBand: PublicAvailabilityResult['availabilityBand'] = 'Unavailable';
    if (totalAvailable >= 15) availabilityBand = 'Available';
    else if (totalAvailable > 0) availabilityBand = 'Limited';

    const lastUpdatedMs = Math.max(
      new Date(org.updatedAt).getTime(),
      ...medBatches.map((b) => new Date(b.updatedAt).getTime()),
      0
    );
    const stale = nowMs - lastUpdatedMs > 60 * 60 * 1000;

    // Allowlisted public projection: NO unitCostInr, NO exact batch qty, NO patient identity
    results.push({
      storeId: org.id,
      storeName: org.name,
      area: org.area,
      address: org.address,
      medicineId: med.id,
      medicineName: med.name,
      genericName: med.genericName,
      strength: med.strength,
      form: med.form,
      packSize: med.packSize,
      mrpInr: med.mrpInr,
      rxRequired: med.restriction !== 'OTC',
      availabilityBand,
      updatedAt: new Date(lastUpdatedMs || Date.now()).toISOString(),
      stale,
    });
  }

  const rank = { Available: 0, Limited: 1, Unavailable: 2 };
  results.sort((a, b) => rank[a.availabilityBand] - rank[b.availabilityBand]);

  return {
    city: LAUNCH_CITY,
    areas: [...LAUNCH_AREAS],
    verifiedStoreCount: verifiedStores.length,
    verifiedWholesalerCount,
    results,
  };
}
