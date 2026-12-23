import mongoose from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockNotif = {
  create: vi.fn(),
  findOneAndUpdate: vi.fn(),
  find: vi.fn(),
  countDocuments: vi.fn(),
  updateMany: vi.fn(),
};

let lastLimit = 0;

vi.mock('../../backend/src/models/Notification', () => ({
  NotificationModel: {
    create: (doc: unknown) => mockNotif.create(doc),
    findOneAndUpdate: (filter: unknown, update: unknown, opts: unknown) =>
      mockNotif.findOneAndUpdate(filter, update, opts),
    countDocuments: (filter: unknown) => mockNotif.countDocuments(filter),
    updateMany: (filter: unknown, update: unknown) => mockNotif.updateMany(filter, update),
    find: (filter: unknown) => {
      const chain = {
        sort: () => chain,
        limit: (n: number) => {
          lastLimit = n;
          return chain;
        },
        populate: () => chain,
        lean: () => mockNotif.find(filter),
      };
      return chain;
    },
  },
}));

import {
  createNotification,
  getNotificationsForUser,
  markNotificationsRead,
} from '../../backend/src/services/notification.service';

describe('backend/src/services/notification.service.ts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lastLimit = 0;
  });

  it('skips self-notifications, deduplicates toggle notifications, and creates non-toggle notifications', async () => {
    await createNotification({ recipientId: 'u1', actorId: 'u1', type: 'like', postId: 'p1' });
    expect(mockNotif.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mockNotif.create).not.toHaveBeenCalled();

    await createNotification({ recipientId: 'u1', actorId: 'u2', type: 'follow' });
    expect(mockNotif.findOneAndUpdate).toHaveBeenCalledWith(
      { recipient: 'u1', actor: 'u2', type: 'follow', post: null },
      { $set: { read: false, createdAt: expect.any(Date) } },
      { upsert: true, timestamps: { createdAt: false } },
    );
    expect(mockNotif.create).not.toHaveBeenCalled();

    await createNotification({ recipientId: 'u1', actorId: 'u2', type: 'reply', postId: 'p1' });
    expect(mockNotif.create).toHaveBeenCalledWith({
      recipient: 'u1',
      actor: 'u2',
      type: 'reply',
      post: 'p1',
    });
  });

  it('swallows persistence errors and logs a warning without failing callers', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockNotif.findOneAndUpdate.mockRejectedValueOnce(new Error('db write failed'));

    await expect(
      createNotification({ recipientId: 'u1', actorId: 'u2', type: 'like', postId: 'p1' }),
    ).resolves.toBeUndefined();

    expect(warnSpy).toHaveBeenCalledWith('[ERROR] Failed to create notification', {
      type: 'like',
      error: 'db write failed',
    });
    warnSpy.mockRestore();
  });

  it('clamps limit, skips unpopulated actors, formats deleted previews, and truncates long previews', async () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    mockNotif.find.mockResolvedValueOnce([
      { _id: 'n0', type: 'like', actor: 'unpopulated-id', post: null, read: false, createdAt },
      {
        _id: 'n1',
        type: 'reply',
        actor: { _id: 'u2', handle: 'bob', name: 'Bob', isAI: false },
        post: { _id: 'p1', content: 'gone', deletedAt: createdAt },
        read: false,
        createdAt,
      },
      {
        _id: 'n2',
        type: 'mention',
        actor: { _id: 'u3', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
        post: { _id: 'p2', content: 'a'.repeat(160) },
        read: true,
        createdAt,
      },
    ]);
    mockNotif.countDocuments.mockResolvedValueOnce(1);

    const res = await getNotificationsForUser('u1', 999);
    expect(lastLimit).toBe(100);
    expect(res.unreadCount).toBe(1);
    expect(res.notifications).toHaveLength(2);
    expect(res.notifications[0].postPreview).toBe('This post was deleted');
    expect(res.notifications[1].postPreview?.length).toBe(120);
  });

  it('short-circuits markNotificationsRead when all supplied IDs are invalid', async () => {
    mockNotif.countDocuments.mockResolvedValueOnce(3);
    const res = await markNotificationsRead('u1', ['bad-id']);
    expect(mockNotif.updateMany).not.toHaveBeenCalled();
    expect(res.unreadCount).toBe(3);

    const validId = new mongoose.Types.ObjectId().toString();
    mockNotif.updateMany.mockResolvedValueOnce({ modifiedCount: 1 });
    mockNotif.countDocuments.mockResolvedValueOnce(2);
    const res2 = await markNotificationsRead('u1', [validId, 'bad-id']);
    expect(mockNotif.updateMany).toHaveBeenCalledWith(
      { recipient: 'u1', read: false, _id: { $in: [validId] } },
      { $set: { read: true } },
    );
    expect(res2.unreadCount).toBe(2);
  });
});
