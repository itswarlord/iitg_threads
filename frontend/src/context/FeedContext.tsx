import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  GrokTelemetryDTO,
  NewsItemDTO,
  NotificationDTO,
  PostDTO,
  TrendDTO,
  UserDTO,
} from '@shared';
import {
  MOCK_NEWS,
  MOCK_NOTIFICATIONS,
  MOCK_POSTS,
  MOCK_TELEMETRY,
  MOCK_TRENDS,
} from '../mocks/seedData';
import { useAuth } from './AuthContext';

interface FeedContextValue {
  posts: PostDTO[];
  trends: TrendDTO[];
  news: NewsItemDTO[];
  notifications: NotificationDTO[];
  unreadNotificationsCount: number;
  telemetry: GrokTelemetryDTO;
  getFeedPosts: (tab: 'foryou' | 'following') => PostDTO[];
  getPostThread: (postId: string) => {
    post: PostDTO | null;
    ancestors: PostDTO[];
    replies: PostDTO[];
  };
  getUserPosts: (handle: string, tab: 'posts' | 'replies' | 'likes') => PostDTO[];
  getBookmarks: () => PostDTO[];
  searchAll: (query: string, type?: 'all' | 'users' | 'posts') => {
    users: UserDTO[];
    posts: PostDTO[];
  };
  createPost: (content: string, repostOfId?: string) => Promise<PostDTO>;
  replyToPost: (parentPostId: string, content: string) => Promise<PostDTO>;
  deletePost: (postId: string) => Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }>;
  toggleLike: (postId: string) => Promise<void>;
  toggleRepost: (postId: string) => Promise<void>;
  toggleBookmark: (postId: string) => Promise<void>;
  markNotificationsRead: (ids?: string[]) => Promise<void>;
  retryFailedAI: (postId: string) => Promise<void>;
}

const FeedContext = createContext<FeedContextValue | null>(null);

function extractEntities(content: string): { hashtags: string[]; mentions: string[] } {
  const withoutCode = content.replace(/```[\s\S]*?```/g, ' ');
  const hashtags = Array.from(
    new Set(
      Array.from(withoutCode.matchAll(/(?:^|[^a-zA-Z0-9_])#([a-zA-Z0-9_]+)/g), (m) =>
        m[1].toLowerCase(),
      ),
    ),
  );
  const mentions = Array.from(
    new Set(
      Array.from(withoutCode.matchAll(/(?:^|[^a-zA-Z0-9_])@([a-zA-Z0-9_]+)/g), (m) =>
        m[1].toLowerCase(),
      ),
    ),
  );
  return { hashtags, mentions };
}

function computeGravityScore(post: PostDTO): number {
  const ageHours = Math.max(0, (Date.now() - new Date(post.createdAt).getTime()) / 3_600_000);
  const engagement = post.likesCount * 2 + post.repostsCount * 3 + post.repliesCount * 4 + 1;
  return engagement / Math.pow(ageHours + 2, 1.5);
}

export function FeedProvider({ children }: { children: ReactNode }) {
  const { user, users } = useAuth();
  const [posts, setPosts] = useState<PostDTO[]>(MOCK_POSTS);
  const [notifications, setNotifications] = useState<NotificationDTO[]>(MOCK_NOTIFICATIONS);
  const [trends] = useState<TrendDTO[]>(MOCK_TRENDS);
  const [news] = useState<NewsItemDTO[]>(MOCK_NEWS);
  const [telemetry] = useState<GrokTelemetryDTO>(MOCK_TELEMETRY);

  const visibleFilter = useCallback(
    (post: PostDTO) => {
      if (post.deleted) return false;
      if (post.aiStatus === 'failed') {
        return Boolean(user && post.aiFailure?.triggerAuthorId === user.id);
      }
      return true;
    },
    [user],
  );

  const getFeedPosts = useCallback(
    (tab: 'foryou' | 'following'): PostDTO[] => {
      const rootPosts = posts.filter(
        (post) => post.parentPostId === null && !post.deleted && post.aiStatus !== 'failed',
      );
      if (tab === 'following') {
        const followedHandles = new Set(
          users.filter((candidate) => candidate.isFollowing).map((candidate) => candidate.handle),
        );
        if (user) followedHandles.add(user.handle);
        return rootPosts
          .filter((post) => post.author && followedHandles.has(post.author.handle))
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
      return [...rootPosts].sort((a, b) => computeGravityScore(b) - computeGravityScore(a));
    },
    [posts, users, user],
  );

  const getPostThread = useCallback(
    (postId: string) => {
      const byId = new Map(posts.map((p) => [p.id, p]));
      const focal = byId.get(postId) ?? null;
      if (!focal) {
        return { post: null, ancestors: [], replies: [] };
      }

      const ancestors: PostDTO[] = [];
      const seen = new Set<string>([focal.id]);
      let cursorId = focal.parentPostId;

      while (cursorId && ancestors.length < 30 && !seen.has(cursorId)) {
        seen.add(cursorId);
        const parent = byId.get(cursorId);
        if (!parent) break;
        ancestors.unshift(parent);
        cursorId = parent.parentPostId;
      }

      const replies = posts
        .filter((candidate) => {
          if (candidate.parentPostId !== focal.id) return false;
          if (candidate.aiStatus === 'failed') {
            return Boolean(user && candidate.aiFailure?.triggerAuthorId === user.id);
          }
          return true;
        })
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

      return { post: focal, ancestors, replies };
    },
    [posts, user],
  );

  const getUserPosts = useCallback(
    (handle: string, tab: 'posts' | 'replies' | 'likes'): PostDTO[] => {
      const normalized = handle.toLowerCase().replace(/^@/, '');
      if (tab === 'likes') {
        return posts
          .filter((post) => visibleFilter(post) && post.aiStatus !== 'failed' && post.likedByMe)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      }
      return posts
        .filter((post) => {
          if (!visibleFilter(post) || post.aiStatus === 'failed') return false;
          if (post.author?.handle.toLowerCase() !== normalized) return false;
          return tab === 'posts' ? post.parentPostId === null : post.parentPostId !== null;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    },
    [posts, visibleFilter],
  );

  const getBookmarks = useCallback(() => {
    return posts
      .filter((post) => !post.deleted && post.aiStatus !== 'failed' && post.bookmarkedByMe)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [posts]);

  const searchAll = useCallback(
    (query: string, type: 'all' | 'users' | 'posts' = 'all') => {
      const q = query.trim().toLowerCase();
      if (!q) return { users: [], posts: [] };

      const matchedUsers =
        type === 'posts'
          ? []
          : users.filter(
              (candidate) =>
                candidate.handle.toLowerCase().includes(q) ||
                candidate.name.toLowerCase().includes(q) ||
                candidate.bio.toLowerCase().includes(q),
            );

      const qTag = q.startsWith('#') ? q.slice(1) : q;
      const matchedPosts =
        type === 'users'
          ? []
          : posts.filter(
              (post) =>
                !post.deleted &&
                post.aiStatus !== 'failed' &&
                (post.content.toLowerCase().includes(q) ||
                  post.hashtags.some((tag) => tag.toLowerCase().includes(qTag)) ||
                  post.author?.handle.toLowerCase().includes(q.replace(/^@/, ''))),
            );

      return { users: matchedUsers, posts: matchedPosts };
    },
    [users, posts],
  );

  const createPost = useCallback(
    async (content: string, repostOfId?: string): Promise<PostDTO> => {
      if (!user) throw new Error('Please sign in to post');
      const trimmed = content.trim();
      if (!trimmed || trimmed.length > 280) {
        throw new Error('Post must be between 1 and 280 characters');
      }

      const { hashtags, mentions } = extractEntities(trimmed);
      const quoted = repostOfId ? posts.find((p) => p.id === repostOfId && !p.deleted) ?? null : null;

      const newPost: PostDTO = {
        id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        author: {
          id: user.id,
          handle: user.handle,
          name: user.name,
          isAI: user.isAI,
          ...(user.aiTag ? { aiTag: user.aiTag } : {}),
        },
        content: trimmed,
        deleted: false,
        parentPostId: null,
        rootPostId: null,
        repostOf: quoted,
        hashtags,
        mentions,
        likesCount: 0,
        repostsCount: 0,
        repliesCount: 0,
        bookmarksCount: 0,
        views: 1,
        likedByMe: false,
        repostedByMe: false,
        bookmarkedByMe: false,
        aiMeta: null,
        createdAt: new Date().toISOString(),
      };

      setPosts((prev) => [newPost, ...prev]);
      return newPost;
    },
    [user, posts],
  );

  const replyToPost = useCallback(
    async (parentPostId: string, content: string): Promise<PostDTO> => {
      if (!user) throw new Error('Please sign in to reply');
      const parent = posts.find((p) => p.id === parentPostId);
      if (!parent || parent.deleted || parent.aiStatus === 'failed') {
        throw new Error('Parent post unavailable');
      }
      const trimmed = content.trim();
      if (!trimmed || trimmed.length > 280) {
        throw new Error('Reply must be between 1 and 280 characters');
      }

      const { hashtags, mentions } = extractEntities(trimmed);
      const reply: PostDTO = {
        id: `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        author: {
          id: user.id,
          handle: user.handle,
          name: user.name,
          isAI: user.isAI,
        },
        content: trimmed,
        deleted: false,
        parentPostId: parent.id,
        rootPostId: parent.rootPostId ?? parent.id,
        repostOf: null,
        hashtags,
        mentions,
        likesCount: 0,
        repostsCount: 0,
        repliesCount: 0,
        bookmarksCount: 0,
        views: 1,
        likedByMe: false,
        repostedByMe: false,
        bookmarkedByMe: false,
        aiMeta: null,
        createdAt: new Date().toISOString(),
      };

      setPosts((prev) =>
        [reply, ...prev].map((item) =>
          item.id === parent.id ? { ...item, repliesCount: item.repliesCount + 1 } : item,
        ),
      );
      return reply;
    },
    [user, posts],
  );

  const deletePost = useCallback(
    async (postId: string): Promise<{ deletedId: string; mode: 'hard' | 'tombstone' }> => {
      const target = posts.find((p) => p.id === postId);
      if (!target) throw new Error('Post not found');
      if (!user || target.author?.id !== user.id) {
        throw new Error('Not authorized to delete this post');
      }

      const hasActiveChildren = posts.some(
        (p) => p.parentPostId === postId && p.aiStatus !== 'failed',
      );
      const hasActiveQuotes = posts.some((p) => p.repostOf?.id === postId && !p.deleted);

      if (hasActiveChildren || hasActiveQuotes) {
        setPosts((prev) =>
          prev
            .filter((p) => !(p.parentPostId === postId && p.aiStatus === 'failed'))
            .map((p) => {
              if (p.id === postId) {
                return {
                  ...p,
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
              return p;
            }),
        );
        return { deletedId: postId, mode: 'tombstone' };
      }

      setPosts((prev) => {
        const filtered = prev.filter(
          (p) => p.id !== postId && !(p.parentPostId === postId && p.aiStatus === 'failed'),
        );
        if (!target.parentPostId) return filtered;
        return filtered.map((p) =>
          p.id === target.parentPostId
            ? { ...p, repliesCount: Math.max(0, p.repliesCount - 1) }
            : p,
        );
      });
      return { deletedId: postId, mode: 'hard' };
    },
    [posts, user],
  );

  const toggleLike = useCallback(async (postId: string) => {
    setPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId) return post;
        const likedByMe = !post.likedByMe;
        return {
          ...post,
          likedByMe,
          likesCount: Math.max(0, post.likesCount + (likedByMe ? 1 : -1)),
        };
      }),
    );
  }, []);

  const toggleRepost = useCallback(async (postId: string) => {
    setPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId) return post;
        const repostedByMe = !post.repostedByMe;
        return {
          ...post,
          repostedByMe,
          repostsCount: Math.max(0, post.repostsCount + (repostedByMe ? 1 : -1)),
        };
      }),
    );
  }, []);

  const toggleBookmark = useCallback(async (postId: string) => {
    setPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId) return post;
        const bookmarkedByMe = !post.bookmarkedByMe;
        return {
          ...post,
          bookmarkedByMe,
          bookmarksCount: Math.max(0, post.bookmarksCount + (bookmarkedByMe ? 1 : -1)),
        };
      }),
    );
  }, []);

  const markNotificationsRead = useCallback(async (ids?: string[]) => {
    const idSet = ids && ids.length > 0 ? new Set(ids) : null;
    setNotifications((prev) =>
      prev.map((item) => (!idSet || idSet.has(item.id) ? { ...item, read: true } : item)),
    );
  }, []);

  const retryFailedAI = useCallback(async (postId: string) => {
    setPosts((prev) =>
      prev.map((post) => {
        if (post.id !== postId || post.aiStatus !== 'failed') return post;
        return {
          ...post,
          content:
            'Retried via Groq fallback: Redis circuit breaker recovered cleanly and resumed streaming without dropping thread context.',
          aiStatus: 'ok',
          aiFailure: null,
          aiMeta: {
            triggerTag: post.aiFailure?.triggerTag ?? 'grok',
            providerUsed: 'groq',
            modelUsed: 'llama-3.3-70b-versatile',
            category: 'reasoning',
            routingReason: 'Retry fallback -> groq (reason)',
            stickinessApplied: false,
            fallbackUsed: true,
            fallbackChain: ['gemini', 'groq', 'openrouter'],
            contextTurns: 2,
            siblingCount: 1,
            checkpointMode: 'none',
            contextChars: 680,
            promptTokens: 170,
            completionTokens: 48,
            latencyMs: 410,
            cacheHit: false,
          },
        };
      }),
    );
  }, []);

  const unreadNotificationsCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications],
  );

  const value = useMemo<FeedContextValue>(
    () => ({
      posts,
      trends,
      news,
      notifications,
      unreadNotificationsCount,
      telemetry,
      getFeedPosts,
      getPostThread,
      getUserPosts,
      getBookmarks,
      searchAll,
      createPost,
      replyToPost,
      deletePost,
      toggleLike,
      toggleRepost,
      toggleBookmark,
      markNotificationsRead,
      retryFailedAI,
    }),
    [
      posts,
      trends,
      news,
      notifications,
      unreadNotificationsCount,
      telemetry,
      getFeedPosts,
      getPostThread,
      getUserPosts,
      getBookmarks,
      searchAll,
      createPost,
      replyToPost,
      deletePost,
      toggleLike,
      toggleRepost,
      toggleBookmark,
      markNotificationsRead,
      retryFailedAI,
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
