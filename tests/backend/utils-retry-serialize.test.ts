import { describe, expect, it, vi } from 'vitest';
import { computeBackoffDelayMs, withRetry } from '../../backend/src/utils/retry';
import {
  serializeAIMessageMeta,
  serializePost,
  serializeUser,
  serializeUserSummary,
} from '../../backend/src/utils/serialize';

describe('backend/src/utils/retry.ts', () => {
  it('computes jittered exponential backoff within +/-25% bounds and respects maxMs', () => {
    vi.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(1).mockReturnValueOnce(0.5);
    expect(computeBackoffDelayMs(0, 500, 4000)).toBe(375);
    expect(computeBackoffDelayMs(1, 500, 4000)).toBe(1250);
    expect(computeBackoffDelayMs(5, 500, 4000)).toBe(4000);
    vi.restoreAllMocks();
  });

  it('retries transient errors up to maxRetries and resolves on success', async () => {
    const sleepFn = vi.fn(async () => {});
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce('ok');

    const result = await withRetry(fn, {
      maxRetries: 2,
      baseMs: 100,
      shouldRetry: () => true,
      sleepFn,
    });

    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledTimes(1);
  });

  it('stops immediately when shouldRetry returns false or retries are exhausted', async () => {
    const sleepFn = vi.fn(async () => {});
    const nonRetryable = vi.fn().mockRejectedValue(new Error('fatal'));
    await expect(
      withRetry(nonRetryable, { maxRetries: 3, shouldRetry: () => false, sleepFn }),
    ).rejects.toThrow('fatal');
    expect(nonRetryable).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();

    const alwaysFail = vi.fn().mockRejectedValue(new Error('down'));
    await expect(
      withRetry(alwaysFail, { maxRetries: 1, baseMs: 10, shouldRetry: () => true, sleepFn }),
    ).rejects.toThrow('down');
    expect(alwaysFail).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledTimes(1);
  });
});

describe('backend/src/utils/serialize.ts', () => {
  const createdAt = new Date('2026-01-01T12:00:00.000Z');

  it('serializes user summaries and full users without leaking extra fields', () => {
    expect(
      serializeUserSummary({ _id: 'u1', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' }),
    ).toEqual({
      id: 'u1',
      handle: 'grok',
      name: 'Grok',
      isAI: true,
      aiTag: 'grok',
    });

    const user = serializeUser(
      {
        _id: 'u2',
        handle: 'alice',
        name: 'Alice',
        username: 'alice_u',
        followers: ['viewer', 'u3'],
        following: ['u4'],
        createdAt,
      },
      'viewer',
      7,
    );
    expect(user).toEqual({
      id: 'u2',
      handle: 'alice',
      name: 'Alice',
      username: 'alice_u',
      bio: '',
      onboarded: false,
      isAI: false,
      followersCount: 2,
      followingCount: 1,
      postsCount: 7,
      isFollowing: true,
      createdAt: '2026-01-01T12:00:00.000Z',
    });

    const anonUser = serializeUser({
      _id: 'u3',
      handle: 'bob',
      name: 'Bob',
      username: 'bob_u',
      createdAt: createdAt.toISOString(),
    });
    expect(anonUser.isFollowing).toBeUndefined();
    expect(anonUser.aiTag).toBeUndefined();
  });

  it('serializes AI message meta defaults and clones fallbackChain', () => {
    const chain: Array<'gemini' | 'groq'> = ['gemini', 'groq'];
    const meta = serializeAIMessageMeta({
      triggerTag: 'grok',
      providerUsed: 'groq',
      modelUsed: 'llama-3.3-70b',
      category: 'reason',
      routingReason: 'fallback',
      fallbackChain: chain,
      latencyMs: 320,
    });
    chain.push('gemini');
    expect(meta.fallbackChain).toEqual(['gemini', 'groq']);
    expect(meta.checkpointMode).toBe('none');
    expect(meta.contextTurns).toBe(0);
    expect(meta.cacheHit).toBe(false);

    const personalized = serializeAIMessageMeta({
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'gemini-2.0-flash',
      category: 'quick_qa',
      routingReason: 'ok',
      latencyMs: 120,
      userContextApplied: true,
      userContextChars: 184,
    });
    expect(personalized.userContextApplied).toBe(true);
    expect(personalized.userContextChars).toBe(184);
  });

  it('serializes posts with 1-level repost nesting cap and strips deleted tombstone data', () => {
    const deepRepost = {
      _id: 'p0',
      author: { _id: 'u0', handle: 'zero', name: 'Zero' },
      content: 'too deep',
      createdAt,
    };
    const quoted = {
      _id: 'p1',
      author: { _id: 'u1', handle: 'one', name: 'One' },
      content: 'quoted',
      repostOf: deepRepost,
      createdAt,
    };
    const post = serializePost(
      {
        _id: 'p2',
        author: { _id: 'u2', handle: 'two', name: 'Two' },
        content: 'top',
        hashtags: ['ai'],
        mentions: ['grok'],
        likes: ['viewer'],
        reposts: [],
        bookmarks: ['viewer'],
        repostOf: quoted,
        createdAt,
      },
      'viewer',
    );
    expect(post.likedByMe).toBe(true);
    expect(post.repostedByMe).toBe(false);
    expect(post.bookmarkedByMe).toBe(true);
    expect(post.repostOf?.id).toBe('p1');
    expect(post.repostOf?.repostOf).toBeNull();

    const deleted = serializePost(
      {
        _id: 'p3',
        author: { _id: 'u2', handle: 'two', name: 'Two' },
        content: 'secret text',
        hashtags: ['hidden'],
        mentions: ['grok'],
        likes: ['viewer'],
        reposts: ['viewer'],
        bookmarks: ['viewer'],
        repostOf: quoted,
        aiMeta: {
          triggerTag: 'grok',
          providerUsed: 'gemini',
          modelUsed: 'flash',
          category: 'fast',
          routingReason: 'ok',
          latencyMs: 10,
        },
        deletedAt: createdAt,
        createdAt,
      },
      'viewer',
    );
    expect(deleted.deleted).toBe(true);
    expect(deleted.author).toBeNull();
    expect(deleted.content).toBe('');
    expect(deleted.hashtags).toEqual([]);
    expect(deleted.mentions).toEqual([]);
    expect(deleted.likesCount).toBe(0);
    expect(deleted.repostsCount).toBe(0);
    expect(deleted.bookmarksCount).toBe(0);
    expect(deleted.likedByMe).toBe(false);
    expect(deleted.repostOf).toBeNull();
    expect(deleted.aiMeta).toBeNull();
  });
});
