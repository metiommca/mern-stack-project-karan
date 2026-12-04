export type ErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UNPROCESSABLE_ENTITY'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface FieldError {
  field: string;
  message: string;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly errors: FieldError[];

  constructor(
    statusCode: number,
    message: string,
    code: ErrorCode = 'BAD_REQUEST',
    errors: FieldError[] = []
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.errors = errors;
  }
}

export function badRequest(message: string, errors: FieldError[] = []): AppError {
  return new AppError(400, message, 'BAD_REQUEST', errors);
}

export function unauthorized(message: string): AppError {
  return new AppError(401, message, 'UNAUTHORIZED');
}

export function forbidden(message: string): AppError {
  return new AppError(403, message, 'FORBIDDEN');
}

export function notFound(message: string): AppError {
  return new AppError(404, message, 'NOT_FOUND');
}

export function conflict(message: string): AppError {
  return new AppError(409, message, 'CONFLICT');
}
