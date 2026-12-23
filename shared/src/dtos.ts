export type ProviderId = 'gemini' | 'groq' | 'openrouter';
export type AITag = 'grok' | ProviderId;
export type RouteCategory = 'quick_qa' | 'reasoning' | 'coding' | 'creative' | 'general';
export type NotificationType = 'like' | 'repost' | 'follow' | 'reply' | 'ai_reply';
export type CheckpointMode = 'none' | 'llm' | 'heuristic';

export const POST_CHANNELS = [
  'general',
  'academics',
  'hostels',
  'clubs',
  'placements',
  'lostfound',
] as const;
export type PostChannel = (typeof POST_CHANNELS)[number];

export const CHANNEL_META: Record<PostChannel, { label: string; placeholder: string }> = {
  general: { label: 'General', placeholder: "What's happening on campus?" },
  academics: { label: 'Academics', placeholder: 'Course code, doubt, or exam note… Tag @grok' },
  hostels: { label: 'Hostels', placeholder: 'Hostel update, mess note, or maintenance alert…' },
  clubs: { label: 'Clubs & Fests', placeholder: 'Club event, workshop, or fest announcement…' },
  placements: { label: 'Placements', placeholder: 'Intern, placement prep, OA tip, or CCD update…' },
  lostfound: { label: 'Lost & Found', placeholder: 'Item, last seen location, and how to reach you…' },
};

export const STUDENT_HOSTELS = [
  'Kapili',
  'Brahmaputra',
  'Lohit',
  'Umiam',
  'Barak',
  'Manas',
  'Dihing',
  'Kameng',
  'Disang',
  'Siang',
  'Subansiri',
  'Dhansiri',
  'Gaurang',
  'Married Scholars',
] as const;

export const STUDENT_BRANCHES = [
  'CSE',
  'DS&AI',
  'MnC',
  'ECE',
  'EEE',
  'ME',
  'CE',
  'CL',
  'BT',
  'EP',
  'Design',
  'CH',
  'HSS',
] as const;

export const STUDENT_YEARS = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  'MTech',
  'MSc',
  'PhD',
] as const;

export const IITG_HOSTELS = [...STUDENT_HOSTELS, 'Campus'] as const;
export const IITG_BRANCHES = [...STUDENT_BRANCHES, 'Club'] as const;
export const IITG_YEARS = [...STUDENT_YEARS, 'Club', 'Official'] as const;

export interface UserFlairDTO {
  hostel?: string;
  branch?: string;
  yearLabel?: string;
}

export interface RollLookupDTO {
  rollNumber: string;
  name: string;
  hostel: string;
  branch: string;
  yearLabel: string;
  matched: boolean;
}

export interface UserSummaryDTO {
  id: string;
  handle: string;
  name: string;
  isAI: boolean;
  aiTag?: AITag;
  verified?: boolean;
  flair?: UserFlairDTO;
}

export interface UserDTO extends UserSummaryDTO {
  username: string;
  bio: string;
  onboarded: boolean;
  rollNumber?: string; // owner-only: emitted exclusively on self-scoped auth/profile endpoints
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
  userContextApplied?: boolean;
  userContextChars?: number;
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
  channel: PostChannel;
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
  feedReason?: string;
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
  personalized?: boolean;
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

// --- 3-Tier User Context, Graph & Dual MRI Scan DTOs ---

export type UserSignalType =
  | 'view'
  | 'search'
  | 'like'
  | 'unlike'
  | 'repost'
  | 'unrepost'
  | 'bookmark'
  | 'unbookmark'
  | 'reply'
  | 'create_post'
  | 'follow'
  | 'unfollow'
  | 'ai_prompt'
  | 'mute_topic';

export type DossierMode = 'llm' | 'fallback' | 'none';
export type GraphNodeType = 'user' | 'channel' | 'tag' | 'author';
export type GraphEdgeType =
  | 'engages_channel'
  | 'engages_tag'
  | 'engages_author'
  | 'co_occurs_tag';

export interface UserSignalDTO {
  id: string;
  type: UserSignalType;
  weight: number;
  postId?: string;
  targetHandle?: string;
  channel?: PostChannel;
  hashtags: string[];
  aiCategory?: RouteCategory;
  aiTag?: AITag;
  query?: string;
  createdAt: string;
}

export interface ScoredItemDTO {
  key: string;
  label: string;
  score: number;
  rawWeight?: number;
  prior?: boolean;
}

export interface UserContextSettingsDTO {
  personalizeFeed: boolean;
  personalizeAI: boolean;
  mutedKeys: string[];
}

export interface UserGraphNodeDTO {
  id: string;
  type: GraphNodeType;
  label: string;
  weight: number;
}

export interface UserGraphEdgeDTO {
  src: string;
  dst: string;
  edgeType: GraphEdgeType;
  weight: number;
  evidenceCount: number;
}

export interface FeedRankDiffItemDTO {
  postId: string;
  preview: string;
  channel: PostChannel;
  authorHandle: string;
  globalRank: number;
  personalizedRank: number;
  delta: number;
  reason: string;
}

export interface UserContextMRIDTO {
  settings: UserContextSettingsDTO;
  tier1: {
    source: 'redis' | 'mongo_fallback';
    windowSize: number;
    events: UserSignalDTO[];
    staticFlair: UserFlairDTO;
    bio: string;
  };
  tier2: {
    topChannels: ScoredItemDTO[];
    topHashtags: ScoredItemDTO[];
    topAuthors: Array<{ userId: string; handle: string; score: number }>;
    aiCategories: ScoredItemDTO[];
    profileMarkdown: string;
    dossierMode: DossierMode;
    dossierUpdatedAt: string | null;
    signalsUpdatedAt: string | null;
    usedPrior: boolean;
  };
  tier3: {
    nodes: UserGraphNodeDTO[];
    edges: UserGraphEdgeDTO[];
  };
  rankingDiff: FeedRankDiffItemDTO[];
}

export interface UserContextSnippetDTO {
  text: string;
  source: 'llm' | 'fallback' | 'flair';
  topChannels: string[];
  topHashtags: string[];
  topAiCategories: RouteCategory[];
}

export type ContextScanRole =
  | 'root'
  | 'quote'
  | 'checkpoint'
  | 'tier1'
  | 'sibling'
  | 'trigger'
  | 'dropped';

export interface ProviderContextScanDTO {
  provider: ProviderId;
  totalBudget: number;
  usedChars: number;
  sections: {
    userContext: number;
    rootQuote: number;
    siblings: number;
    tier2: number;
    tier1: number;
    trigger: number;
  };
  roles: Record<string, ContextScanRole>;
  checkpointSummary: string | null;
  checkpointMode: CheckpointMode;
  checkpointPostId: string | null;
  siblingPostIds: string[];
  droppedPostIds: string[];
  userContextPreview: string | null;
}

export interface ThreadContextScanDTO {
  targetPostId: string;
  providers: Record<ProviderId, ProviderContextScanDTO>;
  defaultProvider: ProviderId;
  userContextIncluded: boolean;
}
