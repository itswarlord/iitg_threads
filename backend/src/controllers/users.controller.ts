import { type OnboardingInput, RESERVED_HANDLES, type UpdateProfileInput } from '@shared';
import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { NotificationModel } from '../models/Notification';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import {
  getCachedProfile,
  invalidateProfile,
  setCachedProfile,
} from '../services/cache.service';
import { POST_POPULATE_PATHS } from '../services/feed.service';
import { createNotification } from '../services/notification.service';
import { getUserProfileSignals, recordUserSignal } from '../services/userContext.service';
import { logger } from '../utils/logger';
import { serializePost, serializeUser } from '../utils/serialize';

const PROFILE_TABS = new Set(['posts', 'replies', 'likes']);

async function countPostsByAuthorIds(authorIds: mongoose.Types.ObjectId[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (authorIds.length === 0) return counts;

  const rows = await PostModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    {
      $match: {
        author: { $in: authorIds },
        deletedAt: null,
        aiStatus: { $ne: 'failed' },
      },
    },
    { $group: { _id: '$author', count: { $sum: 1 } } },
  ]);

  for (const row of rows) {
    counts.set(String(row._id), row.count);
  }
  return counts;
}

function buildFlairUpdate(fields: {
  hostel?: string;
  branch?: string;
  yearLabel?: string;
}): { set: Record<string, unknown>; unset: Record<string, 1> } {
  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};
  for (const key of ['hostel', 'branch', 'yearLabel'] as const) {
    const val = fields[key];
    if (val === undefined) continue;
    if (val === '') unset[key] = 1;
    else set[key] = val;
  }
  return { set, unset };
}

export async function onboarding(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const viewerId = req.user!.id;
    if (req.user!.onboarded) {
      throw new AppError(409, 'ALREADY_ONBOARDED', 'Onboarding already completed');
    }
    const { name, handle, bio, followUserIds, hostel, branch, yearLabel } =
      req.body as OnboardingInput;

    if (RESERVED_HANDLES.has(handle)) {
      throw new AppError(400, 'RESERVED_HANDLE', 'This handle is reserved');
    }

    const handleTaken = await UserModel.exists({ handle, _id: { $ne: viewerId } });
    if (handleTaken) {
      throw new AppError(409, 'HANDLE_TAKEN', 'Handle is already taken');
    }

    const previousHandle = req.user!.handle;
    const validFollowIds = Array.from(
      new Set(
        followUserIds.filter((id) => id !== viewerId && mongoose.isValidObjectId(id)),
      ),
    );

    const followedHandles: string[] = [];
    if (validFollowIds.length > 0) {
      const targets = await UserModel.find({ _id: { $in: validFollowIds } })
        .select('_id handle followers')
        .lean();

      const targetIds = targets.map((t) => t._id);
      for (const t of targets) {
        if (t.handle) followedHandles.push(t.handle);
      }
      if (targetIds.length > 0) {
        await UserModel.updateOne(
          { _id: viewerId },
          { $addToSet: { following: { $each: targetIds } } },
        );
        await UserModel.updateMany(
          { _id: { $in: targetIds } },
          { $addToSet: { followers: viewerId } },
        );

        const newFollowNotifications = targets
          .filter((t) => !t.followers.some((f) => String(f) === viewerId))
          .map((t) => ({
            recipient: t._id,
            actor: viewerId,
            type: 'follow' as const,
            post: null,
          }));

        if (newFollowNotifications.length > 0) {
          try {
            await NotificationModel.insertMany(newFollowNotifications);
          } catch (notifErr) {
            logger.warn('[ERROR]', 'Failed to create onboarding follow notifications', {
              error: notifErr instanceof Error ? notifErr.message : String(notifErr),
            });
          }
        }
      }
    }

    const flair = buildFlairUpdate({ hostel, branch, yearLabel });
    const updatedUser = await UserModel.findByIdAndUpdate(
      viewerId,
      {
        $set: {
          name,
          handle,
          bio,
          onboarded: true,
          ...flair.set,
        },
        ...(Object.keys(flair.unset).length > 0 ? { $unset: flair.unset } : {}),
      },
      { new: true, runValidators: true },
    )
      .select('+rollNumber')
      .lean();

    if (!updatedUser) {
      throw new AppError(404, 'NOT_FOUND', 'User not found');
    }

    const handlesToInvalidate = new Set([previousHandle, updatedUser.handle, ...followedHandles]);
    await Promise.all(Array.from(handlesToInvalidate).map((h) => invalidateProfile(h)));

    const countMap = await countPostsByAuthorIds([updatedUser._id]);
    res.status(200).json({
      user: serializeUser(updatedUser, viewerId, countMap.get(viewerId) ?? 0, true),
    });
  } catch (err) {
    next(err);
  }
}

export async function suggestions(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(20, Math.max(1, Math.trunc(rawLimit))) : 5;

    const viewer = await UserModel.findById(viewerId)
      .select('following branch hostel')
      .lean();
    if (!viewer) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }

    const [candidates, signals] = await Promise.all([
      UserModel.find({
        _id: { $ne: viewer._id, $nin: viewer.following },
        $or: [{ onboarded: true }, { isAI: true }],
      })
        .sort({ isAI: -1, createdAt: -1 })
        .limit(30)
        .lean(),
      getUserProfileSignals(viewerId),
    ]);

    const mutedAuthors = new Set(
      signals.mutedKeys.filter((k) => k.startsWith('author:')).map((k) => k.slice(7)),
    );

    const scoreCandidate = (u: (typeof candidates)[number]): number => {
      const base = (u.followers?.length ?? 0) + (u.isAI ? 0.5 : 0);
      if (!signals.personalizeFeed) return base;
      const handleKey = (u.handle ?? '').toLowerCase();
      if (mutedAuthors.has(handleKey)) return -1000;
      const graphBoost =
        (signals.authorScores[String(u._id)] ?? signals.authorScores[handleKey] ?? 0) * 4;
      const branchBoost = viewer.branch && u.branch === viewer.branch ? 2 : 0;
      const hostelBoost = viewer.hostel && u.hostel === viewer.hostel ? 1 : 0;
      return base + graphBoost + branchBoost + hostelBoost;
    };

    candidates.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

    const selected = candidates.slice(0, limit);
    const countMap = await countPostsByAuthorIds(selected.map((u) => u._id));

    res.status(200).json({
      users: selected.map((u) => serializeUser(u, viewerId, countMap.get(String(u._id)) ?? 0)),
    });
  } catch (err) {
    next(err);
  }
}

export async function getProfile(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawHandle = String(req.params.handle ?? '');
    const handle = rawHandle.trim().toLowerCase().replace(/^@/, '');
    if (!handle) {
      throw new AppError(400, 'INVALID_HANDLE', 'Handle is required');
    }

    const rawTab = String(req.query.tab ?? '').trim().toLowerCase();
    if (rawTab && !PROFILE_TABS.has(rawTab)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid profile tab');
    }

    const viewerId = req.user?.id;
    const baseFilter = {
      deletedAt: null,
      aiStatus: { $ne: 'failed' },
    };

    const buildPostQuery = (targetId: string | mongoose.Types.ObjectId, tab: string) =>
      tab === 'posts'
        ? { ...baseFilter, author: targetId, parentPostId: null }
        : tab === 'replies'
          ? { ...baseFilter, author: targetId, parentPostId: { $ne: null } }
          : { ...baseFilter, likes: targetId };

    const cachedProfile = await getCachedProfile(handle);
    if (cachedProfile) {
      const effectiveTab = rawTab || (cachedProfile.isAI ? 'replies' : 'posts');
      logger.info('[CACHE HIT]', `profile:${handle}`);
      const [posts, followingExists] = await Promise.all([
        PostModel.find(buildPostQuery(cachedProfile.id, effectiveTab))
          .sort({ createdAt: -1 })
          .limit(50)
          .populate(POST_POPULATE_PATHS)
          .lean(),
        viewerId && viewerId !== cachedProfile.id
          ? UserModel.exists({ _id: cachedProfile.id, followers: viewerId })
          : Promise.resolve(null),
      ]);

      res.status(200).json({
        user: {
          ...cachedProfile,
          isFollowing: viewerId ? Boolean(followingExists) : undefined,
        },
        posts: posts.map((post) => serializePost(post, viewerId)),
        tab: effectiveTab,
      });
      return;
    }

    const targetUser = await UserModel.findOne({ handle }).lean();
    if (!targetUser) {
      throw new AppError(404, 'NOT_FOUND', 'User not found');
    }

    const effectiveTab = rawTab || (targetUser.isAI ? 'replies' : 'posts');
    logger.info('[CACHE MISS]', `profile:${handle}`);

    const [posts, countMap] = await Promise.all([
      PostModel.find(buildPostQuery(targetUser._id, effectiveTab))
        .sort({ createdAt: -1 })
        .limit(50)
        .populate(POST_POPULATE_PATHS)
        .lean(),
      countPostsByAuthorIds([targetUser._id]),
    ]);

    const userDto = serializeUser(targetUser, viewerId, countMap.get(String(targetUser._id)) ?? 0);
    await setCachedProfile(targetUser.handle, userDto);

    res.status(200).json({
      user: userDto,
      posts: posts.map((post) => serializePost(post, viewerId)),
      tab: effectiveTab,
    });
  } catch (err) {
    next(err);
  }
}

export async function updateProfile(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const { name, bio, hostel, branch, yearLabel } = req.body as UpdateProfileInput;

    const flair = buildFlairUpdate({ hostel, branch, yearLabel });
    const setFields: Record<string, unknown> = { ...flair.set };
    if (name !== undefined) setFields.name = name;
    if (bio !== undefined) setFields.bio = bio;

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(setFields).length > 0) updateDoc.$set = setFields;
    if (Object.keys(flair.unset).length > 0) updateDoc.$unset = flair.unset;

    const updatedUser = await UserModel.findByIdAndUpdate(
      viewerId,
      updateDoc,
      { new: true, runValidators: true },
    )
      .select('+rollNumber')
      .lean();

    if (!updatedUser) {
      throw new AppError(404, 'NOT_FOUND', 'User not found');
    }

    await invalidateProfile(updatedUser.handle);

    const countMap = await countPostsByAuthorIds([updatedUser._id]);
    res.status(200).json({
      user: serializeUser(updatedUser, viewerId, countMap.get(viewerId) ?? 0, true),
    });
  } catch (err) {
    next(err);
  }
}

export async function followToggle(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const viewerId = req.user!.id;
    const targetId = String(req.params.id ?? '').trim();

    if (!mongoose.isValidObjectId(targetId)) {
      throw new AppError(400, 'INVALID_ID', 'Invalid user id');
    }

    if (targetId === viewerId) {
      throw new AppError(400, 'SELF_FOLLOW', 'You cannot follow yourself');
    }

    const targetExists = await UserModel.exists({ _id: targetId });
    if (!targetExists) {
      throw new AppError(404, 'NOT_FOUND', 'User not found');
    }

    const pullResult = await UserModel.updateOne(
      { _id: targetId, followers: viewerId },
      { $pull: { followers: viewerId } },
    );

    let following: boolean;
    if (pullResult.modifiedCount > 0) {
      await UserModel.updateOne({ _id: viewerId }, { $pull: { following: targetId } });
      following = false;
    } else {
      await UserModel.updateOne({ _id: targetId }, { $addToSet: { followers: viewerId } });
      await UserModel.updateOne({ _id: viewerId }, { $addToSet: { following: targetId } });
      await createNotification({
        recipientId: targetId,
        actorId: viewerId,
        type: 'follow',
      });
      following = true;
    }

    const updatedTarget = await UserModel.findById(targetId).select('handle followers').lean();
    void recordUserSignal({
      userId: viewerId,
      type: following ? 'follow' : 'unfollow',
      targetUserId: targetId,
      targetHandle: updatedTarget?.handle,
    });
    await Promise.all([
      invalidateProfile(req.user!.handle),
      updatedTarget?.handle ? invalidateProfile(updatedTarget.handle) : Promise.resolve(),
    ]);
    res.status(200).json({
      following,
      followersCount: updatedTarget?.followers?.length ?? 0,
    });
  } catch (err) {
    next(err);
  }
}
