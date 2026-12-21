import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { AppError } from './errorHandler';

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const message = firstIssue?.message || 'Invalid request payload';
      next(new AppError(400, 'VALIDATION_ERROR', message, parsed.error.flatten()));
      return;
    }
    req.body = parsed.data;
    next();
  };
}
