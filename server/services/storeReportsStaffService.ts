import type { OperatingExpense, Organization, SaleInvoice, UserRecord } from '../../src/types';
import { withDbTransaction } from '../config/database';
import {
  OperatingExpenseModel,
  SaleInvoiceModel,
  SessionModel,
  UserModel,
} from '../models';
import { appendAuditEvent, toSafeUser } from '../repositories/base';
import { badRequest, conflict, notFound } from '../utils/AppError';
import { generateId, hashPassword } from '../utils/crypto';
import { getTodayIsoDate } from '../utils/inventory';

export async function getStoreReports(tenantId: string) {
  const [invoices, expenses, staffDocs] = await Promise.all([
    SaleInvoiceModel.find({ tenantId }).lean<SaleInvoice[]>(),
    OperatingExpenseModel.find({ tenantId }).sort({ createdAt: -1 }).lean<OperatingExpense[]>(),
    UserModel.find({ tenantId }).lean<UserRecord[]>(),
  ]);

  const committed = invoices.filter((i) => i.status === 'committed');
  const reversedCount = invoices.filter((i) => i.status === 'reversed').length;

  const totalRevenueInr = Number(committed.reduce((s, i) => s + i.totalInr, 0).toFixed(2));
  const totalBatchCostInr = Number(
    committed
      .reduce((s, i) => s + i.lines.reduce((ls, l) => ls + l.qty * l.unitCostInr, 0), 0)
      .toFixed(2)
  );
  const grossMarginInr = Number((totalRevenueInr - totalBatchCostInr).toFixed(2));
  const marginPercent =
    totalRevenueInr > 0 ? Number(((grossMarginInr / totalRevenueInr) * 100).toFixed(1)) : 0;

  const activeExpensesInr = Number(
    expenses
      .filter((e) => e.status === 'recorded')
      .reduce((s, e) => s + e.amountInr, 0)
      .toFixed(2)
  );
  const netOperatingEstimateInr = Number((grossMarginInr - activeExpensesInr).toFixed(2));

  return {
    summary: {
      committedCount: committed.length,
      reversedCount,
      totalRevenueInr,
      totalBatchCostInr,
      grossMarginInr,
      marginPercent,
      activeExpensesInr,
      netOperatingEstimateInr,
    },
    expenses,
    staff: staffDocs.map(toSafeUser),
  };
}

export async function recordStoreExpense(
  org: Organization,
  actor: UserRecord,
  input: { category: string; description: string; amountInr: number; date?: string },
  correlationId?: string
): Promise<OperatingExpense> {
  return withDbTransaction(async (session) => {
    const id = generateId('EXP');
    const created: OperatingExpense = {
      id,
      tenantId: org.id,
      category: input.category,
      description: input.description,
      amountInr: input.amountInr,
      date: input.date || getTodayIsoDate(),
      status: 'recorded',
      actorName: actor.name,
      createdAt: new Date().toISOString(),
    };
    await OperatingExpenseModel.create([{ _id: id, ...created }], { session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'license_finance',
        action: 'expense_recorded',
        entityType: 'expense',
        entityId: created.id,
        summary: `Recorded operating expense ₹${input.amountInr.toFixed(2)} (${input.category})`,
        outcome: 'success',
        correlationId,
      },
      session
    );
    return created;
  });
}

export async function inviteStoreStaff(
  org: Organization,
  actor: UserRecord,
  input: {
    name: string;
    email: string;
    phone?: string;
    role: 'pharmacist' | 'counter_staff';
    registrationNumber?: string;
  },
  correlationId?: string
) {
  const email = input.email.trim().toLowerCase();

  return withDbTransaction(async (session) => {
    const dup = await UserModel.findOne({ email }).session(session).lean();
    if (dup) throw conflict('Email already registered on platform.');

    const { hash, salt } = hashPassword('medistock-demo');
    const id = generateId('USR');
    const user: UserRecord = {
      id,
      name: input.name,
      email,
      phone: input.phone || '+91 98230 00000',
      role: input.role,
      tenantId: org.id,
      passwordHash: hash,
      passwordSalt: salt,
      isActive: true,
      rxAuthorized: input.role === 'pharmacist',
      registrationNumber: input.role === 'pharmacist' ? input.registrationNumber : undefined,
      notificationPrefs: { lowStock: false, nearExpiry: true, reservations: true, procurement: false },
      createdAt: new Date().toISOString(),
    };
    await UserModel.create([{ _id: id, ...user }], { session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'identity_access',
        action: 'staff_invited',
        entityType: 'user',
        entityId: user.id,
        summary: `Invited ${user.name} as ${input.role}${user.rxAuthorized ? ` (Reg ${input.registrationNumber})` : ''}`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return toSafeUser(user);
  });
}

export async function updateStoreStaff(
  org: Organization,
  actor: UserRecord,
  staffId: string,
  input: { isActive?: boolean; rxAuthorized?: boolean },
  correlationId?: string
) {
  if (staffId === actor.id) {
    throw badRequest('Cannot revoke your own owner account.');
  }

  return withDbTransaction(async (session) => {
    const target = await UserModel.findOne({ id: staffId, tenantId: org.id }).session(session);
    if (!target) throw notFound('Staff member not found.');

    if (input.isActive !== undefined) {
      target.isActive = input.isActive;
      if (!target.isActive) {
        await SessionModel.deleteMany({ userId: target.id }, { session });
      }
    }
    if (input.rxAuthorized !== undefined && target.role === 'pharmacist') {
      target.rxAuthorized = input.rxAuthorized;
    }
    await target.save({ session });

    await appendAuditEvent(
      {
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        tenantId: org.id,
        family: 'identity_access',
        action: target.isActive ? 'staff_updated' : 'staff_revoked',
        entityType: 'user',
        entityId: target.id,
        summary: `${target.isActive ? 'Updated' : 'Revoked'} staff access for ${target.name}`,
        outcome: 'success',
        correlationId,
      },
      session
    );

    return toSafeUser(target.toObject() as UserRecord);
  });
}
