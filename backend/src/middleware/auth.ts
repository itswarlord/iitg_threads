import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { UserModel } from '../models/User';
import type { AuthUser } from '../types/express';
import { AppError } from './errorHandler';

async function resolveAuthUser(req: Request): Promise<AuthUser | null> {
  const userIdHeader = req.header('x-user-id')?.trim();
  if (userIdHeader) {
    if (!mongoose.isValidObjectId(userIdHeader)) {
      return null;
    }
    const user = await UserModel.findById(userIdHeader)
      .select('_id handle username onboarded isAI')
      .lean();
    if (!user || user.isAI) return null;
    return {
      id: String(user._id),
      handle: user.handle,
      username: user.username,
      onboarded: Boolean(user.onboarded),
      isAI: Boolean(user.isAI),
    };
  }

  const handleHeader = req.header('x-user-handle')?.trim().toLowerCase().replace(/^@/, '');
  if (handleHeader) {
    const user = await UserModel.findOne({ handle: handleHeader })
      .select('_id handle username onboarded isAI')
      .lean();
    if (!user || user.isAI) return null;
    return {
      id: String(user._id),
      handle: user.handle,
      username: user.username,
      onboarded: Boolean(user.onboarded),
      isAI: Boolean(user.isAI),
    };
  }

  return null;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (!user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (user) {
      req.user = user;
    }
    next();
  } catch (err) {
    next(err);
  }
}
