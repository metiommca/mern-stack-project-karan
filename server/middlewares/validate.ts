import type { NextFunction, Request, Response } from 'express';
import { ZodError, type ZodType } from 'zod';
import { AppError } from '../utils/AppError';

export function validateBody<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      req.body = schema.parse(req.body ?? {});
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const errors = err.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          message: issue.message,
        }));
        const firstMsg = errors[0]?.message || 'Validation failed.';
        return next(new AppError(400, firstMsg, 'VALIDATION_ERROR', errors));
      }
      next(err);
    }
  };
}

export function validateQuery<T>(schema: ZodType<T>) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const parsed = schema.parse(req.query ?? {});
      Object.assign(req.query as Record<string, unknown>, parsed);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        const errors = err.issues.map((issue) => ({
          field: issue.path.join('.') || 'query',
          message: issue.message,
        }));
        return next(new AppError(400, errors[0]?.message || 'Invalid query parameters.', 'VALIDATION_ERROR', errors));
      }
      next(err);
    }
  };
}
