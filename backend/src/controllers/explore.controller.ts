import type { NewsItemDTO, PostDTO, TrendDTO, UserDTO } from '@shared';
import type { NextFunction, Request, Response } from 'express';
import type mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import { getCachedTrends, setCachedTrends } from '../services/cache.service';
import { POST_POPULATE_PATHS } from '../services/feed.service';
import { logger } from '../utils/logger';
import { escapeRegex } from '../utils/security';
import {
  type SerializablePost,
  type SerializableUserSummary,
  serializePost,
  serializeUser,
} from '../utils/serialize';

const SEARCH_TYPES = new Set(['all', 'users', 'posts']);
const NEWS_PRIORITY_HANDLES = new Set(['campus_pulse', 'tech_wire']);
const NEWS_PRIORITY_TAGS = new Set(['campus', 'hackathon', 'ai', 'news', 'sysdesign']);

function inferTrendCategory(tag: string): string {
  const lower = tag.toLowerCase();
  if (['ai', 'llm', 'grok', 'gemini', 'groq', 'openrouter'].includes(lower)) {
    return 'AI & Tech';
  }
  if (['campus', 'hackathon', 'iitg'].includes(lower)) {
    return 'Campus';
  }
  if (
    ['sysdesign', 'backend', 'frontend', 'redis', 'mongodb', 'typescript', 'webdev', 'security', 'architecture', 'algorithms', 'design'].includes(
      lower,
    )
  ) {
    return 'Engineering';
  }
  return 'Trending';
}

function inferNewsCategory(authorHandle: string, hashtags: string[]): string {
  if (authorHandle === 'campus_pulse' || hashtags.some((t) => t === 'campus' || t === 'hackathon')) {
    return 'Campus';
  }
  if (hashtags.some((t) => t === 'ai' || t === 'llm')) {
    return 'AI & Tech';
  }
  return 'Technology';
}

async function countPostsByAuthorIds(
  authorIds: mongoose.Types.ObjectId[],
): Promise<Map<string, number>> {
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

export async function search(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawQ = String(req.query.q ?? '').trim().slice(0, 100);
    const type = String(req.query.type ?? 'all').trim().toLowerCase();

    if (!SEARCH_TYPES.has(type)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid search type');
    }

    if (!rawQ) {
      res.status(200).json({ users: [], posts: [] });
      return;
    }

    const viewerId = req.user?.id;
    const escaped = escapeRegex(rawQ);
    const contentRegex = new RegExp(escaped, 'i');
    const strippedHandle = rawQ.replace(/^[@#]/, '').trim();
    const handleRegex = strippedHandle ? new RegExp(escapeRegex(strippedHandle), 'i') : contentRegex;
    const hashtagClean = rawQ.replace(/^#/, '').toLowerCase();

    let users: UserDTO[] = [];
    let posts: PostDTO[] = [];

    if (type === 'all' || type === 'users') {
      const matchedUsers = await UserModel.find({
        $or: [{ onboarded: true }, { isAI: true }],
        $and: [
          {
            $or: [{ handle: handleRegex }, { name: contentRegex }],
          },
        ],
      })
        .limit(20)
        .lean();

      const countMap = await countPostsByAuthorIds(matchedUsers.map((u) => u._id));
      users = matchedUsers.map((u) =>
        serializeUser(u, viewerId, countMap.get(String(u._id)) ?? 0),
      );
    }

    if (type === 'all' || type === 'posts') {
      const postDocs = (await PostModel.find({
        deletedAt: null,
        aiStatus: { $ne: 'failed' },
        $or: [{ content: contentRegex }, { hashtags: hashtagClean }],
      })
        .sort({ createdAt: -1, _id: -1 })
        .limit(30)
        .populate(POST_POPULATE_PATHS)
        .lean()) as unknown as SerializablePost[];

      posts = postDocs.map((doc) => serializePost(doc, viewerId));
    }

    res.status(200).json({ users, posts });
  } catch (err) {
    next(err);
  }
}

export async function getTrends(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(20, Math.max(1, Math.trunc(rawLimit)))
      : 8;

    const cached = await getCachedTrends();
    if (cached) {
      logger.info('[CACHE HIT]', 'trends:top');
      res.status(200).json({
        trends: cached.trends.slice(0, limit),
        news: cached.news.slice(0, Math.min(5, limit)),
      });
      return;
    }

    logger.info('[CACHE MISS]', 'trends:top');

    const [trendRows, candidatePosts] = await Promise.all([
      PostModel.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            deletedAt: null,
            aiStatus: { $ne: 'failed' },
            hashtags: { $exists: true, $ne: [] },
          },
        },
        { $unwind: '$hashtags' },
        { $group: { _id: '$hashtags', count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 20 },
      ]),
      PostModel.find({
        parentPostId: null,
        deletedAt: null,
        aiStatus: { $ne: 'failed' },
      })
        .sort({ createdAt: -1 })
        .limit(40)
        .populate('author', '_id handle name isAI aiTag')
        .lean(),
    ]);

    const trends: TrendDTO[] = trendRows.map((row) => ({
      tag: row._id,
      count: row.count,
      category: inferTrendCategory(row._id),
    }));

    const scoredNews = candidatePosts
      .map((post) => {
        const author = post.author as unknown as SerializableUserSummary | null;
        const authorHandle = author?.handle ?? 'unknown';
        const hashtags = Array.isArray(post.hashtags) ? post.hashtags : [];
        const likesCount = Array.isArray(post.likes) ? post.likes.length : 0;
        const repostsCount = Array.isArray(post.reposts) ? post.reposts.length : 0;
        const repliesCount = post.repliesCount ?? 0;
        const engagementCount = likesCount + repostsCount + repliesCount;

        const newsBoost =
          (NEWS_PRIORITY_HANDLES.has(authorHandle) ? 5 : 0) +
          (hashtags.some((t) => NEWS_PRIORITY_TAGS.has(t)) ? 2 : 0);
        const rankScore =
          likesCount * 2 + repostsCount * 3 + repliesCount * 4 + newsBoost;

        const rawTitle = (post.content ?? '').trim().replace(/\s+/g, ' ');
        const title = rawTitle.length > 96 ? `${rawTitle.slice(0, 93).trimEnd()}...` : rawTitle;

        const item: NewsItemDTO = {
          id: String(post._id),
          title,
          category: inferNewsCategory(authorHandle, hashtags),
          postId: String(post._id),
          authorHandle,
          engagementCount,
        };

        return { item, rankScore };
      })
      .filter((entry) => entry.item.title.length > 0)
      .sort((a, b) => b.rankScore - a.rankScore)
      .slice(0, 5)
      .map((entry) => entry.item);

    await setCachedTrends({ trends, news: scoredNews });

    res.status(200).json({
      trends: trends.slice(0, limit),
      news: scoredNews.slice(0, Math.min(5, limit)),
    });
  } catch (err) {
    next(err);
  }
}
