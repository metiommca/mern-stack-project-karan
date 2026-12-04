import type { Response } from 'express';
import { isDatabaseConnected } from '../config/database';
import type { AuthenticatedRequest } from '../middlewares/auth';
import * as authService from '../services/authService';
import * as publicService from '../services/publicService';
import { asyncHandler } from '../utils/asyncHandler';
import { sanitizeString } from '../utils/inventory';

export const healthCheck = asyncHandler(async (_req, res: Response) => {
  const connected = isDatabaseConnected();
  res.status(connected ? 200 : 503).json({
    ok: connected,
    db: connected ? 'connected' : 'disconnected',
    serverTime: new Date().toISOString(),
  });
});

export const getPublicAvailability = asyncHandler(async (req, res: Response) => {
  const data = await publicService.getPublicAvailability({
    q: sanitizeString(req.query.q, 100),
    area: sanitizeString(req.query.area, 100),
  });
  res.json(data);
});

export const login = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.login(req.body, req.correlationId);
  res.json(result);
});

export const verifyMfa = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.verifyMfa(req.body, req.correlationId);
  res.json(result);
});

export const register = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.registerUser(req.body, req.correlationId);
  res.status(201).json(result);
});

export const logout = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  if (req.auth) {
    await authService.logout(req.auth.tokenHash);
  }
  res.json({ ok: true });
});

export const recover = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.recoverCredentials(req.body.identifier, req.correlationId);
  res.json(result);
});

export const reset = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.resetPassword(req.body, req.correlationId);
  res.json(result);
});

export const me = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.getCurrentSessionInfo(req.auth!.user);
  res.json(result);
});

export const updateProfile = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.updateProfile(req.auth!.user.id, req.body, req.correlationId);
  res.json(result);
});

export const submitOnboarding = asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await authService.submitPartnerOnboarding(
    req.auth!.user,
    req.body,
    req.correlationId
  );
  res.json(result);
});
