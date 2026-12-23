import type { NotificationDTO, NotificationType } from '@shared';
import mongoose from 'mongoose';
import { NotificationModel } from '../models/Notification';
import { logger } from '../utils/logger';
import { type SerializableUserSummary, serializeUserSummary } from '../utils/serialize';

export interface CreateNotificationInput {
  recipientId: string;
  actorId: string;
  type: NotificationType;
  postId?: string | null;
}

interface PopulatedNotificationPost {
  _id: unknown;
  content?: string | null;
  deletedAt?: Date | string | null;
  aiStatus?: 'ok' | 'failed' | null;
}

function isPopulatedActor(actor: unknown): actor is SerializableUserSummary {
  return Boolean(
    actor &&
      typeof actor === 'object' &&
      '_id' in actor &&
      'handle' in actor &&
      'name' in actor,
  );
}

function isPopulatedPost(post: unknown): post is PopulatedNotificationPost {
  return Boolean(post && typeof post === 'object' && '_id' in post);
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

const TOGGLE_NOTIFICATION_TYPES = new Set<NotificationType>(['like', 'repost', 'follow']);

export async function createNotification(input: CreateNotificationInput): Promise<void> {
  const { recipientId, actorId, type, postId = null } = input;
  if (recipientId === actorId) return;

  try {
    if (TOGGLE_NOTIFICATION_TYPES.has(type)) {
      // timestamps: { createdAt: false } prevents Mongoose from moving createdAt to $setOnInsert.
      await NotificationModel.findOneAndUpdate(
        { recipient: recipientId, actor: actorId, type, post: postId },
        { $set: { read: false, createdAt: new Date() } },
        { upsert: true, timestamps: { createdAt: false } },
      );
    } else {
      await NotificationModel.create({
        recipient: recipientId,
        actor: actorId,
        type,
        post: postId,
      });
    }
  } catch (err) {
    logger.warn('[ERROR]', 'Failed to create notification', {
      type,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function getNotificationsForUser(
  userId: string,
  limit = 50,
): Promise<{ notifications: NotificationDTO[]; unreadCount: number }> {
  const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));

  const [docs, unreadCount] = await Promise.all([
    NotificationModel.find({ recipient: userId })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .populate('actor', '_id handle name isAI aiTag')
      .populate('post', '_id content deletedAt aiStatus')
      .lean(),
    NotificationModel.countDocuments({ recipient: userId, read: false }),
  ]);

  const notifications: NotificationDTO[] = [];
  for (const doc of docs) {
    if (!isPopulatedActor(doc.actor)) continue;

    let postId: string | null = null;
    let postPreview: string | undefined;

    if (isPopulatedPost(doc.post)) {
      postId = String(doc.post._id);
      if (doc.post.deletedAt) {
        postPreview = 'This post was deleted';
      } else if (doc.post.content) {
        postPreview = doc.post.content.slice(0, 120);
      }
    } else if (doc.post) {
      postId = String(doc.post);
    }

    notifications.push({
      id: String(doc._id),
      type: doc.type,
      actor: serializeUserSummary(doc.actor),
      postId,
      ...(postPreview !== undefined ? { postPreview } : {}),
      read: Boolean(doc.read),
      createdAt: toIsoString(doc.createdAt),
    });
  }

  return { notifications, unreadCount };
}

export async function markNotificationsRead(
  userId: string,
  ids?: string[],
): Promise<{ unreadCount: number }> {
  const filter: Record<string, unknown> = {
    recipient: userId,
    read: false,
  };

  if (ids && ids.length > 0) {
    const validIds = ids.filter((id) => mongoose.isValidObjectId(id));
    if (validIds.length > 0) {
      filter._id = { $in: validIds };
    } else {
      const unreadCount = await NotificationModel.countDocuments({ recipient: userId, read: false });
      return { unreadCount };
    }
  }

  await NotificationModel.updateMany(filter, { $set: { read: true } });
  const unreadCount = await NotificationModel.countDocuments({ recipient: userId, read: false });
  return { unreadCount };
}
