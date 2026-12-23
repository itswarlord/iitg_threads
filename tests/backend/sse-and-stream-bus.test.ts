import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostDTO, SSEEvent } from '@shared';
import { aiStreamBus } from '../../backend/src/services/llm/aiStreamBus';
import {
  estimatePromptTokens,
  estimateTokens,
  executeProviderWithFallback,
  parseSSEJson,
  parseSSEStream,
  readErrorDetail,
} from '../../backend/src/services/llm/providers/sseParser';
import { ProviderError } from '../../backend/src/services/llm/providers/types';

function makeChunkStream(chunks: string[]): ReadableStream<Uint8Array> {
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

function makePost(id: string): PostDTO {
  return {
    id,
    author: { id: 'grok-id', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
    content: 'AI reply',
    deleted: false,
    parentPostId: null,
    rootPostId: null,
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
    aiFailure: null,
    aiMeta: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('backend/src/services/llm/providers/sseParser.ts', () => {
  it('parses SSE streams across split chunks, CRLF, comments, [DONE], and trailing flush', async () => {
    const seen: string[] = [];
    const stream = makeChunkStream([
      ': keep-alive\r\n\r\n',
      'data: {"n":',
      '1}\r\n\r\ndata: line1\ndata: line2\n\n',
      'data: [DONE]\n\n',
      'data: trailing-no-newline',
    ]);

    await parseSSEStream(stream, (payload) => seen.push(payload));
    expect(seen).toEqual(['{"n":1}', 'line1\nline2', 'trailing-no-newline']);
  });

  it('estimates tokens and truncates error response details safely', async () => {
    expect(estimateTokens('')).toBe(1);
    expect(estimateTokens('12345678')).toBe(2);
    expect(
      estimatePromptTokens({
        systemPrompt: 'abcd',
        messages: [{ role: 'user', content: 'efghijkl' }],
      }),
    ).toBe(3);

    const res = new Response(`  ${'x'.repeat(300)}  `, { status: 500 });
    expect((await readErrorDetail(res)).length).toBe(200);
  });

  it('falls back to non-streaming before first chunk, skips fallback after chunk or auth error', async () => {
    const emitted: string[] = [];
    const fallbackResult = await executeProviderWithFallback({
      provider: 'groq',
      sleepFn: async () => {},
      onDelta: (chunk) => emitted.push(chunk),
      streamCall: async () => {
        throw new ProviderError({
          provider: 'groq',
          kind: 'server',
          message: 'stream failed',
          retryable: true,
          countsTowardCircuit: true,
        });
      },
      nonStreamCall: async () => ({
        content: 'recovered',
        modelUsed: 'llama',
        promptTokens: 5,
        completionTokens: 2,
      }),
    });
    expect(fallbackResult.content).toBe('recovered');
    expect(emitted).toEqual(['recovered']);

    const nonStreamAuth = vi.fn();
    await expect(
      executeProviderWithFallback({
        provider: 'gemini',
        sleepFn: async () => {},
        onDelta: () => {},
        streamCall: async () => {
          throw new ProviderError({
            provider: 'gemini',
            kind: 'auth',
            message: 'bad key',
            retryable: false,
            countsTowardCircuit: true,
          });
        },
        nonStreamCall: nonStreamAuth,
      }),
    ).rejects.toThrow('bad key');
    expect(nonStreamAuth).not.toHaveBeenCalled();

    const nonStreamAfterChunk = vi.fn();
    await expect(
      executeProviderWithFallback({
        provider: 'openrouter',
        sleepFn: async () => {},
        onDelta: () => {},
        streamCall: async (_sig, emitChunk) => {
          emitChunk('partial');
          throw new Error('dropped');
        },
        nonStreamCall: nonStreamAfterChunk,
      }),
    ).rejects.toThrow('dropped');
    expect(nonStreamAfterChunk).not.toHaveBeenCalled();

    const nonStreamAfterBuffered = vi.fn(async () => ({
      content: 'recovered-from-buffered',
      modelUsed: 'llama',
      promptTokens: 5,
      completionTokens: 3,
    }));
    const onResetFallback = vi.fn();
    const bufferedRes = await executeProviderWithFallback({
      provider: 'groq',
      sleepFn: async () => {},
      onDelta: () => false,
      onReset: onResetFallback,
      streamCall: async (_sig, emitChunk) => {
        emitChunk('[@groq]: ');
        throw new ProviderError({
          provider: 'groq',
          kind: 'server',
          message: 'stream reset before flush',
          retryable: true,
          countsTowardCircuit: true,
        });
      },
      nonStreamCall: nonStreamAfterBuffered,
    });
    expect(bufferedRes.content).toBe('recovered-from-buffered');
    expect(nonStreamAfterBuffered).toHaveBeenCalledTimes(1);
    expect(onResetFallback).toHaveBeenCalledTimes(1);

    const onResetRetry = vi.fn();
    let retryAttempt = 0;
    const retriedRes = await executeProviderWithFallback({
      provider: 'gemini',
      sleepFn: async () => {},
      onDelta: (chunk) => (chunk === '[' ? false : true),
      onReset: onResetRetry,
      streamCall: async (_sig, emitChunk) => {
        retryAttempt += 1;
        if (retryAttempt === 1) {
          emitChunk('[');
          throw new ProviderError({
            provider: 'gemini',
            kind: 'timeout',
            message: 'timed out after partial prefix',
            retryable: true,
            countsTowardCircuit: true,
          });
        }
        emitChunk('Clean retry reply');
        return {
          content: 'Clean retry reply',
          modelUsed: 'gemini-2.5-flash',
          promptTokens: 5,
          completionTokens: 3,
        };
      },
      nonStreamCall: async () => {
        throw new Error('non-stream must not run on timeout');
      },
    });
    expect(retriedRes.content).toBe('Clean retry reply');
    expect(retryAttempt).toBe(2);
    expect(onResetRetry).toHaveBeenCalledTimes(1);
  });

  it('throws ProviderError cleanly for mid-stream error JSON and malformed SSE payloads', () => {
    expect(() =>
      parseSSEJson('groq', JSON.stringify({ error: { message: 'rate limit', code: 429 } })),
    ).toThrow(ProviderError);
    expect(() =>
      parseSSEJson('groq', JSON.stringify({ error: { message: 'rate limit', code: 429 } })),
    ).toThrow(/rate limit/);

    expect(() =>
      parseSSEJson('gemini', JSON.stringify({ error: { message: 'quota', status: 'RESOURCE_EXHAUSTED' } })),
    ).toThrow(/429/);

    expect(() => parseSSEJson('openrouter', '{not-json')).toThrow(ProviderError);
  });
});

describe('backend/src/services/llm/aiStreamBus.ts', () => {
  afterEach(() => {
    aiStreamBus.clearAllForTests();
    vi.useRealTimers();
  });

  it('enforces owner access, replays buffered events, ignores post-done emits, and evicts after TTL', () => {
    vi.useFakeTimers();

    expect(aiStreamBus.subscribe('missing', 'u1', () => {})).toEqual({
      ok: false,
      reason: 'not_found',
    });

    aiStreamBus.initStream('s1', 'owner');
    expect(aiStreamBus.subscribe('s1', 'intruder', () => {})).toEqual({
      ok: false,
      reason: 'forbidden',
    });

    aiStreamBus.emitMeta('s1', {
      triggerTag: 'grok',
      providerUsed: 'gemini',
      modelUsed: 'flash',
      category: 'fast',
      routingReason: 'ok',
    });
    aiStreamBus.emitDelta('s1', 'Hello ');
    aiStreamBus.emitDelta('s1', '');

    const events: SSEEvent[] = [];
    const sub = aiStreamBus.subscribe('s1', 'owner', (ev) => events.push(ev));
    expect(sub.ok).toBe(true);

    aiStreamBus.emitDelta('s1', 'world');
    const post = makePost('p-done');
    aiStreamBus.emitDone('s1', post);
    aiStreamBus.emitDelta('s1', 'ignored');
    aiStreamBus.emitError('s1', 'ignored');

    expect(events.map((e) => e.type)).toEqual(['meta', 'delta', 'delta', 'done']);
    expect(aiStreamBus.getSnapshot('s1')?.buffer).toBe('Hello world');

    if (sub.ok) sub.unsubscribe();

    const lateEvents: SSEEvent[] = [];
    aiStreamBus.subscribe('s1', 'owner', (ev) => lateEvents.push(ev));
    expect(lateEvents.map((e) => e.type)).toEqual(['meta', 'delta', 'done']);

    vi.advanceTimersByTime(60_000);
    expect(aiStreamBus.getSnapshot('s1')).toBeNull();
  });

  it('replays error events to late subscribers', () => {
    aiStreamBus.initStream('s-err', 'owner');
    aiStreamBus.emitError('s-err', 'LLM down');

    const seen: SSEEvent[] = [];
    aiStreamBus.subscribe('s-err', 'owner', (ev) => seen.push(ev));
    expect(seen).toEqual([{ type: 'error', data: { message: 'LLM down' } }]);
  });
});
