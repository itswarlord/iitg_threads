import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PostDTO, SSEEvent } from '@shared';
import { buildGeminiThinkingConfig, createGeminiAdapter } from '../../backend/src/services/llm/providers/gemini';
import { createGroqAdapter } from '../../backend/src/services/llm/providers/groq';
import { createOpenRouterAdapter } from '../../backend/src/services/llm/providers/openrouter';
import { classifyHttpError, ProviderError } from '../../backend/src/services/llm/providers/types';
import { parseSSEStream } from '../../backend/src/services/llm/providers/sseParser';
import { aiStreamBus } from '../../backend/src/services/llm/aiStreamBus';
import { AppError } from '../../backend/src/middleware/errorHandler';
import { PostModel } from '../../backend/src/models/Post';
import { logger } from '../../backend/src/utils/logger';
import {
  orchestrator,
  stripLeadingSpeakerTag,
  type OrchestratorDeps,
} from '../../backend/src/services/llm/orchestrator';

function makeStreamBody(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('providers, thinkingConfig, SSE parser & error classification', () => {
  it('adapts GEMINI_THINKING_LEVEL by model family', () => {
    expect(buildGeminiThinkingConfig('gemini-3-flash', 'low')).toEqual({ thinkingLevel: 'low' });
    expect(buildGeminiThinkingConfig('gemini-3-pro', 'high')).toEqual({ thinkingLevel: 'high' });
    expect(buildGeminiThinkingConfig('gemini-3-flash', 'off')).toBeUndefined();

    expect(buildGeminiThinkingConfig('gemini-2.5-flash', 'low')).toEqual({ thinkingBudget: 1024 });
    expect(buildGeminiThinkingConfig('gemini-2.5-pro', 'medium')).toEqual({ thinkingBudget: 4096 });
    expect(buildGeminiThinkingConfig('gemini-2.5-pro', 'high')).toEqual({ thinkingBudget: 8192 });
    expect(buildGeminiThinkingConfig('gemini-2.5-flash', 'off')).toEqual({ thinkingBudget: 0 });

    expect(buildGeminiThinkingConfig('gemini-2.0-flash', 'low')).toBeUndefined();
  });

  it('classifies HTTP errors accurately per circuit breaker policy', () => {
    const authErr = classifyHttpError('gemini', 401, 'bad key');
    expect(authErr).toBeInstanceOf(ProviderError);
    expect(authErr.kind).toBe('auth');
    expect(authErr.retryable).toBe(false);
    expect(authErr.shouldOpenCircuitImmediate).toBe(true);
    expect(authErr.countsTowardCircuit).toBe(true);

    const rateErr = classifyHttpError('groq', 429, 'too many requests');
    expect(rateErr.kind).toBe('rate_limit');
    expect(rateErr.retryable).toBe(true);
    expect(rateErr.shouldOpenCircuitImmediate).toBe(false);
    expect(rateErr.countsTowardCircuit).toBe(true);

    const badReq = classifyHttpError('openrouter', 400, 'invalid payload');
    expect(badReq.kind).toBe('bad_request');
    expect(badReq.retryable).toBe(false);
    expect(badReq.shouldOpenCircuitImmediate).toBe(false);
    expect(badReq.countsTowardCircuit).toBe(false);

    const serverErr = classifyHttpError('gemini', 503, 'unavailable');
    expect(serverErr.kind).toBe('server');
    expect(serverErr.retryable).toBe(true);
    expect(serverErr.countsTowardCircuit).toBe(true);
  });

  it('parses SSE data frames across arbitrary byte boundaries', async () => {
    const events: string[] = [];
    const body = makeStreamBody([
      'data: {"delta":"Hel',
      'lo"}\n\n: keepalive\n\ndata: {"delta":" world"}\n\n',
      'data: [DONE]\n\n',
    ]);
    await parseSSEStream(body, (data) => {
      events.push(data);
    });
    expect(events).toEqual(['{"delta":"Hello"}', '{"delta":" world"}']);
  });

  it('retries 429 once with backoff and skips retry on 401', async () => {
    let groqCalls = 0;
    const groqAdapter = createGroqAdapter({
      apiKey: 'test-groq-key',
      fastModel: 'llama-fast',
      reasonModel: 'llama-reason',
      sleepFn: async () => {},
      fetchFn: async () => {
        groqCalls += 1;
        if (groqCalls === 1) {
          return new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 });
        }
        return new Response(
          makeStreamBody([
            'data: {"choices":[{"delta":{"content":"Hi "}}]}\n\n',
            'data: {"choices":[{"delta":{"content":"there"}}],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\n',
            'data: [DONE]\n\n',
          ]),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
        );
      },
    });

    const deltas: string[] = [];
    const res = await groqAdapter.generateStream(
      {
        groqTier: 'fast',
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
        timeoutMs: 2000,
      },
      (chunk) => deltas.push(chunk),
    );
    expect(groqCalls).toBe(2);
    expect(deltas.join('')).toBe('Hi there');
    expect(res.content).toBe('Hi there');
    expect(res.modelUsed).toBe('llama-fast');

    let geminiCalls = 0;
    const geminiAdapter = createGeminiAdapter({
      apiKey: 'bad-key',
      model: 'gemini-2.5-flash',
      thinkingLevel: 'low',
      sleepFn: async () => {},
      fetchFn: async () => {
        geminiCalls += 1;
        return new Response('unauthorized', { status: 401 });
      },
    });

    await expect(
      geminiAdapter.generateStream(
        { systemPrompt: 'sys', messages: [{ role: 'user', content: 'hi' }], timeoutMs: 2000 },
        () => {},
      ),
    ).rejects.toMatchObject({ kind: 'auth', shouldOpenCircuitImmediate: true });
    expect(geminiCalls).toBe(1);
  });

  it('falls back to non-streaming if streaming fails before first chunk', async () => {
    let calls = 0;
    const openrouterAdapter = createOpenRouterAdapter({
      apiKey: 'or-key',
      model: 'or-model',
      sleepFn: async () => {},
      fetchFn: async (_url, init) => {
        calls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        if (body.stream) {
          return new Response('upstream stream error', { status: 502 });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Non-streamed answer' } }],
            usage: { prompt_tokens: 12, completion_tokens: 3 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const deltas: string[] = [];
    const result = await openrouterAdapter.generateStream(
      { systemPrompt: 'sys', messages: [{ role: 'user', content: 'poem' }], timeoutMs: 2000 },
      (chunk) => deltas.push(chunk),
    );
    expect(calls).toBe(2);
    expect(result.content).toBe('Non-streamed answer');
    expect(deltas).toEqual(['Non-streamed answer']);
  });
});

describe('anti-mimicry & aiStreamBus replay buffer', () => {
  afterEach(() => {
    vi.useRealTimers();
    aiStreamBus.clearAllForTests();
  });

  it('strips echoed [@handle]: prefixes and preserves normal text', () => {
    expect(stripLeadingSpeakerTag('[@grok]: Here is the answer')).toBe('Here is the answer');
    expect(stripLeadingSpeakerTag('  [@gemini]: Fixed it')).toBe('Fixed it');
    expect(stripLeadingSpeakerTag('@groq: Fast reply')).toBe('Fast reply');
    expect(stripLeadingSpeakerTag('Ask @grok: why this works')).toBe('Ask @grok: why this works');
  });

  it('enforces triggerAuthorId ownership, replays buffered events, and evicts 60s after completion', () => {
    vi.useFakeTimers();
    const id = 'test-stream-1';
    aiStreamBus.initStream(id, 'user-1');
    aiStreamBus.emitMeta(id, {
      provider: 'groq',
      model: 'llama-fast',
      category: 'quick_qa',
      routingReason: 'Quick Q&A',
      stickinessApplied: false,
      cacheHit: false,
      fallbackUsed: false,
      contextTurns: 1,
      siblingCount: 0,
      checkpointMode: 'none',
    });
    aiStreamBus.emitDelta(id, 'Hello ');
    aiStreamBus.emitDelta(id, 'world');

    const snap = aiStreamBus.getSnapshot(id);
    expect(snap?.buffer).toBe('Hello world');

    const forbidden = aiStreamBus.subscribe(id, 'user-2', () => {});
    expect(forbidden).toEqual({ ok: false, reason: 'forbidden' });

    const missing = aiStreamBus.subscribe('does-not-exist', 'user-1', () => {});
    expect(missing).toEqual({ ok: false, reason: 'not_found' });

    const received: SSEEvent[] = [];
    const sub = aiStreamBus.subscribe(id, 'user-1', (evt) => received.push(evt));
    expect(sub.ok).toBe(true);

    const fakePost = { id: 'ai-post-1' } as unknown as PostDTO;
    aiStreamBus.emitDone(id, fakePost);
    if (sub.ok) sub.unsubscribe();

    expect(received.map((e) => e.type)).toEqual(['meta', 'delta', 'done']);
    expect(received[1]).toEqual({ type: 'delta', data: { chunk: 'Hello world' } });

    vi.advanceTimersByTime(59_000);
    expect(aiStreamBus.getSnapshot(id)).not.toBeNull();

    vi.advanceTimersByTime(1_001);
    expect(aiStreamBus.getSnapshot(id)).toBeNull();
  });
});

describe('orchestrator multi-tag execution, failover, failure persistence & retry-ai', () => {
  beforeEach(() => {
    aiStreamBus.clearAllForTests();
  });

  function createInMemoryOrchestratorDeps(overrides?: Partial<OrchestratorDeps>): {
    deps: OrchestratorDeps;
    state: {
      posts: Map<string, PostDTO & { parentPostId: string | null; rootPostId: string | null }>;
      metas: Array<Record<string, unknown>>;
      notifications: Array<{ recipientId: string; actorId: string; type: string; postId: string }>;
      repliesCount: Map<string, number>;
      checkpointsCalled: number;
    };
  } {
    let seq = 1;
    const state = {
      posts: new Map<string, PostDTO & { parentPostId: string | null; rootPostId: string | null }>(),
      metas: [] as Array<Record<string, unknown>>,
      notifications: [] as Array<{ recipientId: string; actorId: string; type: string; postId: string }>,
      repliesCount: new Map<string, number>(),
      checkpointsCalled: 0,
    };

    const aiUsers = {
      grok: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' as const },
      gemini: { id: 'ai-gemini', handle: 'gemini', name: 'Gemini', isAI: true, aiTag: 'gemini' as const },
      groq: { id: 'ai-groq', handle: 'groq', name: 'Groq', isAI: true, aiTag: 'groq' as const },
      openrouter: {
        id: 'ai-openrouter',
        handle: 'openrouter',
        name: 'OpenRouter',
        isAI: true,
        aiTag: 'openrouter' as const,
      },
    };

    const deps: OrchestratorDeps = {
      findAIUserByTag: async (tag) => aiUsers[tag],
      persistAISuccess: async (input) => {
        const id = input.retryOfPostId ?? `ai-post-${seq++}`;
        const aiUser = aiUsers[input.meta.triggerTag];
        const post: PostDTO = {
          id,
          author: aiUser,
          content: input.content,
          deleted: false,
          parentPostId: input.parentPostId,
          rootPostId: input.rootPostId,
          repostOf: null,
          hashtags: [],
          mentions: [],
          likesCount: 0,
          repostsCount: 0,
          repliesCount: 0,
          bookmarksCount: 0,
          views: 0,
          likedByMe: false,
          repostedByMe: false,
          bookmarkedByMe: false,
          aiStatus: 'ok',
          aiFailure: null,
          aiMeta: input.meta,
          createdAt: new Date().toISOString(),
        };
        state.posts.set(id, post);
        state.metas.push({ postId: id, ...input.meta });
        state.repliesCount.set(
          input.parentPostId,
          (state.repliesCount.get(input.parentPostId) ?? 0) + 1,
        );
        state.notifications.push({
          recipientId: input.triggerAuthorId,
          actorId: aiUser.id,
          type: 'ai_reply',
          postId: id,
        });
        return post;
      },
      persistAIFailure: async (input) => {
        const id = input.retryOfPostId ?? `ai-fail-${seq++}`;
        const aiUser = aiUsers[input.triggerTag];
        const post: PostDTO = {
          id,
          author: aiUser,
          content: '',
          deleted: false,
          parentPostId: input.parentPostId,
          rootPostId: input.rootPostId,
          repostOf: null,
          hashtags: [],
          mentions: [],
          likesCount: 0,
          repostsCount: 0,
          repliesCount: 0,
          bookmarksCount: 0,
          views: 0,
          likedByMe: false,
          repostedByMe: false,
          bookmarkedByMe: false,
          aiStatus: 'failed',
          aiFailure: {
            triggerTag: input.triggerTag,
            triggerAuthorId: input.triggerAuthorId,
            errorMessage: input.errorMessage,
            retryable: input.retryable,
            attemptedProviders: input.attemptedProviders,
          },
          aiMeta: null,
          createdAt: new Date().toISOString(),
        };
        state.posts.set(id, post);
        return post;
      },
      loadPostForRetry: async (postId) => {
        const failed = state.posts.get(postId);
        if (!failed) return null;
        const parent = failed.parentPostId ? state.posts.get(failed.parentPostId) : undefined;
        return {
          failedPost: {
            id: failed.id,
            parentPostId: failed.parentPostId,
            rootPostId: failed.rootPostId ?? failed.parentPostId,
            aiStatus: failed.aiStatus,
            aiFailure: failed.aiFailure,
            deletedAt: null,
          },
          parentPost: parent && !parent.deleted
            ? {
                _id: parent.id,
                author: { handle: parent.author?.handle ?? 'alice', name: 'Alice', isAI: false },
                content: parent.content,
                parentPostId: parent.parentPostId,
                rootPostId: parent.rootPostId,
                repostOf: null,
              }
            : null,
        };
      },
      contextDeps: {
        fetchPostById: async (id) => {
          const p = state.posts.get(id);
          if (!p) return null;
          return {
            _id: p.id,
            author: p.author ?? { handle: 'alice', name: 'Alice', isAI: false },
            content: p.content,
            parentPostId: p.parentPostId,
            rootPostId: p.rootPostId,
            repostOf: null,
            aiStatus: p.aiStatus,
          };
        },
        fetchDirectReplies: async () => [],
      },
      maybeCheckpointFn: async () => {
        state.checkpointsCalled += 1;
      },
      ...overrides,
    };

    return { deps, state };
  }

  it('runs <=2 tags concurrently: one succeeds & streams while unconfigured sibling persists failedPost without swapping', async () => {
    const { deps, state } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['groq']),
      adapters: {
        groq: {
          provider: 'groq',
          isConfigured: () => true,
          resolveModel: () => 'llama-fast',
          generateStream: async (_req, onDelta) => {
            onDelta('[@groq]: ');
            onDelta('Fast ');
            onDelta('answer!');
            return {
              content: '[@groq]: Fast answer!',
              modelUsed: 'llama-fast',
              promptTokens: 20,
              completionTokens: 5,
            };
          },
        },
        openrouter: {
          provider: 'openrouter',
          isConfigured: () => false,
          resolveModel: () => '',
          generateStream: async () => {
            throw new Error('should never call unconfigured provider');
          },
        },
      },
    });

    const triggerNode = {
      _id: 'human-post-1',
      author: { handle: 'alice', name: 'Alice', isAI: false },
      content: '@groq @openrouter what is CAP?',
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
    };
    state.posts.set('human-post-1', {
      id: 'human-post-1',
      author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
      content: triggerNode.content,
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      hashtags: [],
      mentions: ['groq', 'openrouter'],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });

    const pending = await orchestrator.triggerForPost(
      {
        post: triggerNode,
        triggerAuthorId: 'user-1',
        triggerAuthorHandle: 'alice',
        aiTags: ['groq', 'openrouter'],
        clientIp: '127.0.0.1',
      },
      deps,
    );

    expect(pending).toHaveLength(2);
    await orchestrator.waitForIdle();

    const groqSnap = aiStreamBus.getSnapshot(pending[0].pendingId);
    expect(groqSnap?.done).toBe(true);
    expect(groqSnap?.finalPost?.content).toBe('Fast answer!');
    expect(groqSnap?.finalPost?.aiStatus).toBe('ok');
    expect(groqSnap?.buffer).toBe('Fast answer!');

    const orSnap = aiStreamBus.getSnapshot(pending[1].pendingId);
    expect(orSnap?.done).toBe(true);
    expect(orSnap?.error?.failedPost?.aiStatus).toBe('failed');
    expect(orSnap?.error?.failedPost?.aiFailure?.retryable).toBe(true);
    expect(orSnap?.error?.failedPost?.aiFailure?.attemptedProviders).toEqual([]);

    // Only the successful AI reply incremented repliesCount and created notification
    expect(state.repliesCount.get('human-post-1')).toBe(1);
    expect(state.notifications).toHaveLength(1);
    expect(state.notifications[0].type).toBe('ai_reply');
    expect(state.checkpointsCalled).toBe(1);
  });

  it('fails over from primary to fallback, shrinks context, and supports retryFailedPost with ownership & cooldown', async () => {
    let geminiAttempts = 0;
    const { deps, state } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini', 'groq']),
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async () => {
            geminiAttempts += 1;
            throw classifyHttpError('gemini', 429, 'quota exceeded');
          },
        },
        groq: {
          provider: 'groq',
          isConfigured: () => true,
          resolveModel: (req) => (req?.groqTier === 'reason' ? 'llama-reason' : 'llama-fast'),
          generateStream: async (req, onDelta) => {
            // On failover from gemini -> groq, orchestrator shrinks context & uses reason tier
            expect(req.groqTier).toBe('reason');
            onDelta('Recovered via Groq');
            return {
              content: 'Recovered via Groq',
              modelUsed: 'llama-reason',
              promptTokens: 30,
              completionTokens: 4,
            };
          },
        },
      },
    });

    const triggerNode = {
      _id: 'human-post-2',
      author: { handle: 'alice', name: 'Alice', isAI: false },
      content: '@grok fix `TypeError` in async function',
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
    };
    state.posts.set('human-post-2', {
      id: 'human-post-2',
      author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
      content: triggerNode.content,
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      hashtags: [],
      mentions: ['grok'],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });

    const pending = await orchestrator.triggerForPost(
      {
        post: triggerNode,
        triggerAuthorId: 'user-1',
        triggerAuthorHandle: 'alice',
        aiTags: ['grok'],
        clientIp: '127.0.0.1',
      },
      deps,
    );
    await orchestrator.waitForIdle();

    expect(geminiAttempts).toBe(1);
    const snap = aiStreamBus.getSnapshot(pending[0].pendingId);
    expect(snap?.finalPost?.aiMeta?.providerUsed).toBe('groq');
    expect(snap?.finalPost?.aiMeta?.fallbackUsed).toBe(true);
    expect(snap?.finalPost?.content).toBe('Recovered via Groq');

    // Now test a persisted failed reply + retryFailedPost cooldown (429) & success flip
    const cooldownFailPost = await deps.persistAIFailure!({
      triggerTag: 'gemini',
      triggerAuthorId: 'user-1',
      parentPostId: 'human-post-2',
      rootPostId: 'human-post-2',
      errorMessage: 'Temporary outage',
      retryable: true,
      attemptedProviders: ['gemini'],
    });

    // Retry while all configured providers fail -> stays failed, and immediate second retry hits 429 cooldown
    const failingRetryDeps: OrchestratorDeps = {
      ...deps,
      configuredProviders: new Set(['gemini']),
    };
    const firstFailRetry = await orchestrator.retryFailedPost(
      { postId: cooldownFailPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
      failingRetryDeps,
    );
    await orchestrator.waitForIdle();
    expect(aiStreamBus.getSnapshot(firstFailRetry.pendingId)?.error?.failedPost?.aiStatus).toBe('failed');

    await expect(
      orchestrator.retryFailedPost(
        { postId: cooldownFailPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
        failingRetryDeps,
      ),
    ).rejects.toMatchObject({ statusCode: 429 });

    // Separate failed post to verify ownership + successful flip from failed -> ok
    const failedPost = await deps.persistAIFailure!({
      triggerTag: 'gemini',
      triggerAuthorId: 'user-1',
      parentPostId: 'human-post-2',
      rootPostId: 'human-post-2',
      errorMessage: 'Temporary outage',
      retryable: true,
      attemptedProviders: ['gemini'],
    });

    // Wrong user cannot retry
    await expect(
      orchestrator.retryFailedPost({ postId: failedPost.id, userId: 'user-2', clientIp: '127.0.0.1' }, deps),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Trigger author retries with fixed gemini adapter
    const fixedDeps: OrchestratorDeps = {
      ...deps,
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async (_req, onDelta) => {
            onDelta('Fixed on retry');
            return {
              content: 'Fixed on retry',
              modelUsed: 'gemini-2.5-flash',
              promptTokens: 15,
              completionTokens: 3,
            };
          },
        },
      },
    };

    const retryRes = await orchestrator.retryFailedPost(
      { postId: failedPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
      fixedDeps,
    );
    expect(retryRes.retryOfPostId).toBe(failedPost.id);
    await orchestrator.waitForIdle();

    const retriedSnap = aiStreamBus.getSnapshot(retryRes.pendingId);
    expect(retriedSnap?.finalPost?.id).toBe(failedPost.id);
    expect(retriedSnap?.finalPost?.aiStatus).toBe('ok');
    expect(retriedSnap?.finalPost?.content).toBe('Fixed on retry');

    // Retrying an already-succeeded post rejects with 400
    await expect(
      orchestrator.retryFailedPost(
        { postId: failedPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
        fixedDeps,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('serves cached root tag even when LLM quota is full while rate-limited sibling persists failedPost', async () => {
    const { deps, state } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini', 'groq']),
      checkUserLLMLimit: async () => false,
      checkUserCacheLimit: async () => true,
      getCachedReply: async ({ tag }) =>
        tag === 'groq'
          ? {
              content: 'Cached CAP answer',
              providerUsed: 'groq',
              modelUsed: 'llama-fast',
              category: 'quick_qa',
              routingReason: 'Direct @groq tag routed to groq',
              promptTokens: 18,
              completionTokens: 4,
            }
          : null,
      adapters: {
        groq: {
          provider: 'groq',
          isConfigured: () => true,
          resolveModel: () => 'llama-fast',
          generateStream: async () => {
            throw new Error('should not invoke LLM on cache hit');
          },
        },
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async () => {
            throw new Error('should not invoke LLM when rate limited');
          },
        },
      },
    });

    const triggerNode = {
      _id: 'human-post-3',
      author: { handle: 'alice', name: 'Alice', isAI: false },
      content: '@groq @gemini what is CAP?',
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
    };
    state.posts.set('human-post-3', {
      id: 'human-post-3',
      author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
      content: triggerNode.content,
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      hashtags: [],
      mentions: ['groq', 'gemini'],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });

    const pending = await orchestrator.triggerForPost(
      {
        post: triggerNode,
        triggerAuthorId: 'user-1',
        triggerAuthorHandle: 'alice',
        aiTags: ['groq', 'gemini'],
        clientIp: '127.0.0.1',
      },
      deps,
    );
    await orchestrator.waitForIdle();

    const groqSnap = aiStreamBus.getSnapshot(pending[0].pendingId);
    expect(groqSnap?.finalPost?.aiStatus).toBe('ok');
    expect(groqSnap?.finalPost?.aiMeta?.cacheHit).toBe(true);
    expect(groqSnap?.finalPost?.content).toBe('Cached CAP answer');

    const geminiSnap = aiStreamBus.getSnapshot(pending[1].pendingId);
    expect(geminiSnap?.error?.failedPost?.aiStatus).toBe('failed');
    expect(geminiSnap?.error?.failedPost?.aiFailure?.retryable).toBe(true);
    expect(state.repliesCount.get('human-post-3')).toBe(1);
  });

  it('skips persistAIFailure, provider failure tracking, and fallback when persistAISuccess throws RETRY_CONFLICT', async () => {
    const persistAIFailure = vi.fn(async () => {
      throw new Error('persistAIFailure must not be called on RETRY_CONFLICT');
    });
    const recordProviderFailure = vi.fn(async () => {});
    const groqGenerateStream = vi.fn(async () => {
      throw new Error('fallback provider must not be called on RETRY_CONFLICT');
    });

    const { deps, state } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini', 'groq']),
      acquireRetryCooldown: async () => true,
      persistAISuccess: async () => {
        throw new AppError(409, 'RETRY_CONFLICT', 'AI reply retry already completed or post not found');
      },
      persistAIFailure,
      recordProviderFailure,
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async () => ({
            content: 'Completed answer',
            modelUsed: 'gemini-2.5-flash',
            promptTokens: 10,
            completionTokens: 4,
          }),
        },
        groq: {
          provider: 'groq',
          isConfigured: () => true,
          resolveModel: () => 'llama-fast',
          generateStream: groqGenerateStream,
        },
      },
    });

    state.posts.set('human-post-conflict', {
      id: 'human-post-conflict',
      author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
      content: '@grok explain race conditions',
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      hashtags: [],
      mentions: ['grok'],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });
    state.posts.set('failed-post-conflict', {
      id: 'failed-post-conflict',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: '',
      deleted: false,
      parentPostId: 'human-post-conflict',
      rootPostId: 'human-post-conflict',
      repostOf: null,
      hashtags: [],
      mentions: [],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiStatus: 'failed',
      aiFailure: {
        triggerTag: 'grok',
        triggerAuthorId: 'user-1',
        errorMessage: 'Previous timeout',
        retryable: true,
        attemptedProviders: ['gemini'],
      },
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });

    const pending = await orchestrator.retryFailedPost(
      { postId: 'failed-post-conflict', userId: 'user-1', clientIp: '127.0.0.1' },
      deps,
    );
    await orchestrator.waitForIdle();

    expect(persistAIFailure).not.toHaveBeenCalled();
    expect(recordProviderFailure).not.toHaveBeenCalled();
    expect(groqGenerateStream).not.toHaveBeenCalled();

    const snap = aiStreamBus.getSnapshot(pending.pendingId);
    expect(snap?.done).toBe(true);
    expect(snap?.error?.message).toBe('AI reply retry already completed');
    expect(snap?.error?.failedPost).toBeUndefined();
  });

  it('rejects concurrent retryFailedPost calls for the same postId and unlocks after failure', async () => {
    let releaseFirstAttempt!: () => void;
    const firstAttemptGate = new Promise<void>((resolve) => {
      releaseFirstAttempt = resolve;
    });
    let attempts = 0;

    const { deps, state } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini']),
      acquireRetryCooldown: async () => true,
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async () => {
            attempts += 1;
            if (attempts === 1) {
              await firstAttemptGate;
              throw classifyHttpError('gemini', 503, 'still unavailable');
            }
            return {
              content: 'Recovered after lock release',
              modelUsed: 'gemini-2.5-flash',
              promptTokens: 12,
              completionTokens: 5,
            };
          },
        },
      },
    });

    state.posts.set('human-post-lock', {
      id: 'human-post-lock',
      author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
      content: '@gemini hello',
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      hashtags: [],
      mentions: ['gemini'],
      likesCount: 0,
      repostsCount: 0,
      repliesCount: 0,
      bookmarksCount: 0,
      views: 0,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      aiMeta: null,
      createdAt: new Date().toISOString(),
    });
    const failedPost = await deps.persistAIFailure!({
      triggerTag: 'gemini',
      triggerAuthorId: 'user-1',
      parentPostId: 'human-post-lock',
      rootPostId: 'human-post-lock',
      errorMessage: 'Initial outage',
      retryable: true,
      attemptedProviders: ['gemini'],
    });

    const firstRetry = await orchestrator.retryFailedPost(
      { postId: failedPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
      deps,
    );

    // Concurrent retry while #1 is in flight must reject even though cooldown allows it
    await expect(
      orchestrator.retryFailedPost(
        { postId: failedPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
        deps,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'RETRY_CONFLICT' });

    // Let retry #1 fail and verify lock is released
    releaseFirstAttempt();
    await orchestrator.waitForIdle();
    expect(aiStreamBus.getSnapshot(firstRetry.pendingId)?.error?.failedPost?.aiStatus).toBe('failed');

    const secondRetry = await orchestrator.retryFailedPost(
      { postId: failedPost.id, userId: 'user-1', clientIp: '127.0.0.1' },
      deps,
    );
    await orchestrator.waitForIdle();

    const secondSnap = aiStreamBus.getSnapshot(secondRetry.pendingId);
    expect(secondSnap?.finalPost?.aiStatus).toBe('ok');
    expect(secondSnap?.finalPost?.content).toBe('Recovered after lock release');
    expect(attempts).toBe(2);
  });

  it('guards defaultPersistAIFailure with aiStatus: failed and handles RETRY_CONFLICT cleanly', async () => {
    const findOneAndUpdateSpy = vi.spyOn(PostModel, 'findOneAndUpdate').mockReturnValue({
      select: () => ({
        lean: async () => null,
      }),
    } as never);

    try {
      const { deps, state } = createInMemoryOrchestratorDeps({
        configuredProviders: new Set(['gemini']),
        acquireRetryCooldown: async () => true,
        persistAIFailure: undefined,
        adapters: {
          gemini: {
            provider: 'gemini',
            isConfigured: () => true,
            resolveModel: () => 'gemini-2.5-flash',
            generateStream: async () => {
              throw classifyHttpError('gemini', 503, 'provider down');
            },
          },
        },
      });

      state.posts.set('human-post-default-fail', {
        id: 'human-post-default-fail',
        author: { id: 'user-1', handle: 'alice', name: 'Alice', isAI: false },
        content: '@gemini hello',
        deleted: false,
        parentPostId: null,
        rootPostId: null,
        repostOf: null,
        hashtags: [],
        mentions: ['gemini'],
        likesCount: 0,
        repostsCount: 0,
        repliesCount: 0,
        bookmarksCount: 0,
        views: 0,
        likedByMe: false,
        repostedByMe: false,
        bookmarkedByMe: false,
        aiMeta: null,
        createdAt: new Date().toISOString(),
      });
      state.posts.set('failed-post-default-fail', {
        id: 'failed-post-default-fail',
        author: { id: 'ai-gemini', handle: 'gemini', name: 'Gemini', isAI: true, aiTag: 'gemini' },
        content: '',
        deleted: false,
        parentPostId: 'human-post-default-fail',
        rootPostId: 'human-post-default-fail',
        repostOf: null,
        hashtags: [],
        mentions: [],
        likesCount: 0,
        repostsCount: 0,
        repliesCount: 0,
        bookmarksCount: 0,
        views: 0,
        likedByMe: false,
        repostedByMe: false,
        bookmarkedByMe: false,
        aiStatus: 'failed',
        aiFailure: {
          triggerTag: 'gemini',
          triggerAuthorId: 'user-1',
          errorMessage: 'Initial outage',
          retryable: true,
          attemptedProviders: ['gemini'],
        },
        aiMeta: null,
        createdAt: new Date().toISOString(),
      });

      const pending = await orchestrator.retryFailedPost(
        { postId: 'failed-post-default-fail', userId: 'user-1', clientIp: '127.0.0.1' },
        deps,
      );
      await orchestrator.waitForIdle();

      expect(findOneAndUpdateSpy).toHaveBeenCalledWith(
        { _id: 'failed-post-default-fail', aiStatus: 'failed' },
        expect.objectContaining({
          $set: expect.objectContaining({ content: '', aiStatus: 'failed' }),
        }),
        { new: true },
      );

      const snap = aiStreamBus.getSnapshot(pending.pendingId);
      expect(snap?.done).toBe(true);
      expect(snap?.error?.message).toBe('AI reply retry already completed');
      expect(snap?.error?.failedPost).toBeUndefined();
    } finally {
      findOneAndUpdateSpy.mockRestore();
    }
  });

  it('tracks skipped HALF_OPEN providers without logging from: undefined and emits busy message when all skipped', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    try {
      const fetchPostById = vi.fn(async (id: string) => {
        if (id === 'root-probe-1') {
          return {
            _id: 'root-probe-1',
            author: { handle: 'alice', name: 'Alice', isAI: false },
            content: 'Root discussion',
            parentPostId: null,
            rootPostId: null,
            repostOf: null,
          };
        }
        return null;
      });

      // 1) Primary probe busy -> fallback runs with from: 'gemini', not undefined; ancestor walked once
      const { deps: fallbackDeps } = createInMemoryOrchestratorDeps({
        configuredProviders: new Set(['gemini', 'groq']),
        tryClaimHalfOpenProbe: async (provider) => provider !== 'gemini',
        contextDeps: {
          fetchPostById,
          fetchDirectReplies: async () => [],
        },
        adapters: {
          gemini: {
            provider: 'gemini',
            isConfigured: () => true,
            resolveModel: () => 'gemini-2.5-flash',
            generateStream: async () => {
              throw new Error('gemini should be skipped when HALF_OPEN probe denied');
            },
          },
          groq: {
            provider: 'groq',
            isConfigured: () => true,
            resolveModel: (req) => (req?.groqTier === 'reason' ? 'llama-reason' : 'llama-fast'),
            generateStream: async () => ({
              content: 'Handled by fallback',
              modelUsed: 'llama-reason',
              promptTokens: 10,
              completionTokens: 4,
            }),
          },
        },
      });

      const fallbackPending = await orchestrator.triggerForPost(
        {
          post: {
            _id: 'reply-probe-1',
            author: { handle: 'alice', name: 'Alice', isAI: false },
            content: '@grok fix `TypeError` in handler',
            parentPostId: 'root-probe-1',
            rootPostId: 'root-probe-1',
            repostOf: null,
          },
          triggerAuthorId: 'user-1',
          triggerAuthorHandle: 'alice',
          aiTags: ['grok'],
          clientIp: '127.0.0.1',
        },
        fallbackDeps,
      );
      await orchestrator.waitForIdle();

      const fallbackSnap = aiStreamBus.getSnapshot(fallbackPending[0].pendingId);
      expect(fallbackSnap?.finalPost?.aiMeta?.providerUsed).toBe('groq');
      expect(fetchPostById).toHaveBeenCalledTimes(1);

      const fallbackLogCall = warnSpy.mock.calls.find((call) => call[0] === '[GROK FALLBACK]');
      expect(fallbackLogCall).toBeDefined();
      expect(fallbackLogCall?.[2]).toMatchObject({
        from: 'gemini',
        to: 'groq',
        reason: 'half_open_probe_busy',
      });

      // 2) All providers probe-busy -> clean busy failure message instead of generic error
      const { deps: busyDeps } = createInMemoryOrchestratorDeps({
        configuredProviders: new Set(['gemini', 'groq']),
        tryClaimHalfOpenProbe: async () => false,
        adapters: {
          gemini: {
            provider: 'gemini',
            isConfigured: () => true,
            resolveModel: () => 'gemini-2.5-flash',
            generateStream: async () => {
              throw new Error('should not run');
            },
          },
          groq: {
            provider: 'groq',
            isConfigured: () => true,
            resolveModel: () => 'llama-fast',
            generateStream: async () => {
              throw new Error('should not run');
            },
          },
        },
      });

      const busyPending = await orchestrator.triggerForPost(
        {
          post: {
            _id: 'post-probe-busy',
            author: { handle: 'alice', name: 'Alice', isAI: false },
            content: '@grok explain DNS',
            parentPostId: null,
            rootPostId: null,
            repostOf: null,
          },
          triggerAuthorId: 'user-1',
          triggerAuthorHandle: 'alice',
          aiTags: ['grok'],
          clientIp: '127.0.0.1',
        },
        busyDeps,
      );
      await orchestrator.waitForIdle();

      const busySnap = aiStreamBus.getSnapshot(busyPending[0].pendingId);
      expect(busySnap?.done).toBe(true);
      expect(busySnap?.error?.message).toBe('AI provider is temporarily busy — please retry in a moment');
      expect(busySnap?.error?.failedPost?.aiFailure?.retryable).toBe(true);
      expect(busySnap?.error?.failedPost?.aiFailure?.attemptedProviders).toEqual([]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('does not flip metaEmitted when leading tag prefix is still buffered before provider error', async () => {
    const { deps } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini', 'groq']),
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async (_req, onDelta) => {
            expect(onDelta('[@grok]: ')).toBe(false);
            throw classifyHttpError('gemini', 503, 'dropped mid-prefix');
          },
        },
        groq: {
          provider: 'groq',
          isConfigured: () => true,
          resolveModel: () => 'llama-fast',
          generateStream: async (_req, onDelta) => {
            onDelta('Clean fallback reply');
            return {
              content: 'Clean fallback reply',
              modelUsed: 'llama-fast',
              promptTokens: 10,
              completionTokens: 4,
            };
          },
        },
      },
    });

    const pending = await orchestrator.triggerForPost(
      {
        post: {
          _id: 'post-buffered-prefix',
          author: { handle: 'alice', name: 'Alice', isAI: false },
          content: '@grok fix `ReferenceError` in buffered stream handler',
          parentPostId: null,
          rootPostId: null,
          repostOf: null,
        },
        triggerAuthorId: 'user-1',
        triggerAuthorHandle: 'alice',
        aiTags: ['grok'],
        clientIp: '127.0.0.1',
      },
      deps,
    );
    await orchestrator.waitForIdle();

    const snap = aiStreamBus.getSnapshot(pending[0].pendingId);
    expect(snap?.finalPost?.aiStatus).toBe('ok');
    expect(snap?.finalPost?.aiMeta?.providerUsed).toBe('groq');
    expect(snap?.finalPost?.aiMeta?.fallbackUsed).toBe(true);
    expect(snap?.finalPost?.content).toBe('Clean fallback reply');
  });

  it('discards buffered partial leading tag when onAttemptReset fires inside the same generateStream call', async () => {
    const { deps } = createInMemoryOrchestratorDeps({
      configuredProviders: new Set(['gemini']),
      adapters: {
        gemini: {
          provider: 'gemini',
          isConfigured: () => true,
          resolveModel: () => 'gemini-2.5-flash',
          generateStream: async (req, onDelta) => {
            expect(onDelta('[')).toBe(false);
            req.onAttemptReset?.();
            expect(onDelta('Recovered clean answer')).toBe(true);
            return {
              content: 'Recovered clean answer',
              modelUsed: 'gemini-2.5-flash',
              promptTokens: 10,
              completionTokens: 4,
            };
          },
        },
      },
    });

    const pending = await orchestrator.triggerForPost(
      {
        post: {
          _id: 'post-reset-partial-tag',
          author: { handle: 'alice', name: 'Alice', isAI: false },
          content: '@gemini explain closures',
          parentPostId: null,
          rootPostId: null,
          repostOf: null,
        },
        triggerAuthorId: 'user-1',
        triggerAuthorHandle: 'alice',
        aiTags: ['gemini'],
        clientIp: '127.0.0.1',
      },
      deps,
    );
    await orchestrator.waitForIdle();

    const snap = aiStreamBus.getSnapshot(pending[0].pendingId);
    expect(snap?.finalPost?.aiStatus).toBe('ok');
    expect(snap?.buffer).toBe('Recovered clean answer');
    expect(snap?.finalPost?.content).toBe('Recovered clean answer');
  });
});

describe('streamPostAI & testGrokRoute controllers', () => {
  afterEach(() => {
    aiStreamBus.clearAllForTests();
  });

  it('rejects unauthorized or missing streams and streams SSE events for trigger author', async () => {
    const { streamPostAI } = await import('../../backend/src/controllers/posts.controller');
    const { EventEmitter } = await import('node:events');

    const pendingId = 'stream-ctrl-1';
    aiStreamBus.initStream(pendingId, 'user-1');
    aiStreamBus.emitDelta(pendingId, 'chunk-1');

    // 404 when stream missing
    const next404 = vi.fn();
    await streamPostAI(
      { params: { id: 'missing' }, user: { id: 'user-1' } } as never,
      {} as never,
      next404,
    );
    expect(next404.mock.calls[0][0]).toMatchObject({ statusCode: 404 });

    // 403 when non-owner tries to subscribe
    const next403 = vi.fn();
    await streamPostAI(
      { params: { id: pendingId }, user: { id: 'user-2' } } as never,
      {} as never,
      next403,
    );
    expect(next403.mock.calls[0][0]).toMatchObject({ statusCode: 403 });

    // 200 SSE for trigger author
    const req = new EventEmitter() as unknown as {
      params: { id: string };
      user: { id: string };
      on: (evt: string, cb: () => void) => void;
    };
    req.params = { id: pendingId };
    req.user = { id: 'user-1' };

    const chunks: string[] = [];
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 0,
      writableEnded: false,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      setHeader(k: string, v: string) {
        headers[k] = v;
      },
      flushHeaders() {},
      write(chunk: string) {
        chunks.push(chunk);
        return true;
      },
      end() {
        this.writableEnded = true;
      },
    };

    const nextOk = vi.fn();
    await streamPostAI(req as never, res as never, nextOk);
    expect(nextOk).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(headers['Content-Type']).toContain('text/event-stream');

    aiStreamBus.emitDone(pendingId, { id: 'final-1' } as unknown as PostDTO);
    expect(res.writableEnded).toBe(true);
    expect(chunks.join('')).toContain('event: delta');
    expect(chunks.join('')).toContain('chunk-1');
    expect(chunks.join('')).toContain('event: done');
  });

  it('runs testGrokRoute dry-run without external network calls', async () => {
    const { testGrokRoute } = await import('../../backend/src/controllers/grok.controller');
    let status = 0;
    let body: unknown = null;
    const res = {
      status(code: number) {
        status = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    };
    const next = vi.fn();

    await testGrokRoute(
      { body: { content: '@grok fix `TypeError` in async function' } } as never,
      res as never,
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      decision: {
        category: 'coding',
        stickinessApplied: false,
      },
    });
  });
});
