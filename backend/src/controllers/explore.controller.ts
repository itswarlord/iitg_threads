import {
  type NewsItemDTO,
  POST_CHANNELS,
  type PostChannel,
  type PostDTO,
  type TrendDTO,
  type UserDTO,
} from '@shared';
import type { NextFunction, Request, Response } from 'express';
import type mongoose from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { PostModel } from '../models/Post';
import { UserModel } from '../models/User';
import { getCachedTrends, setCachedTrends } from '../services/cache.service';
import { POST_POPULATE_PATHS } from '../services/feed.service';
import { getUserProfileSignals, recordUserSignal } from '../services/userContext.service';
import { logger } from '../utils/logger';
import { escapeRegex } from '../utils/security';
import {
  type SerializablePost,
  type SerializableUserSummary,
  serializePost,
  serializeUser,
} from '../utils/serialize';

const SEARCH_TYPES = new Set(['all', 'users', 'posts']);
const VALID_CHANNELS = new Set<string>(POST_CHANNELS);
const NEWS_PRIORITY_HANDLES = new Set([
  'campus_pulse',
  'acad_office',
  'swc_iitg',
  'hab_updates',
  'coding_club',
  'fec_iitg',
  'tech_board',
  'sports_board',
  'placement_cell',
]);
const NEWS_PRIORITY_TAGS = new Set([
  'iitg',
  'campus',
  'academics',
  'hostels',
  'interiit',
  'placements',
  'hackathon',
  'codefest',
  'swc',
  'lostfound',
]);

function inferTrendCategory(tag: string): string {
  const lower = tag.toLowerCase();
  if (['interiit', 'sports', 'chess', 'badminton', 'volleyball'].includes(lower)) {
    return 'Inter IIT';
  }
  if (['academics', 'grades', 'winter2027', 'midsems', 'endsems', 'registration', 'erp', 'amgen'].includes(lower)) {
    return 'Academics';
  }
  if (['hostels', 'hostel', 'kapili', 'lohit', 'subansiri', 'brahmaputra', 'mess', 'khoka', 'laundry'].includes(lower)) {
    return 'Hostels';
  }
  if (['placements', 'intern', 'ccd', 'quant', 'codefest', 'iicpc', 'hackathon', 'infosec'].includes(lower)) {
    return 'Placements';
  }
  if (['lostfound', 'lost', 'found'].includes(lower)) {
    return 'Lost & Found';
  }
  if (['clubs', 'swc', 'codingclub', 'fec', 'techboard', 'polygon', 'aisymposium', 'alcheringa', 'techniche'].includes(lower)) {
    return 'Clubs & Fests';
  }
  if (['ai', 'llm', 'grok', 'gemini', 'groq', 'openrouter'].includes(lower)) {
    return 'AI & Tech';
  }
  return 'Campus';
}

function inferNewsCategory(authorHandle: string, hashtags: string[]): string {
  if (authorHandle === 'acad_office' || hashtags.some((t) => ['academics', 'grades', 'winter2027', 'registration'].includes(t))) {
    return 'Academics';
  }
  if (authorHandle === 'hab_updates' || hashtags.some((t) => ['hostels', 'mess', 'laundry'].includes(t))) {
    return 'Hostels';
  }
  if (authorHandle === 'sports_board' || hashtags.some((t) => ['interiit', 'sports'].includes(t))) {
    return 'Inter IIT';
  }
  if (authorHandle === 'placement_cell' || hashtags.some((t) => ['placements', 'hackathon', 'infosec'].includes(t))) {
    return 'Placements';
  }
  if (['swc_iitg', 'coding_club', 'fec_iitg', 'tech_board'].includes(authorHandle)) {
    return 'Clubs & Fests';
  }
  return 'Campus';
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
    const rawChannel = String(req.query.channel ?? 'all').trim().toLowerCase();

    if (!SEARCH_TYPES.has(type)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid search type');
    }
    if (rawChannel !== 'all' && rawChannel !== '' && !VALID_CHANNELS.has(rawChannel)) {
      throw new AppError(400, 'INVALID_CHANNEL', 'Invalid channel filter');
    }
    const channel: PostChannel | 'all' =
      rawChannel && rawChannel !== 'all' ? (rawChannel as PostChannel) : 'all';

    if (!rawQ && channel === 'all') {
      res.status(200).json({ users: [], posts: [] });
      return;
    }

    const viewerId = req.user?.id;
    let users: UserDTO[] = [];
    let posts: PostDTO[] = [];

    if (rawQ && (type === 'all' || type === 'users')) {
      const escaped = escapeRegex(rawQ);
      const contentRegex = new RegExp(escaped, 'i');
      const strippedHandle = rawQ.replace(/^[@#]/, '').trim();
      const handleRegex = strippedHandle
        ? new RegExp(escapeRegex(strippedHandle), 'i')
        : contentRegex;

      const matchedUsers = await UserModel.find({
        $or: [{ onboarded: true }, { isAI: true }],
        $and: [
          {
            $or: [
              { handle: handleRegex },
              { name: contentRegex },
              { hostel: contentRegex },
              { branch: contentRegex },
              { yearLabel: contentRegex },
            ],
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
      const postFilter: Record<string, unknown> = {
        deletedAt: null,
        aiStatus: { $ne: 'failed' },
      };
      if (channel !== 'all') {
        postFilter.channel = channel;
      }
      if (rawQ) {
        const contentRegex = new RegExp(escapeRegex(rawQ), 'i');
        const hashtagClean = rawQ.replace(/^#/, '').toLowerCase();
        postFilter.$or = [{ content: contentRegex }, { hashtags: hashtagClean }];
      } else {
        postFilter.parentPostId = null;
      }

      const postDocs = (await PostModel.find(postFilter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(30)
        .populate(POST_POPULATE_PATHS)
        .lean()) as unknown as SerializablePost[];

      posts = postDocs.map((doc) => serializePost(doc, viewerId));
    }

    if (viewerId && rawQ) {
      const searchTag = rawQ.startsWith('#') ? rawQ.slice(1).trim().toLowerCase() : '';
      void recordUserSignal({
        userId: viewerId,
        type: 'search',
        query: rawQ,
        channel: channel !== 'all' ? channel : undefined,
        hashtags: searchTag ? [searchTag] : [],
      });
    }

    res.status(200).json({ users, posts });
  } catch (err) {
    next(err);
  }
}

async function personalizeTrendsForViewer(
  trends: TrendDTO[],
  viewerId?: string,
): Promise<TrendDTO[]> {
  if (!viewerId || trends.length === 0) return trends;
  try {
    const signals = await getUserProfileSignals(viewerId);
    if (!signals.personalizeFeed) return trends;
    const mutedTags = new Set(
      signals.mutedKeys.filter((k) => k.startsWith('tag:')).map((k) => k.slice(4)),
    );
    return trends
      .filter((t) => !mutedTags.has(t.tag.toLowerCase()))
      .map((t) => {
        const tagScore = signals.tagScores[t.tag.toLowerCase()] ?? 0;
        return tagScore > 0 ? { ...t, personalized: true } : t;
      })
      .sort((a, b) => {
        const aBoost = (a.personalized ? 1 : 0) + (signals.tagScores[a.tag.toLowerCase()] ?? 0);
        const bBoost = (b.personalized ? 1 : 0) + (signals.tagScores[b.tag.toLowerCase()] ?? 0);
        if (a.personalized !== b.personalized) return bBoost - aBoost;
        return b.count - a.count;
      });
  } catch {
    return trends;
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
    const viewerId = req.user?.id;

    const cached = await getCachedTrends();
    if (cached) {
      logger.info('[CACHE HIT]', 'trends:top');
      const finalTrends = await personalizeTrendsForViewer(cached.trends, viewerId);
      res.status(200).json({
        trends: finalTrends.slice(0, limit),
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

    const finalTrends = await personalizeTrendsForViewer(trends, viewerId);
    res.status(200).json({
      trends: finalTrends.slice(0, limit),
      news: scoredNews.slice(0, Math.min(5, limit)),
    });
  } catch (err) {
    next(err);
  }
}
