import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { logger } from '../config/logger';
import { AppError, type ErrorCode } from '../utils/AppError';
import { generateCorrelationId } from '../utils/crypto';
import type { CorrelatedRequest } from './correlationId';

export function notFoundHandler(req: CorrelatedRequest, res: Response): void {
  const correlationId = req.correlationId || generateCorrelationId();
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND' satisfies ErrorCode,
    errors: [],
    correlationId,
  });
}

export function errorHandler(
  err: unknown,
  req: CorrelatedRequest,
  res: Response,
  _next: NextFunction
): void {
  const correlationId = req.correlationId || generateCorrelationId();

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error('Operational server error', {
        correlationId,
        path: req.originalUrl,
        method: req.method,
        code: err.code,
        message: err.message,
      });
    }
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      error: err.message,
      code: err.code,
      errors: err.errors,
      correlationId,
    });
    return;
  }

  // Handle MongoDB duplicate key errors cleanly
  const mongoErr = err as { code?: number; message?: string };
  if (mongoErr && mongoErr.code === 11000) {
    res.status(409).json({
      success: false,
      message: 'A record with this unique identifier already exists.',
      error: 'A record with this unique identifier already exists.',
      code: 'CONFLICT' satisfies ErrorCode,
      errors: [],
      correlationId,
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const errors = Object.values(err.errors).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    res.status(400).json({
      success: false,
      message: errors[0]?.message || 'Validation failed.',
      error: errors[0]?.message || 'Validation failed.',
      code: 'VALIDATION_ERROR' satisfies ErrorCode,
      errors,
      correlationId,
    });
    return;
  }

  // Unexpected errors: never leak internal details or stack traces
  logger.error('Unhandled backend error', {
    correlationId,
    path: req.originalUrl,
    method: req.method,
    errorName: err instanceof Error ? err.name : 'UnknownError',
    errorMessage: err instanceof Error ? err.message : String(err),
  });

  res.status(500).json({
    success: false,
    message: 'An unexpected server error occurred. Please retry or contact support.',
    error: 'An unexpected server error occurred. Please retry or contact support.',
    code: 'INTERNAL_ERROR' satisfies ErrorCode,
    errors: [],
    correlationId,
  });
}
