import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  GrokTelemetryDTO,
  NewsItemDTO,
  NotificationDTO,
  PendingAIReplyDTO,
  PostChannel,
  PostDTO,
  TrendDTO,
} from '@shared';
import { apiRequest } from '../api/client';
import { useAuth } from './AuthContext';

export interface PostCreateResult {
  post: PostDTO;
  aiPending: PendingAIReplyDTO[];
}

interface FeedContextValue {
  postsById: Record<string, PostDTO>;
  feedPosts: PostDTO[];
  feedTab: 'foryou' | 'following';
  feedChannel: PostChannel | 'all';
  feedNextCursor: string | null;
  feedLoading: boolean;
  feedLoadingMore: boolean;
  bookmarks: PostDTO[];
  bookmarksLoading: boolean;
  trends: TrendDTO[];
  news: NewsItemDTO[];
  notifications: NotificationDTO[];
  unreadNotificationsCount: number;
  notificationsLoading: boolean;
  telemetry: GrokTelemetryDTO;
  ingestPosts: (items: PostDTO[]) => void;
  loadFeed: (tab: 'foryou' | 'following', channel?: PostChannel | 'all') => Promise<PostDTO[]>;
  loadMoreFeed: () => Promise<void>;
  pollNewPostsCount: (
    tab: 'foryou' | 'following',
    sinceIso?: string,
    channel?: PostChannel | 'all',
  ) => Promise<number>;
  loadBookmarks: () => Promise<void>;
  refreshTrends: () => Promise<void>;
  loadNotifications: () => Promise<void>;
  markNotificationsRead: (ids?: string[]) => Promise<void>;
  createPost: (
    content: string,
    repostOfId?: string,
    channel?: PostChannel,
  ) => Promise<PostCreateResult>;
  replyToPost: (parentPostId: string, content: string) => Promise<PostCreateResult>;
  deletePost: (postId: string) => Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }>;
  toggleLike: (postId: string) => Promise<void>;
  toggleRepost: (postId: string) => Promise<void>;
  toggleBookmark: (postId: string) => Promise<void>;
  retryFailedAI: (postId: string) => Promise<PendingAIReplyDTO | null>;
  refreshTelemetry: () => Promise<void>;
}

const EMPTY_TELEMETRY: GrokTelemetryDTO = {
  providers: [
    {
      provider: 'gemini',
      configured: false,
      circuitState: 'CLOSED',
      cooldownRemainingSec: 0,
      avgLatencyMs: 0,
      totalCalls: 0,
      fallbackCount: 0,
    },
    {
      provider: 'groq',
      configured: false,
      circuitState: 'CLOSED',
      cooldownRemainingSec: 0,
      avgLatencyMs: 0,
      totalCalls: 0,
      fallbackCount: 0,
    },
    {
      provider: 'openrouter',
      configured: false,
      circuitState: 'CLOSED',
      cooldownRemainingSec: 0,
      avgLatencyMs: 0,
      totalCalls: 0,
      fallbackCount: 0,
    },
  ],
  totalAIReplies: 0,
  cacheHits: 0,
  tokensSavedEstimate: 0,
  routingSplit: { gemini: 0, groq: 0, openrouter: 0 },
  recentDecisions: [],
};

const FeedContext = createContext<FeedContextValue | null>(null);

function latestCreatedAt(items: Array<{ createdAt: string }>): string {
  if (items.length === 0) return new Date().toISOString();
  return items.reduce((latest, item) =>
    Date.parse(item.createdAt) > Date.parse(latest) ? item.createdAt : latest,
  items[0].createdAt);
}

function makeTombstone(post: PostDTO): PostDTO {
  return {
    ...post,
    author: null,
    content: '',
    deleted: true,
    hashtags: [],
    mentions: [],
    likesCount: 0,
    repostsCount: 0,
    bookmarksCount: 0,
    likedByMe: false,
    repostedByMe: false,
    bookmarkedByMe: false,
  };
}

export function FeedProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  const [postsById, setPostsById] = useState<Record<string, PostDTO>>({});
  const postsByIdRef = useRef(postsById);
  postsByIdRef.current = postsById;

  const [feedTab, setFeedTab] = useState<'foryou' | 'following'>('foryou');
  const [feedChannel, setFeedChannel] = useState<PostChannel | 'all'>('all');
  const [feedIds, setFeedIds] = useState<string[]>([]);
  const [feedNextCursor, setFeedNextCursor] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoadingMore, setFeedLoadingMore] = useState(false);

  const [bookmarkIds, setBookmarkIds] = useState<string[]>([]);
  const bookmarkIdsRef = useRef(bookmarkIds);
  bookmarkIdsRef.current = bookmarkIds;
  const [bookmarksLoading, setBookmarksLoading] = useState(false);

  const [trends, setTrends] = useState<TrendDTO[]>([]);
  const [news, setNews] = useState<NewsItemDTO[]>([]);

  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const unreadRef = useRef(unreadNotificationsCount);
  unreadRef.current = unreadNotificationsCount;
  const [notificationsLoading, setNotificationsLoading] = useState(false);

  const [telemetry, setTelemetry] = useState<GrokTelemetryDTO>(EMPTY_TELEMETRY);

  const feedReqSeq = useRef(0);
  const feedTabRef = useRef<'foryou' | 'following'>('foryou');
  const feedChannelRef = useRef<PostChannel | 'all'>('all');
  const feedSinceRef = useRef<string>(new Date().toISOString());

  const ingestPosts = useCallback((items: PostDTO[]) => {
    if (items.length === 0) return;
    const next = { ...postsByIdRef.current };
    for (const item of items) {
      next[item.id] = item;
      if (item.repostOf) {
        const existing = next[item.repostOf.id];
        if (!existing) {
          next[item.repostOf.id] = item.repostOf;
        } else if (item.repostOf.deleted && !existing.deleted) {
          next[item.repostOf.id] = { ...makeTombstone(existing), ...item.repostOf, deleted: true };
        }
      }
    }
    postsByIdRef.current = next;
    setPostsById(next);
  }, []);

  const refreshTrends = useCallback(async () => {
    try {
      const res = await apiRequest<{ trends: TrendDTO[]; news: NewsItemDTO[] }>(
        '/api/trends?limit=8',
      );
      setTrends(res.trends);
      setNews(res.news);
    } catch {
      // Trends are non-blocking
    }
  }, []);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    setNotificationsLoading(true);
    try {
      const res = await apiRequest<{
        notifications: NotificationDTO[];
        unreadCount: number;
      }>('/api/notifications');
      setNotifications(res.notifications);
      setUnreadNotificationsCount(res.unreadCount);
    } finally {
      setNotificationsLoading(false);
    }
  }, [user]);

  const refreshTelemetry = useCallback(async () => {
    try {
      const res = await apiRequest<GrokTelemetryDTO>('/api/grok/telemetry');
      setTelemetry(res);
    } catch {
      // Stage 4 telemetry endpoint may not be mounted yet in Stage 2+3
    }
  }, []);

  useEffect(() => {
    void refreshTrends();
  }, [refreshTrends]);

  useEffect(() => {
    if (!user) {
      feedTabRef.current = 'foryou';
      feedChannelRef.current = 'all';
      feedSinceRef.current = new Date().toISOString();
      setFeedTab('foryou');
      setFeedChannel('all');
      setFeedIds([]);
      setFeedNextCursor(null);
      setBookmarkIds([]);
      setNotifications([]);
      setUnreadNotificationsCount(0);
      return;
    }
    if (user.onboarded) {
      void loadNotifications().catch(() => {});
    }
  }, [user?.id, user?.onboarded, loadNotifications]);

  const loadFeed = useCallback(
    async (tab: 'foryou' | 'following', channel: PostChannel | 'all' = 'all'): Promise<PostDTO[]> => {
      if (!user) return [];
      const seq = ++feedReqSeq.current;
      // Clear stale posts when switching tabs or channels so the skeleton renders instead.
      if (tab !== feedTabRef.current || channel !== feedChannelRef.current) {
        setFeedIds([]);
        setFeedNextCursor(null);
      }
      feedTabRef.current = tab;
      feedChannelRef.current = channel;
      setFeedTab(tab);
      setFeedChannel(channel);
      setFeedLoading(true);
      try {
        const channelQuery = channel !== 'all' ? `&channel=${encodeURIComponent(channel)}` : '';
        const res = await apiRequest<{ posts: PostDTO[]; nextCursor: string | null }>(
          `/api/posts/feed?tab=${tab}${channelQuery}&limit=20`,
        );
        if (seq !== feedReqSeq.current) return res.posts;
        ingestPosts(res.posts);
        setFeedIds(res.posts.map((p) => p.id));
        setFeedNextCursor(res.nextCursor);
        feedSinceRef.current = latestCreatedAt(res.posts);
        return res.posts;
      } finally {
        if (seq === feedReqSeq.current) {
          setFeedLoading(false);
        }
      }
    },
    [user, ingestPosts],
  );

  const loadMoreFeed = useCallback(async () => {
    if (!user || !feedNextCursor || feedLoadingMore) return;
    const seq = feedReqSeq.current;
    setFeedLoadingMore(true);
    try {
      const channelQuery =
        feedChannel !== 'all' ? `&channel=${encodeURIComponent(feedChannel)}` : '';
      const res = await apiRequest<{ posts: PostDTO[]; nextCursor: string | null }>(
        `/api/posts/feed?tab=${feedTab}${channelQuery}&cursor=${encodeURIComponent(feedNextCursor)}&limit=20`,
      );
      if (seq !== feedReqSeq.current) return;
      ingestPosts(res.posts);
      setFeedIds((prev) => {
        const seen = new Set(prev);
        const added = res.posts.map((p) => p.id).filter((id) => !seen.has(id));
        return [...prev, ...added];
      });
      setFeedNextCursor(res.nextCursor);
    } finally {
      if (seq === feedReqSeq.current) {
        setFeedLoadingMore(false);
      }
    }
  }, [user, feedTab, feedChannel, feedNextCursor, feedLoadingMore, ingestPosts]);

  const pollNewPostsCount = useCallback(
    async (
      tab: 'foryou' | 'following',
      sinceIso?: string,
      channel?: PostChannel | 'all',
    ): Promise<number> => {
      const effectiveSince = sinceIso ?? feedSinceRef.current;
      if (!user || !effectiveSince) return 0;
      const effectiveChannel = channel ?? feedChannelRef.current;
      const channelQuery =
        effectiveChannel !== 'all' ? `&channel=${encodeURIComponent(effectiveChannel)}` : '';
      const res = await apiRequest<{ newCount?: number }>(
        `/api/posts/feed?tab=${tab}${channelQuery}&since=${encodeURIComponent(effectiveSince)}`,
      );
      return res.newCount ?? 0;
    },
    [user],
  );

  const loadBookmarks = useCallback(async () => {
    if (!user) return;
    setBookmarksLoading(true);
    try {
      const res = await apiRequest<{ posts: PostDTO[] }>('/api/bookmarks');
      ingestPosts(res.posts);
      setBookmarkIds(res.posts.map((p) => p.id));
    } finally {
      setBookmarksLoading(false);
    }
  }, [user, ingestPosts]);

  const createPost = useCallback(
    async (
      content: string,
      repostOfId?: string,
      channel: PostChannel = 'general',
    ): Promise<PostCreateResult> => {
      if (!user) throw new Error('Please sign in to post');
      const body: { content: string; repostOfId?: string; channel: PostChannel } = {
        content: content.trim(),
        channel,
      };
      if (repostOfId) body.repostOfId = repostOfId;

      const res = await apiRequest<PostCreateResult>('/api/posts', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      ingestPosts([res.post]);
      const matchesActiveChannel =
        feedChannelRef.current === 'all' ||
        (res.post.channel ?? 'general') === feedChannelRef.current;
      if (matchesActiveChannel) {
        setFeedIds((prev) => (prev.includes(res.post.id) ? prev : [res.post.id, ...prev]));
        const createdMs = Date.parse(res.post.createdAt);
        const sinceMs = Date.parse(feedSinceRef.current);
        if (Number.isFinite(createdMs) && (!Number.isFinite(sinceMs) || createdMs > sinceMs)) {
          feedSinceRef.current = res.post.createdAt;
        }
      }
      if (res.post.hashtags.length > 0) {
        void refreshTrends();
      }
      return res;
    },
    [user, ingestPosts, refreshTrends],
  );

  const replyToPost = useCallback(
    async (parentPostId: string, content: string): Promise<PostCreateResult> => {
      if (!user) throw new Error('Please sign in to reply');
      const res = await apiRequest<PostCreateResult>(`/api/posts/${parentPostId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ content: content.trim() }),
      });
      ingestPosts([res.post]);
      const parent = postsByIdRef.current[parentPostId];
      if (parent) {
        const nextParent = { ...parent, repliesCount: parent.repliesCount + 1 };
        postsByIdRef.current = { ...postsByIdRef.current, [parentPostId]: nextParent };
        setPostsById((prev) =>
          prev[parentPostId]
            ? { ...prev, [parentPostId]: { ...prev[parentPostId], repliesCount: prev[parentPostId].repliesCount + 1 } }
            : prev,
        );
      }
      if (res.post.hashtags.length > 0) {
        void refreshTrends();
      }
      return res;
    },
    [user, ingestPosts, refreshTrends],
  );

  const deletePost = useCallback(
    async (postId: string): Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }> => {
      const target = postsByIdRef.current[postId];
      const res = await apiRequest<{ deletedId: string; mode: 'hard' | 'tombstone' }>(
        `/api/posts/${postId}`,
        { method: 'DELETE' },
      );

      setFeedIds((prev) => prev.filter((id) => id !== postId));
      setBookmarkIds((prev) => prev.filter((id) => id !== postId));

      const applyDelete = (source: Record<string, PostDTO>): Record<string, PostDTO> => {
        const next = { ...source };
        if (res.mode === 'tombstone') {
          if (next[postId]) {
            next[postId] = makeTombstone(next[postId]);
          }
          for (const [key, item] of Object.entries(next)) {
            if (item.repostOf?.id === postId) {
              next[key] = { ...item, repostOf: makeTombstone(item.repostOf) };
            }
          }
        } else {
          delete next[postId];
          const parentId = target?.parentPostId;
          if (parentId && next[parentId]) {
            next[parentId] = {
              ...next[parentId],
              repliesCount: Math.max(0, next[parentId].repliesCount - 1),
            };
          }
        }
        return next;
      };

      postsByIdRef.current = applyDelete(postsByIdRef.current);
      setPostsById((prev) => applyDelete(prev));
      void refreshTrends();

      return res;
    },
    [refreshTrends],
  );

  const optimisticTogglePost = useCallback(
    async <
      B extends 'likedByMe' | 'repostedByMe' | 'bookmarkedByMe',
      C extends 'likesCount' | 'repostsCount' | 'bookmarksCount',
    >(
      postId: string,
      endpoint: 'like' | 'repost' | 'bookmark',
      boolField: B,
      countField: C,
      readResponse: (raw: Record<string, unknown>) => { active: boolean; count: number },
    ) => {
      const prevPost = postsByIdRef.current[postId];
      const prevBookmarks = bookmarkIdsRef.current;
      if (!prevPost) return;

      const prevActive = prevPost[boolField];
      const prevCount = prevPost[countField];
      const nextActive = !prevActive;
      const nextCount = Math.max(0, prevCount + (nextActive ? 1 : -1));

      const patchPost = (
        source: Record<string, PostDTO>,
        activeVal: PostDTO[B],
        countVal: PostDTO[C],
      ): Record<string, PostDTO> => {
        const current = source[postId];
        if (!current) return source;
        return {
          ...source,
          [postId]: {
            ...current,
            [boolField]: activeVal,
            [countField]: countVal,
          },
        };
      };

      postsByIdRef.current = patchPost(
        postsByIdRef.current,
        nextActive as PostDTO[B],
        nextCount as PostDTO[C],
      );
      setPostsById((prev) => patchPost(prev, nextActive as PostDTO[B], nextCount as PostDTO[C]));

      if (endpoint === 'bookmark') {
        const nextBookmarks = nextActive
          ? prevBookmarks.includes(postId)
            ? prevBookmarks
            : [postId, ...prevBookmarks]
          : prevBookmarks.filter((id) => id !== postId);
        bookmarkIdsRef.current = nextBookmarks;
        setBookmarkIds(nextBookmarks);
      }

      try {
        const raw = await apiRequest<Record<string, unknown>>(`/api/posts/${postId}/${endpoint}`, {
          method: 'POST',
        });
        const { active, count } = readResponse(raw);
        postsByIdRef.current = patchPost(
          postsByIdRef.current,
          active as PostDTO[B],
          count as PostDTO[C],
        );
        setPostsById((prev) => patchPost(prev, active as PostDTO[B], count as PostDTO[C]));
        if (endpoint === 'bookmark') {
          setBookmarkIds((prev) => {
            const updated = active
              ? prev.includes(postId)
                ? prev
                : [postId, ...prev]
              : prev.filter((id) => id !== postId);
            bookmarkIdsRef.current = updated;
            return updated;
          });
        }
      } catch (err) {
        postsByIdRef.current = patchPost(postsByIdRef.current, prevActive, prevCount);
        setPostsById((prev) => patchPost(prev, prevActive, prevCount));
        if (endpoint === 'bookmark') {
          bookmarkIdsRef.current = prevBookmarks;
          setBookmarkIds(prevBookmarks);
        }
        throw err;
      }
    },
    [],
  );

  const toggleLike = useCallback(
    (postId: string) =>
      optimisticTogglePost(postId, 'like', 'likedByMe', 'likesCount', (raw) => ({
        active: Boolean(raw.liked),
        count: Number(raw.likesCount ?? 0),
      })),
    [optimisticTogglePost],
  );

  const toggleRepost = useCallback(
    (postId: string) =>
      optimisticTogglePost(postId, 'repost', 'repostedByMe', 'repostsCount', (raw) => ({
        active: Boolean(raw.reposted),
        count: Number(raw.repostsCount ?? 0),
      })),
    [optimisticTogglePost],
  );

  const toggleBookmark = useCallback(
    (postId: string) =>
      optimisticTogglePost(postId, 'bookmark', 'bookmarkedByMe', 'bookmarksCount', (raw) => ({
        active: Boolean(raw.bookmarked),
        count: Number(raw.bookmarksCount ?? 0),
      })),
    [optimisticTogglePost],
  );

  const markNotificationsRead = useCallback(async (ids?: string[]) => {
    const prevNotifications = notificationsRef.current;
    const prevUnread = unreadRef.current;
    const idSet = ids && ids.length > 0 ? new Set(ids) : null;

    setNotifications((prev) =>
      prev.map((item) => (!idSet || idSet.has(item.id) ? { ...item, read: true } : item)),
    );
    setUnreadNotificationsCount((prev) => {
      if (!idSet) return 0;
      const markedNow = prevNotifications.filter((n) => idSet.has(n.id) && !n.read).length;
      return Math.max(0, prev - markedNow);
    });

    try {
      const res = await apiRequest<{ unreadCount: number }>('/api/notifications/read', {
        method: 'POST',
        body: JSON.stringify(ids && ids.length > 0 ? { ids } : {}),
      });
      setUnreadNotificationsCount(res.unreadCount);
    } catch (err) {
      setNotifications(prevNotifications);
      setUnreadNotificationsCount(prevUnread);
      throw err;
    }
  }, []);

  const retryFailedAI = useCallback(async (postId: string): Promise<PendingAIReplyDTO | null> => {
    const res = await apiRequest<{ aiPending?: PendingAIReplyDTO }>(
      `/api/posts/${postId}/retry-ai`,
      { method: 'POST' },
    );
    return res.aiPending ?? null;
  }, []);

  const feedPosts = useMemo(
    () =>
      feedIds
        .map((id) => postsById[id])
        .filter((post): post is PostDTO => Boolean(post && !post.deleted && post.aiStatus !== 'failed')),
    [feedIds, postsById],
  );

  const bookmarks = useMemo(
    () =>
      bookmarkIds
        .map((id) => postsById[id])
        .filter((post): post is PostDTO => Boolean(post && !post.deleted && post.aiStatus !== 'failed')),
    [bookmarkIds, postsById],
  );

  const value = useMemo<FeedContextValue>(
    () => ({
      postsById,
      feedPosts,
      feedTab,
      feedChannel,
      feedNextCursor,
      feedLoading,
      feedLoadingMore,
      bookmarks,
      bookmarksLoading,
      trends,
      news,
      notifications,
      unreadNotificationsCount,
      notificationsLoading,
      telemetry,
      ingestPosts,
      loadFeed,
      loadMoreFeed,
      pollNewPostsCount,
      loadBookmarks,
      refreshTrends,
      loadNotifications,
      markNotificationsRead,
      createPost,
      replyToPost,
      deletePost,
      toggleLike,
      toggleRepost,
      toggleBookmark,
      retryFailedAI,
      refreshTelemetry,
    }),
    [
      postsById,
      feedPosts,
      feedTab,
      feedChannel,
      feedNextCursor,
      feedLoading,
      feedLoadingMore,
      bookmarks,
      bookmarksLoading,
      trends,
      news,
      notifications,
      unreadNotificationsCount,
      notificationsLoading,
      telemetry,
      ingestPosts,
      loadFeed,
      loadMoreFeed,
      pollNewPostsCount,
      loadBookmarks,
      refreshTrends,
      loadNotifications,
      markNotificationsRead,
      createPost,
      replyToPost,
      deletePost,
      toggleLike,
      toggleRepost,
      toggleBookmark,
      retryFailedAI,
      refreshTelemetry,
    ],
  );

  return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export function useFeed(): FeedContextValue {
  const ctx = useContext(FeedContext);
  if (!ctx) {
    throw new Error('useFeed must be used within FeedProvider');
  }
  return ctx;
}

export function useOptionalFeed(): FeedContextValue | null {
  return useContext(FeedContext);
}
