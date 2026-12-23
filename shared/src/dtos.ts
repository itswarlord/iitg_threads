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
