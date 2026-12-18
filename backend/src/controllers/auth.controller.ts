import { type LoginInput, RESERVED_HANDLES, type SignupInput } from '@shared';
import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../middleware/errorHandler';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import { serializeUser } from '../utils/serialize';

async function generateTempHandle(username: string): Promise<string> {
  let base = username
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 14);

  if (base.length < 3 || RESERVED_HANDLES.has(base)) {
    base = `u_${base}`.slice(0, 14);
  }
  if (base.length < 3) {
    base = 'user';
  }

  const candidates = [base];
  for (let i = 0; i < 6; i += 1) {
    const suffix = Math.random().toString(36).slice(2, 6);
    candidates.push(`${base.slice(0, 15)}_${suffix}`);
  }

  for (const candidate of candidates) {
    if (RESERVED_HANDLES.has(candidate)) continue;
    const exists = await UserModel.exists({ handle: candidate });
    if (!exists) return candidate;
  }

  return `u_${Date.now().toString(36).slice(-8)}`;
}

async function countUserPosts(userId: unknown): Promise<number> {
  return PostModel.countDocuments({
    author: userId,
    deletedAt: null,
    aiStatus: { $ne: 'failed' },
  });
}

export async function signup(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { username, password } = req.body as SignupInput;

    const existing = await UserModel.exists({ username });
    if (existing) {
      throw new AppError(409, 'CONFLICT', 'Username is already taken');
    }

    const handle = await generateTempHandle(username);
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await UserModel.create({
      username,
      passwordHash,
      handle,
      name: username.slice(0, 50),
      bio: '',
      onboarded: false,
      isAI: false,
    });

    res.status(201).json({
      user: serializeUser(user, String(user._id), 0),
    });
  } catch (err) {
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { username, password } = req.body as LoginInput;
    const identifier = username.trim().toLowerCase().replace(/^@/, '');

    const user = await UserModel.findOne({
      $or: [{ username: identifier }, { handle: identifier }],
    }).select('+passwordHash');

    if (!user || user.isAI) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const matches = await bcrypt.compare(password, user.passwordHash);
    if (!matches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password');
    }

    const postsCount = await countUserPosts(user._id);
    res.status(200).json({
      user: serializeUser(user, String(user._id), postsCount),
    });
  } catch (err) {
    next(err);
  }
}

export async function me(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await UserModel.findById(req.user!.id).lean();
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const postsCount = await countUserPosts(user._id);
    res.status(200).json({
      user: serializeUser(user, req.user!.id, postsCount),
    });
  } catch (err) {
    next(err);
  }
}
