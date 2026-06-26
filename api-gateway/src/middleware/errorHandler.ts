import { Request, Response, NextFunction } from 'express';

export interface AppError extends Error {
  statusCode?: number;
  code?: string;
  field?: string;
}

/**
 * Global error handling middleware.
 * Catches all errors and returns a consistent { error: { code, message } } format.
 */
export function errorHandler(
  err: AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  const statusCode = err.statusCode || 500;
  const code = err.code || 'INTERNAL_ERROR';
  const message = statusCode === 500
    ? 'An internal server error occurred'
    : err.message || 'An unexpected error occurred';

  // Log the error for debugging (don't expose to client)
  if (statusCode === 500) {
    console.error(`[ERROR] ${err.message}`, err.stack);
  }

  const errorResponse: { code: string; message: string; field?: string } = {
    code,
    message
  };

  if (err.field) {
    errorResponse.field = err.field;
  }

  res.status(statusCode).json({ error: errorResponse });
}
