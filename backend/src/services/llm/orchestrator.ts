import crypto from 'node:crypto';
import type {
  AIMessageMetaDTO,
  AITag,
  PendingAIReplyDTO,
  PostDTO,
  ProviderId,
  RouteCategory,
  UserContextSnippetDTO,
} from '@shared';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import { AppError } from '../../middleware/errorHandler';
import { AIMessageMetaModel } from '../../models/AIMessageMeta';
import { PostModel } from '../../models/Post';
import { UserModel } from '../../models/User';
import { logger } from '../../utils/logger';
import { parsePostText } from '../../utils/parsers';
import { type SerializablePost, serializePost } from '../../utils/serialize';
import { POST_POPULATE_PATHS } from '../feed.service';
import { createNotification } from '../notification.service';
import { aiStreamBus } from './aiStreamBus';
import { computeScopeHash } from '../userContext.service';
import { type CheckpointDeps, maybeCheckpointSummary } from './checkpoint';
import {
  type BuiltContext,
  buildContext,
  type ContextDeps,
  type ContextPostNode,
  defaultFetchPostById,
  idStr,
  shrinkContextForProvider,
  walkBranchAncestors,
} from './context';
import { geminiAdapter } from './providers/gemini';
import { groqAdapter } from './providers/groq';
import { openrouterAdapter } from './providers/openrouter';
import {
  classifyThrownError,
  type ProviderAdapter,
  ProviderError,
} from './providers/types';
import { type ContextTurn, decideRoute } from './router';

const ALL_PROVIDERS: ProviderId[] = ['gemini', 'groq', 'openrouter'];
const LEADING_SPEAKER_TAG_RE = /^(?:\s*(?:\[@[a-z0-9_]+\]\s*:?|@[a-z0-9_]+\s*:)\s*)+/i;
const MAX_AI_CONTENT_CHARS = 2000;
const DEDUPE_TTL_SEC = 10;
const RETRY_COOLDOWN_SEC = 5;

const inMemoryExpiryMap = new Map<string, number>();

function acquireInMemoryLock(key: string, ttlSec: number): boolean {
  const now = Date.now();
  for (const [k, exp] of inMemoryExpiryMap.entries()) {
    if (exp <= now) inMemoryExpiryMap.delete(k);
  }
  const existing = inMemoryExpiryMap.get(key);
  if (existing && existing > now) return false;
  inMemoryExpiryMap.set(key, now + ttlSec * 1000);
  return true;
}

/**
 * Strips accidental echoed speaker tags such as `[@grok]: ` from model outputs.
 */
export function stripLeadingSpeakerTag(text: string): string {
  return text.replace(LEADING_SPEAKER_TAG_RE, '').trimStart();
}

function createLeadingTagStripper(emit: (chunk: string) => void): {
  push: (chunk: string) => boolean;
  flush: () => void;
  reset: () => void;
} {
  let decided = false;
  let head = '';

  const flushHead = (): boolean => {
    if (decided) return false;
    decided = true;
    const cleaned = stripLeadingSpeakerTag(head);
    head = '';
    if (cleaned) {
      emit(cleaned);
      return true;
    }
    return false;
  };

  return {
    push(chunk: string): boolean {
      if (!chunk) return false;
      if (decided) {
        emit(chunk);
        return true;
      }
      head += chunk;
      const trimmed = head.trimStart();
      if (!trimmed) return false;
      if (
        (!trimmed.startsWith('[') && !trimmed.startsWith('@')) ||
        (trimmed.length >= 2 && !trimmed.startsWith('[@') && !trimmed.startsWith('@'))
      ) {
        return flushHead();
      }
      const stripped = stripLeadingSpeakerTag(head);
      if (
        stripped.length > 0 &&
        stripped.length < head.length &&
        !stripped.startsWith('[') &&
        !stripped.startsWith('@')
      ) {
        decided = true;
        head = '';
        emit(stripped);
        return true;
      }
      if (head.length >= 32 || head.includes('\n')) {
        return flushHead();
      }
      return false;
    },
    flush() {
      flushHead();
    },
    reset() {
      if (!decided) head = '';
    },
  };
}

export interface AIUserRef {
  id: string;
  handle: string;
  name: string;
  aiTag?: AITag;
}

export interface CachedAIReplyValue {
  content: string;
  providerUsed: ProviderId;
  modelUsed: string;
  category: AIMessageMetaDTO['category'];
  routingReason: string;
  promptTokens: number;
  completionTokens: number;
  userContextApplied?: boolean;
  userContextChars?: number;
}

export interface LoadedRetryTarget {
  failedPost: {
    id: string;
    parentPostId: string | null;
    rootPostId: string | null;
    aiStatus?: 'ok' | 'failed';
    aiFailure?: {
      triggerTag: AITag;
      triggerAuthorId: string;
      errorMessage: string;
      retryable: boolean;
      attemptedProviders: ProviderId[];
    } | null;
    deletedAt?: Date | string | null;
  };
  parentPost: ContextPostNode | null;
}

export interface OrchestratorDeps {
  adapters?: Partial<Record<ProviderId, ProviderAdapter>>;
  configuredProviders?: Set<ProviderId>;
  findAIUserByTag?: (tag: AITag) => Promise<AIUserRef | null>;
  persistAISuccess?: (input: {
    aiUserId: string;
    triggerAuthorId: string;
    parentPostId: string;
    rootPostId: string;
    content: string;
    meta: AIMessageMetaDTO;
    retryOfPostId?: string;
  }) => Promise<PostDTO>;
  persistAIFailure?: (input: {
    aiUserId?: string;
    triggerTag: AITag;
    triggerAuthorId: string;
    parentPostId: string;
    rootPostId: string;
    errorMessage: string;
    retryable: boolean;
    attemptedProviders: ProviderId[];
    retryOfPostId?: string;
  }) => Promise<PostDTO>;
  loadPostForRetry?: (postId: string) => Promise<LoadedRetryTarget | null>;
  acquireDedupe?: (key: string, ttlSec: number) => Promise<boolean>;
  acquireRetryCooldown?: (postId: string, ttlSec: number) => Promise<boolean>;
  getOpenCircuits?: () => Promise<Set<ProviderId>>;
  tryClaimHalfOpenProbe?: (provider: ProviderId) => Promise<boolean>;
  recordProviderSuccess?: (provider: ProviderId) => Promise<void>;
  recordProviderFailure?: (
    provider: ProviderId,
    opts: { immediateOpen: boolean; countsTowardCircuit: boolean },
  ) => Promise<void>;
  getCachedReply?: (params: {
    tag: AITag;
    modelVersion: string;
    content: string;
    parentPostId: string | null;
    repostOfId: string | null;
    scopeHash?: string;
  }) => Promise<CachedAIReplyValue | null>;
  setCachedReply?: (params: {
    tag: AITag;
    modelVersion: string;
    content: string;
    parentPostId: string | null;
    repostOfId: string | null;
    scopeHash?: string;
    value: CachedAIReplyValue;
  }) => Promise<void>;
  getUserContextSnippet?: (userId: string) => Promise<UserContextSnippetDTO | null>;
  recordAISignal?: (input: {
    userId: string;
    aiTag: AITag;
    aiCategory: RouteCategory;
    postId: string;
  }) => void;
  checkUserCacheLimit?: (userId: string) => Promise<boolean>;
  checkUserLLMLimit?: (userId: string) => Promise<boolean>;
  checkIpLimit?: (ip: string) => Promise<boolean>;
  invalidateCachesOnAIReply?: (params: {
    aiUserId: string;
    aiHandle: string;
    parentPostId: string;
    rootPostId: string;
  }) => Promise<void>;
  contextDeps?: ContextDeps;
  checkpointDeps?: CheckpointDeps;
  maybeCheckpointFn?: typeof maybeCheckpointSummary;
}

let defaultOrchestratorDeps: OrchestratorDeps = {};

export function setOrchestratorDeps(deps: OrchestratorDeps): void {
  defaultOrchestratorDeps = deps;
}

async function defaultFindAIUserByTag(tag: AITag): Promise<AIUserRef | null> {
  const user = await UserModel.findOne({
    isAI: true,
    $or: [{ aiTag: tag }, { handle: tag }],
  })
    .select('_id handle name aiTag')
    .lean();
  if (!user) return null;
  return {
    id: String(user._id),
    handle: user.handle,
    name: user.name,
    aiTag: user.aiTag ?? tag,
  };
}

async function defaultPersistAISuccess(input: {
  aiUserId: string;
  triggerAuthorId: string;
  parentPostId: string;
  rootPostId: string;
  content: string;
  meta: AIMessageMetaDTO;
  retryOfPostId?: string;
}): Promise<PostDTO> {
  const parsed = parsePostText(input.content);
  let postId: unknown;

  if (input.retryOfPostId) {
    // Atomic aiStatus guard prevents two concurrent retries from double-incrementing repliesCount.
    const updated = await PostModel.findOneAndUpdate(
      { _id: input.retryOfPostId, aiStatus: 'failed' },
      {
        $set: {
          content: input.content,
          hashtags: parsed.hashtags,
          mentions: parsed.mentions,
          aiStatus: 'ok',
          aiFailure: null,
        },
      },
      { new: true },
    )
      .select('_id')
      .lean();
    if (!updated) {
      throw new AppError(409, 'RETRY_CONFLICT', 'AI reply retry already completed or post not found');
    }
    postId = updated._id;
    await AIMessageMetaModel.deleteMany({ post: postId });
  } else {
    const created = await PostModel.create({
      author: input.aiUserId,
      content: input.content,
      parentPostId: input.parentPostId,
      rootPostId: input.rootPostId,
      hashtags: parsed.hashtags,
      mentions: parsed.mentions,
      aiStatus: 'ok',
      aiFailure: null,
    });
    postId = created._id;
  }

  const metaDoc = await AIMessageMetaModel.create({
    post: postId,
    triggerTag: input.meta.triggerTag,
    providerUsed: input.meta.providerUsed,
    modelUsed: input.meta.modelUsed,
    category: input.meta.category,
    routingReason: input.meta.routingReason,
    stickinessApplied: input.meta.stickinessApplied,
    fallbackUsed: input.meta.fallbackUsed,
    fallbackChain: input.meta.fallbackChain,
    contextTurns: input.meta.contextTurns,
    siblingCount: input.meta.siblingCount,
    checkpointMode: input.meta.checkpointMode,
    contextChars: input.meta.contextChars,
    promptTokens: input.meta.promptTokens,
    completionTokens: input.meta.completionTokens,
    latencyMs: input.meta.latencyMs,
    cacheHit: input.meta.cacheHit,
    userContextApplied: input.meta.userContextApplied ?? false,
    userContextChars: input.meta.userContextChars ?? 0,
  });

  await Promise.all([
    PostModel.updateOne({ _id: postId }, { $set: { aiMeta: metaDoc._id } }),
    PostModel.updateOne({ _id: input.parentPostId }, { $inc: { repliesCount: 1 } }),
    createNotification({
      recipientId: input.triggerAuthorId,
      actorId: input.aiUserId,
      type: 'ai_reply',
      postId: String(postId),
    }),
  ]);

  const populated = (await PostModel.findById(postId)
    .populate(POST_POPULATE_PATHS)
    .lean()) as unknown as SerializablePost | null;
  if (!populated) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Failed to load AI reply post');
  }
  return serializePost(populated, input.triggerAuthorId);
}

async function defaultPersistAIFailure(input: {
  aiUserId?: string;
  triggerTag: AITag;
  triggerAuthorId: string;
  parentPostId: string;
  rootPostId: string;
  errorMessage: string;
  retryable: boolean;
  attemptedProviders: ProviderId[];
  retryOfPostId?: string;
}): Promise<PostDTO> {
  const aiFailure = {
    triggerTag: input.triggerTag,
    triggerAuthorId: input.triggerAuthorId,
    errorMessage: input.errorMessage,
    retryable: input.retryable,
    attemptedProviders: input.attemptedProviders,
  };

  let postId: unknown;
  if (input.retryOfPostId) {
    // Atomic aiStatus guard ensures a stale retry never overwrites a succeeded reply.
    const updated = await PostModel.findOneAndUpdate(
      { _id: input.retryOfPostId, aiStatus: 'failed' },
      { $set: { content: '', aiStatus: 'failed', aiFailure } },
      { new: true },
    )
      .select('_id')
      .lean();
    if (!updated) {
      throw new AppError(409, 'RETRY_CONFLICT', 'AI reply retry already completed or post not found');
    }
    postId = updated._id;
  } else {
    const aiUserId = input.aiUserId ?? (await defaultFindAIUserByTag(input.triggerTag))?.id;
    if (!aiUserId) {
      throw new AppError(500, 'AI_USER_MISSING', `AI account @${input.triggerTag} not found`);
    }
    const created = await PostModel.create({
      author: aiUserId,
      content: '',
      parentPostId: input.parentPostId,
      rootPostId: input.rootPostId,
      aiStatus: 'failed',
      aiFailure,
    });
    postId = created._id;
  }

  const populated = (await PostModel.findById(postId)
    .populate(POST_POPULATE_PATHS)
    .lean()) as unknown as SerializablePost | null;
  if (!populated) {
    throw new AppError(500, 'INTERNAL_ERROR', 'Failed to load failed AI reply');
  }
  return serializePost(populated, input.triggerAuthorId);
}

async function defaultLoadPostForRetry(postId: string): Promise<LoadedRetryTarget | null> {
  if (!mongoose.isValidObjectId(postId)) {
    throw new AppError(400, 'INVALID_ID', 'Invalid post id');
  }
  const failed = await PostModel.findById(postId)
    .select('_id parentPostId rootPostId aiStatus aiFailure deletedAt')
    .lean();
  if (!failed) return null;

  const parentId = idStr(failed.parentPostId);
  const parentPost = parentId ? await defaultFetchPostById(parentId) : null;

  return {
    failedPost: {
      id: String(failed._id),
      parentPostId: parentId,
      rootPostId: idStr(failed.rootPostId),
      aiStatus: failed.aiStatus ?? undefined,
      aiFailure: failed.aiFailure
        ? {
            triggerTag: failed.aiFailure.triggerTag,
            triggerAuthorId: String(failed.aiFailure.triggerAuthorId),
            errorMessage: failed.aiFailure.errorMessage,
            retryable: failed.aiFailure.retryable,
            attemptedProviders: failed.aiFailure.attemptedProviders ?? [],
          }
        : null,
      deletedAt: failed.deletedAt,
    },
    parentPost,
  };
}

function providerModelSignature(p: ProviderId, adapter: ProviderAdapter): string {
  if (p === 'groq') {
    return `${p}:${adapter.resolveModel({ groqTier: 'fast' })}/${adapter.resolveModel({ groqTier: 'reason' })}`;
  }
  return `${p}:${adapter.resolveModel()}`;
}

function buildModelVersionHash(
  tag: AITag,
  adapters: Record<ProviderId, ProviderAdapter>,
): string {
  const signature =
    tag === 'grok'
      ? ALL_PROVIDERS.map((p) => providerModelSignature(p, adapters[p])).join('|')
      : providerModelSignature(tag, adapters[tag]);
  return crypto.createHash('sha256').update(signature).digest('hex').slice(0, 8);
}

function toSafeFailureMessage(err: unknown): string {
  if (err instanceof ProviderError) {
    if (err.kind === 'auth') return `Provider ${err.provider} authentication failed — check API key`;
    if (err.kind === 'rate_limit') return `Provider ${err.provider} rate limit reached — retry in a moment`;
    if (err.kind === 'timeout') return `Provider ${err.provider} timed out — retry in a moment`;
    if (err.kind === 'unconfigured') return `Provider @${err.provider} is not configured`;
    if (err.kind === 'bad_request') return `Provider ${err.provider} rejected the request payload`;
    return `Provider ${err.provider} is temporarily unavailable — retry in a moment`;
  }
  return 'AI generation failed — please retry in a moment';
}

function mapNodesToRouteTurns(nodes: ContextPostNode[]): ContextTurn[] {
  return nodes.map((node) => {
    const deleted = Boolean(node.deletedAt);
    const author =
      node.author && typeof node.author === 'object' && 'handle' in node.author
        ? (node.author as { handle?: string; isAI?: boolean; aiTag?: AITag })
        : {};
    const meta =
      node.aiMeta && typeof node.aiMeta === 'object' && 'providerUsed' in node.aiMeta
        ? (node.aiMeta as { providerUsed?: ProviderId; category?: AIMessageMetaDTO['category'] })
        : {};
    return {
      id: idStr(node._id) ?? undefined,
      authorHandle: deleted ? 'deleted' : author.handle || 'user',
      isAI: deleted ? false : Boolean(author.isAI),
      aiTag: deleted ? undefined : author.aiTag,
      providerUsed: deleted ? undefined : meta.providerUsed,
      category: deleted ? undefined : meta.category,
      content: deleted ? '[Post deleted]' : node.content ?? '',
      deleted,
    };
  });
}

function isRetryConflict(err: unknown): boolean {
  return err instanceof AppError && err.code === 'RETRY_CONFLICT';
}

class Orchestrator {
  private readonly activeJobs = new Set<Promise<void>>();
  private readonly inFlightRetries = new Set<string>();

  async waitForIdle(): Promise<void> {
    while (this.activeJobs.size > 0) {
      await Promise.allSettled([...this.activeJobs]);
    }
  }

  private trackJob(job: Promise<void>): void {
    this.activeJobs.add(job);
    job.finally(() => {
      this.activeJobs.delete(job);
    });
  }

  private resolveAdapters(deps: OrchestratorDeps): Record<ProviderId, ProviderAdapter> {
    return {
      gemini: deps.adapters?.gemini ?? geminiAdapter,
      groq: deps.adapters?.groq ?? groqAdapter,
      openrouter: deps.adapters?.openrouter ?? openrouterAdapter,
    };
  }

  private resolveConfiguredSet(
    deps: OrchestratorDeps,
    adapters: Record<ProviderId, ProviderAdapter>,
  ): Set<ProviderId> {
    if (deps.configuredProviders) return deps.configuredProviders;
    return new Set(ALL_PROVIDERS.filter((p) => adapters[p].isConfigured()));
  }

  async triggerForPost(
    input: {
      post: ContextPostNode;
      triggerAuthorId: string;
      triggerAuthorHandle: string;
      aiTags: AITag[];
      clientIp: string;
    },
    overrideDeps?: OrchestratorDeps,
  ): Promise<PendingAIReplyDTO[]> {
    const deps: OrchestratorDeps = { ...defaultOrchestratorDeps, ...overrideDeps };
    const tags = input.aiTags.slice(0, env.AI_MAX_TAGS_PER_POST);
    if (tags.length === 0) return [];

    const postId = idStr(input.post._id);
    if (!postId) return [];

    const parentKey = idStr(input.post.parentPostId) ?? 'root';
    const contentHash = crypto
      .createHash('sha256')
      .update(input.post.content ?? '')
      .digest('hex')
      .slice(0, 16);
    const dedupeKey = `dedupe:ai:${input.triggerAuthorId}:${parentKey}:${contentHash}`;
    const acquireDedupe =
      deps.acquireDedupe ?? (async (key: string, ttl: number) => acquireInMemoryLock(key, ttl));

    const acquired = await acquireDedupe(dedupeKey, DEDUPE_TTL_SEC);
    if (!acquired) {
      return [];
    }

    const pendingList: PendingAIReplyDTO[] = tags.map((tag) => {
      const pendingId = crypto.randomUUID();
      aiStreamBus.initStream(pendingId, input.triggerAuthorId, postId);
      return {
        pendingId,
        targetPostId: postId,
        triggerTag: tag,
      };
    });

    const batchJob = Promise.allSettled(
      pendingList.map((pending) =>
        this.runSingleTag(
          {
            pendingId: pending.pendingId,
            tag: pending.triggerTag,
            triggerPost: input.post,
            targetPostId: postId,
            rootPostId: idStr(input.post.rootPostId) ?? postId,
            triggerAuthorId: input.triggerAuthorId,
            clientIp: input.clientIp,
          },
          deps,
        ),
      ),
    ).then(() => undefined);

    this.trackJob(batchJob);
    return pendingList;
  }

  async retryFailedPost(
    input: {
      postId: string;
      userId: string;
      clientIp: string;
    },
    overrideDeps?: OrchestratorDeps,
  ): Promise<PendingAIReplyDTO> {
    const deps: OrchestratorDeps = { ...defaultOrchestratorDeps, ...overrideDeps };
    const loadPostForRetry = deps.loadPostForRetry ?? defaultLoadPostForRetry;
    const loaded = await loadPostForRetry(input.postId);
    if (!loaded || loaded.failedPost.deletedAt) {
      throw new AppError(404, 'NOT_FOUND', 'Post not found');
    }

    const { failedPost, parentPost } = loaded;
    if (failedPost.aiStatus !== 'failed' || !failedPost.aiFailure) {
      throw new AppError(400, 'INVALID_RETRY', 'Only failed AI replies can be retried');
    }
    if (failedPost.aiFailure.triggerAuthorId !== input.userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the original author can retry this AI reply');
    }
    if (!parentPost || parentPost.deletedAt || !failedPost.parentPostId) {
      throw new AppError(400, 'POST_UNAVAILABLE', 'Target post is no longer available');
    }

    if (this.inFlightRetries.has(failedPost.id)) {
      throw new AppError(409, 'RETRY_CONFLICT', 'A retry for this AI reply is already in progress');
    }
    this.inFlightRetries.add(failedPost.id);

    let jobStarted = false;
    try {
      const acquireCooldown =
        deps.acquireRetryCooldown ??
        (async (pid: string, ttl: number) => acquireInMemoryLock(`retry:cooldown:${pid}`, ttl));
      if (!(await acquireCooldown(input.postId, RETRY_COOLDOWN_SEC))) {
        throw new AppError(429, 'RATE_LIMITED', 'Please wait a few seconds before retrying');
      }

      const [ipAllowed, userLLMAllowed] = await Promise.all([
        deps.checkIpLimit ? deps.checkIpLimit(input.clientIp) : Promise.resolve(true),
        deps.checkUserLLMLimit ? deps.checkUserLLMLimit(input.userId) : Promise.resolve(true),
      ]);
      if (!ipAllowed || !userLLMAllowed) {
        throw new AppError(429, 'RATE_LIMITED', 'AI rate limit reached — please try again shortly');
      }

      const pendingId = crypto.randomUUID();
      const triggerTag = failedPost.aiFailure.triggerTag;
      aiStreamBus.initStream(pendingId, input.userId, failedPost.parentPostId);

      const pending: PendingAIReplyDTO = {
        pendingId,
        targetPostId: failedPost.parentPostId,
        triggerTag,
        retryOfPostId: failedPost.id,
      };

      const job = this.runSingleTag(
        {
          pendingId,
          tag: triggerTag,
          triggerPost: parentPost,
          targetPostId: failedPost.parentPostId,
          rootPostId: failedPost.rootPostId ?? failedPost.parentPostId,
          triggerAuthorId: input.userId,
          clientIp: input.clientIp,
          retryOfPostId: failedPost.id,
          skipRateLimitCheck: true,
        },
        deps,
      ).finally(() => {
        this.inFlightRetries.delete(failedPost.id);
      });
      this.trackJob(job);
      jobStarted = true;
      return pending;
    } finally {
      if (!jobStarted) {
        this.inFlightRetries.delete(failedPost.id);
      }
    }
  }

  private async runSingleTag(
    params: {
      pendingId: string;
      tag: AITag;
      triggerPost: ContextPostNode;
      targetPostId: string;
      rootPostId: string;
      triggerAuthorId: string;
      clientIp: string;
      retryOfPostId?: string;
      skipRateLimitCheck?: boolean;
    },
    deps: OrchestratorDeps,
  ): Promise<void> {
    const startedAt = Date.now();
    const adapters = this.resolveAdapters(deps);
    const configured = this.resolveConfiguredSet(deps, adapters);
    const findAIUserByTag = deps.findAIUserByTag ?? defaultFindAIUserByTag;
    const persistAISuccess = deps.persistAISuccess ?? defaultPersistAISuccess;
    const persistAIFailure = deps.persistAIFailure ?? defaultPersistAIFailure;

    const handleRetryConflict = () => {
      logger.warn('[ERROR]', 'Retry conflict: skipped failure overwrite for completed AI retry', {
        tag: params.tag,
        retryOfPostId: params.retryOfPostId,
      });
      aiStreamBus.emitError(params.pendingId, 'AI reply retry already completed');
    };

    const failWithPost = async (opts: {
      aiUserId?: string;
      errorMessage: string;
      retryable: boolean;
      attemptedProviders: ProviderId[];
    }) => {
      try {
        const failedPost = await persistAIFailure({
          aiUserId: opts.aiUserId,
          triggerTag: params.tag,
          triggerAuthorId: params.triggerAuthorId,
          parentPostId: params.targetPostId,
          rootPostId: params.rootPostId,
          errorMessage: opts.errorMessage,
          retryable: opts.retryable,
          attemptedProviders: opts.attemptedProviders,
          retryOfPostId: params.retryOfPostId,
        });
        aiStreamBus.emitError(params.pendingId, opts.errorMessage, failedPost);
      } catch (persistErr) {
        if (isRetryConflict(persistErr)) {
          handleRetryConflict();
          return;
        }
        logger.error('[ERROR]', 'Failed to persist AI failure record', {
          error: persistErr instanceof Error ? persistErr.message : String(persistErr),
        });
        aiStreamBus.emitError(params.pendingId, opts.errorMessage);
      }
    };

    try {
      const aiUser = await findAIUserByTag(params.tag);
      if (!aiUser) {
        await failWithPost({
          errorMessage: `AI account @${params.tag} is unavailable`,
          retryable: false,
          attemptedProviders: [],
        });
        return;
      }

      // Direct provider tag that is unconfigured must fail cleanly without substituting
      if (params.tag !== 'grok' && !configured.has(params.tag)) {
        await failWithPost({
          aiUserId: aiUser.id,
          errorMessage: `Provider @${params.tag} is not configured — add API key and model to enable`,
          retryable: true,
          attemptedProviders: [],
        });
        return;
      }

      if (params.tag === 'grok' && configured.size === 0) {
        await failWithPost({
          aiUserId: aiUser.id,
          errorMessage: 'No AI providers are configured yet',
          retryable: true,
          attemptedProviders: [],
        });
        return;
      }

      if (!params.skipRateLimitCheck && deps.checkIpLimit) {
        const ipOk = await deps.checkIpLimit(params.clientIp);
        if (!ipOk) {
          logger.warn('[RATE LIMIT]', 'IP backstop limit exceeded', { tag: params.tag });
          await failWithPost({
            aiUserId: aiUser.id,
            errorMessage: 'AI rate limit reached — retry in a moment',
            retryable: true,
            attemptedProviders: [],
          });
          return;
        }
      }

      const openCircuits = deps.getOpenCircuits
        ? await deps.getOpenCircuits()
        : new Set<ProviderId>();

      const parentId = idStr(params.triggerPost.parentPostId);
      const fetchById = deps.contextDeps?.fetchPostById ?? defaultFetchPostById;
      let walkedAncestors: Awaited<ReturnType<typeof walkBranchAncestors>> | undefined;
      let routeAncestors: ContextTurn[] = [];
      if (parentId) {
        walkedAncestors = await walkBranchAncestors(parentId, new Set([params.targetPostId]), fetchById);
        routeAncestors = mapNodesToRouteTurns(walkedAncestors.nodes);
      }

      const decision = decideRoute({
        triggerTag: params.tag,
        content: params.triggerPost.content ?? '',
        threadTurns: routeAncestors.length,
        ancestors: routeAncestors,
        openCircuits,
        configuredProviders: configured,
      });

      logger.info('[GROK ROUTE]', `@${params.tag} -> ${decision.primaryProvider}`, {
        category: decision.category,
        stickinessApplied: decision.stickinessApplied,
        routingReason: decision.routingReason,
      });

      try {
        deps.recordAISignal?.({
          userId: params.triggerAuthorId,
          aiTag: params.tag,
          aiCategory: decision.category,
          postId: params.targetPostId,
        });
      } catch {
        // Fail-open signal recording
      }

      let userContext: UserContextSnippetDTO | null = null;
      if (deps.getUserContextSnippet) {
        try {
          userContext = await deps.getUserContextSnippet(params.triggerAuthorId);
        } catch (err) {
          logger.warn('[GROK CONTEXT]', 'Failed to load user context snippet', {
            userId: params.triggerAuthorId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      const userContextText = userContext?.text?.trim() ?? '';
      const scopeHash = computeScopeHash(params.triggerAuthorId, userContextText);

      // Check quote-aware prompt cache BEFORE user LLM rate limit (standalone root posts only)
      const isStandaloneRoot = parentId === null;
      const modelVersion = buildModelVersionHash(params.tag, adapters);
      const repostOfId = idStr(params.triggerPost.repostOf);

      if (isStandaloneRoot && deps.getCachedReply && !params.retryOfPostId) {
        const cached = await deps.getCachedReply({
          tag: params.tag,
          modelVersion,
          content: params.triggerPost.content ?? '',
          parentPostId: null,
          repostOfId,
          scopeHash,
        });

        if (cached) {
          if (!params.skipRateLimitCheck && deps.checkUserCacheLimit) {
            const cacheQuotaOk = await deps.checkUserCacheLimit(params.triggerAuthorId);
            if (!cacheQuotaOk) {
              logger.warn('[RATE LIMIT]', 'User cache hit rate limit exceeded', {
                userId: params.triggerAuthorId,
              });
              await failWithPost({
                aiUserId: aiUser.id,
                errorMessage: 'AI rate limit reached — retry in a moment',
                retryable: true,
                attemptedProviders: [],
              });
              return;
            }
          }

          logger.info('[CACHE HIT]', `Served cached @${params.tag} reply`, {
            provider: cached.providerUsed,
          });

          aiStreamBus.emitMeta(params.pendingId, {
            provider: cached.providerUsed,
            model: cached.modelUsed,
            category: cached.category,
            routingReason: cached.routingReason,
            stickinessApplied: false,
            cacheHit: true,
            fallbackUsed: false,
            contextTurns: 0,
            siblingCount: 0,
            checkpointMode: 'none',
          });

          const cleanCached = stripLeadingSpeakerTag(cached.content).slice(0, MAX_AI_CONTENT_CHARS);
          aiStreamBus.emitDelta(params.pendingId, cleanCached);

          const latencyMs = Date.now() - startedAt;
          const finalPost = await persistAISuccess({
            aiUserId: aiUser.id,
            triggerAuthorId: params.triggerAuthorId,
            parentPostId: params.targetPostId,
            rootPostId: params.rootPostId,
            content: cleanCached,
            retryOfPostId: params.retryOfPostId,
            meta: {
              triggerTag: params.tag,
              providerUsed: cached.providerUsed,
              modelUsed: cached.modelUsed,
              category: cached.category,
              routingReason: cached.routingReason,
              stickinessApplied: false,
              fallbackUsed: false,
              fallbackChain: decision.fallbackChain,
              contextTurns: 0,
              siblingCount: 0,
              checkpointMode: 'none',
              contextChars: 0,
              promptTokens: cached.promptTokens,
              completionTokens: cached.completionTokens,
              latencyMs,
              cacheHit: true,
              userContextApplied: cached.userContextApplied ?? Boolean(userContextText),
              userContextChars: cached.userContextChars ?? userContextText.length,
            },
          });

          await deps.invalidateCachesOnAIReply?.({
            aiUserId: aiUser.id,
            aiHandle: aiUser.handle,
            parentPostId: params.targetPostId,
            rootPostId: params.rootPostId,
          });

          aiStreamBus.emitDone(params.pendingId, finalPost);
          logger.info('[GROK DONE]', `Completed cached @${params.tag} reply in ${latencyMs}ms`);
          return;
        }
      }

      if (!params.skipRateLimitCheck && deps.checkUserLLMLimit) {
        const llmAllowed = await deps.checkUserLLMLimit(params.triggerAuthorId);
        if (!llmAllowed) {
          logger.warn('[RATE LIMIT]', 'User LLM rate limit exceeded', {
            userId: params.triggerAuthorId,
          });
          await failWithPost({
            aiUserId: aiUser.id,
            errorMessage: 'AI rate limit reached — retry in a moment',
            retryable: true,
            attemptedProviders: [],
          });
          return;
        }
      }

      const baseContext = await buildContext(
        {
          targetPostId: params.targetPostId,
          triggerPost: params.triggerPost,
          agentTag: params.tag,
          targetProvider: decision.primaryProvider,
          userContext,
          ...(walkedAncestors
            ? {
                ancestors: walkedAncestors.nodes,
                missingParent: walkedAncestors.missingParent,
              }
            : {}),
        },
        deps.contextDeps,
      );

      logger.info('[GROK CONTEXT]', `Built context for @${params.tag}`, {
        contextTurns: baseContext.contextTurns,
        siblingCount: baseContext.siblingCount,
        checkpointMode: baseContext.checkpointMode,
        contextChars: baseContext.contextChars,
      });

      const candidates = [decision.primaryProvider, ...decision.fallbackChain];
      const attemptedProviders: ProviderId[] = [];
      const skippedProviders: ProviderId[] = [];
      let lastError: unknown = null;

      for (let idx = 0; idx < candidates.length; idx += 1) {
        const provider = candidates[idx];
        const adapter = adapters[provider];
        if (!adapter || !adapter.isConfigured()) continue;

        if (deps.tryClaimHalfOpenProbe) {
          const probeAllowed = await deps.tryClaimHalfOpenProbe(provider);
          if (!probeAllowed) {
            skippedProviders.push(provider);
            continue;
          }
        }

        const isFallback = idx > 0;
        const activeCtx: BuiltContext = isFallback
          ? shrinkContextForProvider(baseContext, provider)
          : baseContext;

        if (isFallback) {
          const previousProvider =
            attemptedProviders[attemptedProviders.length - 1] ??
            skippedProviders[skippedProviders.length - 1];
          if (previousProvider) {
            logger.warn('[GROK FALLBACK]', `Falling back to ${provider} for @${params.tag}`, {
              from: previousProvider,
              to: provider,
              ...(attemptedProviders.length === 0 ? { reason: 'half_open_probe_busy' } : {}),
            });
          }
        }

        const groqTier: 'fast' | 'reason' | undefined =
          provider === 'groq'
            ? isFallback
              ? 'reason'
              : decision.groqTier ?? 'fast'
            : undefined;

        const modelForMeta = adapter.resolveModel({ groqTier });
        let metaEmitted = false;
        const ensureMetaEmitted = () => {
          if (metaEmitted) return;
          metaEmitted = true;
          aiStreamBus.emitMeta(params.pendingId, {
            provider,
            model: modelForMeta,
            category: decision.category,
            routingReason: decision.routingReason,
            stickinessApplied: decision.stickinessApplied,
            cacheHit: false,
            fallbackUsed: isFallback,
            contextTurns: activeCtx.contextTurns,
            siblingCount: activeCtx.siblingCount,
            checkpointMode: activeCtx.checkpointMode,
          });
        };

        const stripper = createLeadingTagStripper((cleanChunk) => {
          ensureMetaEmitted();
          aiStreamBus.emitDelta(params.pendingId, cleanChunk);
        });

        try {
          const result = await adapter.generateStream(
            {
              groqTier,
              systemPrompt: activeCtx.systemPrompt,
              messages: activeCtx.messages,
              timeoutMs: env.AI_TIMEOUT_MS,
              onAttemptReset: () => stripper.reset(),
            },
            (rawChunk) => stripper.push(rawChunk),
          );
          stripper.flush();

          const cleanContent = stripLeadingSpeakerTag(result.content)
            .trim()
            .slice(0, MAX_AI_CONTENT_CHARS);

          if (!cleanContent) {
            throw new ProviderError({
              provider,
              kind: 'empty_response',
              message: `${provider} produced empty content after sanitization`,
              retryable: true,
              countsTowardCircuit: true,
            });
          }

          await deps.recordProviderSuccess?.(provider);

          const latencyMs = Date.now() - startedAt;
          const finalPost = await persistAISuccess({
            aiUserId: aiUser.id,
            triggerAuthorId: params.triggerAuthorId,
            parentPostId: params.targetPostId,
            rootPostId: params.rootPostId,
            content: cleanContent,
            retryOfPostId: params.retryOfPostId,
            meta: {
              triggerTag: params.tag,
              providerUsed: provider,
              modelUsed: result.modelUsed || modelForMeta,
              category: decision.category,
              routingReason: decision.routingReason,
              stickinessApplied: decision.stickinessApplied,
              fallbackUsed: isFallback,
              fallbackChain: decision.fallbackChain,
              contextTurns: activeCtx.contextTurns,
              siblingCount: activeCtx.siblingCount,
              checkpointMode: activeCtx.checkpointMode,
              contextChars: activeCtx.contextChars,
              promptTokens: result.promptTokens,
              completionTokens: result.completionTokens,
              latencyMs,
              cacheHit: false,
              userContextApplied: activeCtx.userContextApplied,
              userContextChars: activeCtx.userContextChars,
            },
          });

          if (!isFallback && isStandaloneRoot && deps.setCachedReply) {
            await deps.setCachedReply({
              tag: params.tag,
              modelVersion,
              content: params.triggerPost.content ?? '',
              parentPostId: null,
              repostOfId,
              scopeHash,
              value: {
                content: cleanContent,
                providerUsed: provider,
                modelUsed: result.modelUsed || modelForMeta,
                category: decision.category,
                routingReason: decision.routingReason,
                promptTokens: result.promptTokens,
                completionTokens: result.completionTokens,
                userContextApplied: activeCtx.userContextApplied,
                userContextChars: activeCtx.userContextChars,
              },
            });
          }

          await deps.invalidateCachesOnAIReply?.({
            aiUserId: aiUser.id,
            aiHandle: aiUser.handle,
            parentPostId: params.targetPostId,
            rootPostId: params.rootPostId,
          });

          aiStreamBus.emitDone(params.pendingId, finalPost);
          logger.info('[GROK DONE]', `Completed @${params.tag} via ${provider} in ${latencyMs}ms`);

          // Fire-and-forget B2 checkpoint summarization after response persistence
          const runCheckpoint = deps.maybeCheckpointFn ?? maybeCheckpointSummary;
          void runCheckpoint(
            { parentPostId: params.targetPostId, rootPostId: params.rootPostId },
            deps.checkpointDeps,
          ).catch((ckptErr) => {
            logger.warn('[GROK CHECKPOINT]', 'Async checkpoint failed', {
              error: ckptErr instanceof Error ? ckptErr.message : String(ckptErr),
            });
          });
          return;
        } catch (err) {
          if (isRetryConflict(err)) {
            throw err;
          }
          const classified = classifyThrownError(provider, err);
          lastError = classified;
          attemptedProviders.push(provider);
          await deps.recordProviderFailure?.(provider, {
            immediateOpen: classified.shouldOpenCircuitImmediate,
            countsTowardCircuit: classified.countsTowardCircuit,
          });
          // Once chunks were emitted to aiStreamBus, switching providers would splice two answers together.
          if (metaEmitted) break;
        }
      }

      const errorMessage =
        lastError === null && skippedProviders.length > 0
          ? 'AI provider is temporarily busy — please retry in a moment'
          : toSafeFailureMessage(lastError);
      const retryable =
        !(lastError instanceof ProviderError) || lastError.kind !== 'bad_request';
      await failWithPost({
        aiUserId: aiUser.id,
        errorMessage,
        retryable,
        attemptedProviders,
      });
    } catch (unexpected) {
      if (isRetryConflict(unexpected)) {
        handleRetryConflict();
        return;
      }
      logger.error('[ERROR]', 'Unexpected orchestrator error', {
        error: unexpected instanceof Error ? unexpected.message : String(unexpected),
        tag: params.tag,
      });
      await failWithPost({
        errorMessage: 'AI generation failed — please retry in a moment',
        retryable: true,
        attemptedProviders: [],
      });
    }
  }
}

export const orchestrator = new Orchestrator();
