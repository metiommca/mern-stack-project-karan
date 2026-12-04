import type { NextFunction, Response } from 'express';
import type { Organization, UserRecord, UserRole } from '../../src/types';
import { OrganizationModel, SessionModel, UserModel } from '../models';
import { AppError, forbidden, notFound, unauthorized } from '../utils/AppError';
import { sha256, verifySessionSignature } from '../utils/crypto';
import type { CorrelatedRequest } from './correlationId';

export interface AuthContext {
  token: string;
  tokenHash: string;
  userId: string;
  role: UserRole;
  tenantId: string | null;
  mfaVerified: boolean;
  user: UserRecord;
}

export interface AuthenticatedRequest extends CorrelatedRequest {
  auth?: AuthContext;
  verifiedOrg?: Organization;
}

export function requireAuth(allowedRoles?: UserRole[]) {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
      if (!token) {
        return next(unauthorized('Authentication required.'));
      }
      if (!verifySessionSignature(token)) {
        return next(unauthorized('Session expired or revoked. Please sign in again.'));
      }

      const tokenHash = sha256(token);
      const session = await SessionModel.findOne({ tokenHash }).lean();
      if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
        if (session) {
          await SessionModel.deleteOne({ tokenHash });
        }
        return next(unauthorized('Session expired or revoked. Please sign in again.'));
      }

      const user = await UserModel.findOne({ id: session.userId, isActive: true }).lean<UserRecord>();
      if (!user) {
        await SessionModel.deleteOne({ tokenHash });
        return next(unauthorized('Account unavailable.'));
      }

      if (user.role === 'admin' && !session.mfaVerified) {
        return next(forbidden('Administrator MFA verification required.'));
      }

      if (allowedRoles && !allowedRoles.includes(user.role)) {
        return next(forbidden('Access denied for your role.'));
      }

      req.auth = {
        token,
        tokenHash,
        userId: user.id,
        role: user.role,
        tenantId: user.tenantId,
        mfaVerified: session.mfaVerified,
        user,
      };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export function requireVerifiedOrg() {
  return async (req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const tenantId = req.auth?.tenantId;
      if (!tenantId) {
        return next(forbidden('No organization scope associated with this account.'));
      }
      const org = await OrganizationModel.findOne({ id: tenantId }).lean<Organization>();
      if (!org) {
        return next(notFound('Organization not found.'));
      }
      if (org.status !== 'verified') {
        return next(
          new AppError(
            403,
            `Organization status is "${org.status}". Verified eligibility is required before transacting.`,
            'FORBIDDEN'
          )
        );
      }
      req.verifiedOrg = org;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export function requireRxAuthorized() {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    const user = req.auth?.user;
    if (!user || !user.rxAuthorized) {
      return next(
        forbidden(
          'Only verified, owner-authorized registered pharmacists may inspect or verify prescription submissions.'
        )
      );
    }
    return next();
  };
}
