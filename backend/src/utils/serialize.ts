import type {
  AIFailureDTO,
  AIMessageMetaDTO,
  AITag,
  CheckpointMode,
  PostChannel,
  PostDTO,
  ProviderId,
  RouteCategory,
  UserDTO,
  UserFlairDTO,
  UserSummaryDTO,
} from '@shared';

export interface SerializableUserSummary {
  _id: unknown;
  handle: string;
  name: string;
  isAI?: boolean;
  aiTag?: AITag | null;
  verified?: boolean;
  hostel?: string | null;
  branch?: string | null;
  yearLabel?: string | null;
}

export interface SerializableUser extends SerializableUserSummary {
  username: string;
  bio?: string | null;
  rollNumber?: string | null;
  onboarded?: boolean;
  followers?: unknown[];
  following?: unknown[];
  createdAt: Date | string;
}

export interface SerializableAIMessageMeta {
  triggerTag: AITag;
  providerUsed: ProviderId;
  modelUsed: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied?: boolean;
  fallbackUsed?: boolean;
  fallbackChain?: ProviderId[];
  contextTurns?: number;
  siblingCount?: number;
  checkpointMode?: CheckpointMode;
  contextChars?: number;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
  cacheHit?: boolean;
  userContextApplied?: boolean;
  userContextChars?: number;
}

export interface SerializableAIFailure {
  triggerTag: AITag;
  triggerAuthorId: unknown;
  errorMessage: string;
  retryable: boolean;
  attemptedProviders?: ProviderId[];
}

export interface SerializablePost {
  _id: unknown;
  author: SerializableUserSummary | unknown;
  content?: string | null;
  deletedAt?: Date | string | null;
  parentPostId?: unknown;
  rootPostId?: unknown;
  repostOf?: SerializablePost | unknown;
  channel?: PostChannel | null;
  hashtags?: string[];
  mentions?: string[];
  likes?: unknown[];
  reposts?: unknown[];
  bookmarks?: unknown[];
  repliesCount?: number;
  views?: number;
  aiStatus?: 'ok' | 'failed' | null;
  aiFailure?: SerializableAIFailure | null;
  aiMeta?: SerializableAIMessageMeta | unknown;
  createdAt: Date | string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function hasIdMatch(list: unknown[] | undefined, viewerId?: string): boolean {
  if (!viewerId || !Array.isArray(list)) return false;
  return list.some((item) => String(item) === viewerId);
}

function isPopulatedUser(author: unknown): author is SerializableUserSummary {
  return Boolean(
    author &&
      typeof author === 'object' &&
      '_id' in author &&
      'handle' in author &&
      'name' in author,
  );
}

function isPopulatedMeta(meta: unknown): meta is SerializableAIMessageMeta {
  return Boolean(
    meta &&
      typeof meta === 'object' &&
      'providerUsed' in meta &&
      'modelUsed' in meta &&
      'triggerTag' in meta,
  );
}

function isPopulatedPost(post: unknown): post is SerializablePost {
  return Boolean(post && typeof post === 'object' && '_id' in post && 'createdAt' in post);
}

function buildFlair(doc: SerializableUserSummary): UserFlairDTO | undefined {
  const flair: UserFlairDTO = {};
  if (doc.hostel) flair.hostel = doc.hostel;
  if (doc.branch) flair.branch = doc.branch;
  if (doc.yearLabel) flair.yearLabel = doc.yearLabel;
  return Object.keys(flair).length > 0 ? flair : undefined;
}

export function serializeUserSummary(doc: SerializableUserSummary): UserSummaryDTO {
  const flair = buildFlair(doc);
  return {
    id: String(doc._id),
    handle: doc.handle,
    name: doc.name,
    isAI: Boolean(doc.isAI),
    ...(doc.aiTag ? { aiTag: doc.aiTag } : {}),
    ...(doc.verified ? { verified: true } : {}),
    ...(flair ? { flair } : {}),
  };
}

export function serializeUser(
  doc: SerializableUser,
  viewerId?: string,
  postsCount = 0,
  includeSelfFields = false,
): UserDTO {
  const flair = buildFlair(doc);
  return {
    id: String(doc._id),
    handle: doc.handle,
    name: doc.name,
    username: doc.username,
    bio: doc.bio ?? '',
    onboarded: Boolean(doc.onboarded),
    isAI: Boolean(doc.isAI),
    ...(doc.aiTag ? { aiTag: doc.aiTag } : {}),
    ...(doc.verified ? { verified: true } : {}),
    ...(flair ? { flair } : {}),
    ...(includeSelfFields && doc.rollNumber ? { rollNumber: doc.rollNumber } : {}),
    followersCount: Array.isArray(doc.followers) ? doc.followers.length : 0,
    followingCount: Array.isArray(doc.following) ? doc.following.length : 0,
    postsCount,
    ...(viewerId ? { isFollowing: hasIdMatch(doc.followers, viewerId) } : {}),
    createdAt: toIsoString(doc.createdAt),
  };
}

export function serializeAIMessageMeta(doc: SerializableAIMessageMeta): AIMessageMetaDTO {
  return {
    triggerTag: doc.triggerTag,
    providerUsed: doc.providerUsed,
    modelUsed: doc.modelUsed,
    category: doc.category,
    routingReason: doc.routingReason,
    stickinessApplied: Boolean(doc.stickinessApplied),
    fallbackUsed: Boolean(doc.fallbackUsed),
    fallbackChain: Array.isArray(doc.fallbackChain) ? [...doc.fallbackChain] : [],
    contextTurns: doc.contextTurns ?? 0,
    siblingCount: doc.siblingCount ?? 0,
    checkpointMode: doc.checkpointMode ?? 'none',
    contextChars: doc.contextChars ?? 0,
    promptTokens: doc.promptTokens ?? 0,
    completionTokens: doc.completionTokens ?? 0,
    latencyMs: doc.latencyMs,
    cacheHit: Boolean(doc.cacheHit),
    ...(doc.userContextApplied !== undefined
      ? { userContextApplied: Boolean(doc.userContextApplied) }
      : {}),
    ...(typeof doc.userContextChars === 'number'
      ? { userContextChars: doc.userContextChars }
      : {}),
  };
}

function serializeAIFailure(failure: SerializableAIFailure): AIFailureDTO {
  return {
    triggerTag: failure.triggerTag,
    triggerAuthorId: String(failure.triggerAuthorId),
    errorMessage: failure.errorMessage,
    retryable: Boolean(failure.retryable),
    attemptedProviders: Array.isArray(failure.attemptedProviders)
      ? [...failure.attemptedProviders]
      : [],
  };
}

export function serializePost(
  doc: SerializablePost,
  viewerId?: string,
  meta?: SerializableAIMessageMeta | null,
  allowRepostNesting = true,
): PostDTO {
  const deleted = Boolean(doc.deletedAt);
  const author = !deleted && isPopulatedUser(doc.author) ? serializeUserSummary(doc.author) : null;

  const resolvedMeta =
    meta !== undefined
      ? meta
        ? serializeAIMessageMeta(meta)
        : null
      : isPopulatedMeta(doc.aiMeta)
        ? serializeAIMessageMeta(doc.aiMeta)
        : null;

  const repostOf =
    !deleted && allowRepostNesting && isPopulatedPost(doc.repostOf)
      ? serializePost(doc.repostOf, viewerId, undefined, false)
      : null;

  return {
    id: String(doc._id),
    author,
    content: deleted ? '' : (doc.content ?? ''),
    deleted,
    parentPostId: doc.parentPostId ? String(doc.parentPostId) : null,
    rootPostId: doc.rootPostId ? String(doc.rootPostId) : null,
    repostOf,
    channel: doc.channel ?? 'general',
    hashtags: deleted || !Array.isArray(doc.hashtags) ? [] : [...doc.hashtags],
    mentions: deleted || !Array.isArray(doc.mentions) ? [] : [...doc.mentions],
    likesCount: deleted || !Array.isArray(doc.likes) ? 0 : doc.likes.length,
    repostsCount: deleted || !Array.isArray(doc.reposts) ? 0 : doc.reposts.length,
    repliesCount: doc.repliesCount ?? 0,
    bookmarksCount: deleted || !Array.isArray(doc.bookmarks) ? 0 : doc.bookmarks.length,
    views: doc.views ?? 0,
    likedByMe: !deleted && hasIdMatch(doc.likes, viewerId),
    repostedByMe: !deleted && hasIdMatch(doc.reposts, viewerId),
    bookmarkedByMe: !deleted && hasIdMatch(doc.bookmarks, viewerId),
    ...(doc.aiStatus ? { aiStatus: doc.aiStatus } : {}),
    aiFailure: doc.aiFailure ? serializeAIFailure(doc.aiFailure) : null,
    aiMeta: deleted ? null : resolvedMeta,
    createdAt: toIsoString(doc.createdAt),
  };
}
