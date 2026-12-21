export type ProviderId = 'gemini' | 'groq' | 'openrouter';
export type AITag = 'grok' | ProviderId;
export type RouteCategory = 'quick_qa' | 'reasoning' | 'coding' | 'creative' | 'general';
export type NotificationType = 'like' | 'repost' | 'follow' | 'reply' | 'ai_reply';
export type CheckpointMode = 'none' | 'llm' | 'heuristic';

export interface UserSummaryDTO {
  id: string;
  handle: string;
  name: string;
  isAI: boolean;
  aiTag?: AITag;
}

export interface UserDTO extends UserSummaryDTO {
  username: string;
  bio: string;
  onboarded: boolean;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  isFollowing?: boolean;
  createdAt: string;
}

export interface AIMessageMetaDTO {
  triggerTag: AITag;
  providerUsed: ProviderId;
  modelUsed: string;
  category: RouteCategory;
  routingReason: string;
  stickinessApplied: boolean;
  fallbackUsed: boolean;
  fallbackChain: ProviderId[];
  contextTurns: number;
  siblingCount: number;
  checkpointMode: CheckpointMode;
  contextChars: number;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  cacheHit: boolean;
}

export interface AIFailureDTO {
  triggerTag: AITag;
  triggerAuthorId: string;
  errorMessage: string;
  retryable: boolean;
  attemptedProviders: ProviderId[];
}

export interface PostDTO {
  id: string;
  author: UserSummaryDTO | null;
  content: string;
  deleted: boolean;
  parentPostId: string | null;
  rootPostId: string | null;
  repostOf: PostDTO | null;
  hashtags: string[];
  mentions: string[];
  likesCount: number;
  repostsCount: number;
  repliesCount: number;
  bookmarksCount: number;
  views: number;
  likedByMe: boolean;
  repostedByMe: boolean;
  bookmarkedByMe: boolean;
  aiStatus?: 'ok' | 'failed';
  aiFailure?: AIFailureDTO | null;
  aiMeta: AIMessageMetaDTO | null;
  createdAt: string;
}

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  actor: UserSummaryDTO;
  postId: string | null;
  postPreview?: string;
  read: boolean;
  createdAt: string;
}

export interface TrendDTO {
  tag: string;
  count: number;
  category: string;
}

export interface NewsItemDTO {
  id: string;
  title: string;
  category: string;
  postId: string;
  authorHandle: string;
  engagementCount: number;
}

export interface PendingAIReplyDTO {
  pendingId: string;
  targetPostId: string;
  triggerTag: AITag;
  retryOfPostId?: string;
}

export interface RoutingDecisionDTO {
  category: RouteCategory;
  primaryProvider: ProviderId;
  groqTier: 'fast' | 'reason' | null;
  fallbackChain: ProviderId[];
  stickinessApplied: boolean;
  routingReason: string;
  scores: Record<RouteCategory, number>;
}

export type SSEEvent =
  | {
      type: 'meta';
      data: {
        provider: ProviderId;
        model: string;
        category: RouteCategory;
        routingReason: string;
        stickinessApplied: boolean;
        cacheHit: boolean;
        fallbackUsed: boolean;
        contextTurns: number;
        siblingCount: number;
        checkpointMode: CheckpointMode;
      };
    }
  | { type: 'delta'; data: { chunk: string } }
  | { type: 'done'; data: { post: PostDTO } }
  | { type: 'error'; data: { message: string; failedPost?: PostDTO } };

export interface ProviderHealthDTO {
  provider: ProviderId;
  configured: boolean;
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  cooldownRemainingSec: number;
  avgLatencyMs: number;
  totalCalls: number;
  fallbackCount: number;
}

export interface GrokTelemetryDTO {
  providers: ProviderHealthDTO[];
  totalAIReplies: number;
  cacheHits: number;
  tokensSavedEstimate: number;
  routingSplit: Record<ProviderId, number>;
  recentDecisions: Array<{
    postId: string;
    triggerTag: AITag;
    providerUsed: ProviderId;
    category: RouteCategory;
    latencyMs: number;
    cacheHit: boolean;
    fallbackUsed: boolean;
    checkpointMode: CheckpointMode;
    createdAt: string;
  }>;
}
