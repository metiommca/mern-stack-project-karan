import type { NextFunction, Request, Response } from 'express';
import { generateCorrelationId } from '../utils/crypto';

export interface CorrelatedRequest extends Request {
  correlationId?: string;
}

export function correlationIdMiddleware(
  req: CorrelatedRequest,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.headers['x-correlation-id'];
  const cid =
    typeof incoming === 'string' && incoming.trim().length > 0 && incoming.length <= 64
      ? incoming.trim()
      : generateCorrelationId();
  req.correlationId = cid;
  res.setHeader('X-Correlation-Id', cid);
  next();
}
