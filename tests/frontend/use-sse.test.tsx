// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PendingAIReplyDTO, PostDTO, UserDTO } from '@shared';
import App from '../../frontend/src/App';
import { useSSE } from '../../frontend/src/hooks/useSSE';

function makePost(overrides: Partial<PostDTO> = {}): PostDTO {
  return {
    id: 'post-1',
    author: { id: 'u-1', handle: 'iitg_dev', name: 'Aarav Mehta', isAI: false },
    content: 'Ask @grok @groq about SSE',
    deleted: false,
    parentPostId: null,
    rootPostId: null,
    repostOf: null,
    hashtags: [],
    mentions: ['grok', 'groq'],
    likesCount: 0,
    repostsCount: 0,
    repliesCount: 0,
    bookmarksCount: 0,
    views: 1,
    likedByMe: false,
    repostedByMe: false,
    bookmarkedByMe: false,
    aiMeta: null,
    createdAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

function makeViewer(): UserDTO {
  return {
    id: 'u-1',
    username: 'iitg_dev',
    handle: 'iitg_dev',
    name: 'Aarav Mehta',
    bio: 'Systems',
    onboarded: true,
    isAI: false,
    followersCount: 1,
    followingCount: 1,
    postsCount: 1,
    createdAt: '2026-12-21T00:00:00.000Z',
  };
}

function sseResponseFromChunks(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  });
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
  vi.restoreAllMocks();
});

describe('useSSE hook and parallel live AI streaming UI', () => {
  it('injects x-user-id via fetch + ReadableStream and parses chunk-split SSE frames', async () => {
    window.localStorage.setItem('x_clone_user_id', 'user-sse-42');

    const finalPost = makePost({
      id: 'ai-post-1',
      parentPostId: 'root-1',
      rootPostId: 'root-1',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: 'Hello from stream',
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponseFromChunks([
        ': ping\r\n\r\nevent: me',
        'ta\ndata: {"provider":"gemini","model":"gemini-2.5-flash","category":"coding",',
        '"routingReason":"coding cues","stickinessApplied":false,"cacheHit":false,"fallbackUsed":false,"contextTurns":1,"siblingCount":0,"checkpointMode":"none"}\r\n\r\n',
        'event: delta\ndata: {"chunk":"Hello "}\n\n',
        'event: delta\ndata: {"chunk":"from stream"}\n\nevent: done\ndata: ',
        `${JSON.stringify({ post: finalPost })}\n\n`,
      ]),
    );

    const onMeta = vi.fn();
    const onDelta = vi.fn();
    const onDone = vi.fn();
    const onError = vi.fn();

    const pending: PendingAIReplyDTO[] = [
      { pendingId: 'pend-1', targetPostId: 'root-1', triggerTag: 'grok' },
    ];

    function Probe({ items }: { items: PendingAIReplyDTO[] }) {
      const { streamsById } = useSSE(items, { onMeta, onDelta, onDone, onError });
      const s = streamsById['pend-1'];
      return (
        <div>
          <span data-testid="content">{s?.content ?? ''}</span>
          <span data-testid="status">{s?.status ?? 'none'}</span>
        </div>
      );
    }

    const { unmount } = render(<Probe items={pending} />);

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onMeta).toHaveBeenCalledWith(
      pending[0],
      expect.objectContaining({ provider: 'gemini', model: 'gemini-2.5-flash' }),
    );
    expect(onDelta).toHaveBeenNthCalledWith(1, pending[0], 'Hello ');
    expect(onDelta).toHaveBeenNthCalledWith(2, pending[0], 'from stream');
    expect(onDone).toHaveBeenCalledWith(pending[0], finalPost);
    expect(onError).not.toHaveBeenCalled();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/posts/pend-1/stream');
    expect(new Headers(init?.headers).get('x-user-id')).toBe('user-sse-42');
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    unmount();
  });

  it('handles parallel pendingReplies where one replays meta+chunks/done and sibling emits error without dropping either stream', async () => {
    window.localStorage.setItem('x_clone_user_id', 'u-1');

    const grokDonePost = makePost({
      id: 'ai-grok-done',
      parentPostId: 'root-1',
      rootPostId: 'root-1',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: 'Cached grok answer',
      aiMeta: {
        triggerTag: 'grok',
        providerUsed: 'groq',
        modelUsed: 'llama-3.1-8b-instant',
        category: 'quick_qa',
        routingReason: 'Cache hit',
        stickinessApplied: false,
        fallbackUsed: false,
        fallbackChain: ['groq'],
        contextTurns: 1,
        siblingCount: 0,
        checkpointMode: 'none',
        contextChars: 20,
        promptTokens: 10,
        completionTokens: 5,
        latencyMs: 12,
        cacheHit: true,
      },
    });

    const groqFailedPost = makePost({
      id: 'ai-groq-failed',
      parentPostId: 'root-1',
      rootPostId: 'root-1',
      author: { id: 'ai-groq', handle: 'groq', name: 'Groq', isAI: true, aiTag: 'groq' },
      content: '',
      aiStatus: 'failed',
      aiFailure: {
        triggerTag: 'groq',
        triggerAuthorId: 'u-1',
        errorMessage: 'Provider groq rate limit reached — retry in a moment',
        retryable: true,
        attemptedProviders: ['groq'],
      },
    });

    const encoder = new TextEncoder();
    let releaseGrokDone!: () => void;
    const grokStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: meta\ndata: {"provider":"groq","model":"llama-3.1-8b-instant","category":"quick_qa","routingReason":"Cache hit","stickinessApplied":false,"cacheHit":true,"fallbackUsed":false,"contextTurns":1,"siblingCount":0,"checkpointMode":"none"}\n\n',
          ),
        );
        controller.enqueue(encoder.encode('event: delta\ndata: {"chunk":"Cached grok answer"}\n\n'));
        releaseGrokDone = () => {
          controller.enqueue(
            encoder.encode(`event: done\ndata: ${JSON.stringify({ post: grokDonePost })}\n\n`),
          );
          controller.close();
        };
      },
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/posts/pend-grok/stream') {
        return new Response(grokStream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      if (url === '/api/posts/pend-groq/stream') {
        return sseResponseFromChunks([
          `event: error\ndata: ${JSON.stringify({
            message: 'Provider groq rate limit reached — retry in a moment',
            failedPost: groqFailedPost,
          })}\n\n`,
        ]);
      }
      throw new Error(`Unexpected URL ${url}`);
    });

    const onDone = vi.fn();
    const onError = vi.fn();
    const pending: PendingAIReplyDTO[] = [
      { pendingId: 'pend-grok', targetPostId: 'root-1', triggerTag: 'grok' },
      { pendingId: 'pend-groq', targetPostId: 'root-1', triggerTag: 'groq' },
    ];

    function MultiProbe({ items }: { items: PendingAIReplyDTO[] }) {
      const { streamsById } = useSSE(items, { onDone, onError });
      return (
        <div>
          <div data-testid="grok">{streamsById['pend-grok']?.content ?? ''}</div>
          <div data-testid="groq-err">{streamsById['pend-groq']?.error ?? ''}</div>
        </div>
      );
    }

    const { rerender, unmount } = render(<MultiProbe items={pending} />);

    // Sibling groq fails immediately while grok is still open
    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith(pending[1], {
      message: 'Provider groq rate limit reached — retry in a moment',
      failedPost: groqFailedPost,
    });
    expect(screen.getByTestId('grok').textContent).toBe('Cached grok answer');

    // Re-rendering with same pending list must NOT duplicate streams
    rerender(<MultiProbe items={[...pending]} />);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Now finish sibling grok stream
    act(() => {
      releaseGrokDone();
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledWith(pending[0], grokDonePost);

    unmount();
  });

  it('aborts active SSE streams cleanly on unmount or item removal', async () => {
    window.localStorage.setItem('x_clone_user_id', 'u-1');
    const capturedSignals: AbortSignal[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
      if (init?.signal) capturedSignals.push(init.signal);
      return new Promise<Response>(() => {
        // Never resolves until aborted
      });
    });

    function Probe({ items }: { items: PendingAIReplyDTO[] }) {
      useSSE(items);
      return null;
    }

    const p1: PendingAIReplyDTO = { pendingId: 'pend-a', targetPostId: 'root-1', triggerTag: 'grok' };
    const p2: PendingAIReplyDTO = { pendingId: 'pend-b', targetPostId: 'root-1', triggerTag: 'groq' };

    const { rerender, unmount } = render(<Probe items={[p1, p2]} />);
    await waitFor(() => expect(capturedSignals).toHaveLength(2));
    expect(capturedSignals[0].aborted).toBe(false);
    expect(capturedSignals[1].aborted).toBe(false);

    // Removing p1 aborts only p1
    rerender(<Probe items={[p2]} />);
    await waitFor(() => expect(capturedSignals[0].aborted).toBe(true));
    expect(capturedSignals[1].aborted).toBe(false);

    // Unmount aborts p2
    unmount();
    expect(capturedSignals[1].aborted).toBe(true);
  });

  it('navigates from Home to PostDetail with aiPending, streams parallel cards, swaps on done/error, and retries with 429 toast', async () => {
    const viewer = makeViewer();
    window.localStorage.setItem('x_clone_user_id', viewer.id);
    window.history.pushState({}, '', '/home');

    const createdRoot = makePost({
      id: 'root-created',
      content: 'Compare @grok and @groq',
    });

    const grokSuccess = makePost({
      id: 'ai-grok-reply',
      parentPostId: 'root-created',
      rootPostId: 'root-created',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: 'Grok final live response',
      aiMeta: {
        triggerTag: 'grok',
        providerUsed: 'gemini',
        modelUsed: 'gemini-2.5-flash',
        category: 'reasoning',
        routingReason: 'reasoning cues -> gemini',
        stickinessApplied: false,
        fallbackUsed: false,
        fallbackChain: ['gemini'],
        contextTurns: 1,
        siblingCount: 0,
        checkpointMode: 'none',
        contextChars: 42,
        promptTokens: 20,
        completionTokens: 12,
        latencyMs: 220,
        cacheHit: false,
      },
    });

    const groqFailed = makePost({
      id: 'ai-groq-failed',
      parentPostId: 'root-created',
      rootPostId: 'root-created',
      author: { id: 'ai-groq', handle: 'groq', name: 'Groq', isAI: true, aiTag: 'groq' },
      content: '',
      aiStatus: 'failed',
      aiFailure: {
        triggerTag: 'groq',
        triggerAuthorId: viewer.id,
        errorMessage: 'Provider groq rate limit reached — retry in a moment',
        retryable: true,
        attemptedProviders: ['groq'],
      },
    });

    const groqRetriedSuccess = makePost({
      id: 'ai-groq-failed',
      parentPostId: 'root-created',
      rootPostId: 'root-created',
      author: { id: 'ai-groq', handle: 'groq', name: 'Groq', isAI: true, aiTag: 'groq' },
      content: 'Groq recovered after retry',
      aiStatus: 'ok',
      aiFailure: null,
      aiMeta: {
        triggerTag: 'groq',
        providerUsed: 'groq',
        modelUsed: 'llama-3.3-70b-versatile',
        category: 'general',
        routingReason: 'Direct @groq tag -> groq',
        stickinessApplied: false,
        fallbackUsed: false,
        fallbackChain: ['groq'],
        contextTurns: 1,
        siblingCount: 0,
        checkpointMode: 'none',
        contextChars: 42,
        promptTokens: 18,
        completionTokens: 11,
        latencyMs: 140,
        cacheHit: false,
      },
    });

    let retryAttempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/api/auth/me') return jsonRes({ user: viewer });
      if (url.pathname === '/api/users/suggestions') return jsonRes({ users: [] });
      if (url.pathname === '/api/trends') return jsonRes({ trends: [], news: [] });
      if (url.pathname === '/api/notifications') return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.pathname === '/api/posts/feed') return jsonRes({ posts: [], nextCursor: null });

      if (url.pathname === '/api/posts' && method === 'POST') {
        return jsonRes(
          {
            post: createdRoot,
            aiPending: [
              { pendingId: 'p-grok', targetPostId: 'root-created', triggerTag: 'grok' },
              { pendingId: 'p-groq', targetPostId: 'root-created', triggerTag: 'groq' },
            ],
          },
          201,
        );
      }

      if (url.pathname === '/api/posts/root-created' && method === 'GET') {
        return jsonRes({ post: createdRoot, ancestors: [], replies: [] });
      }

      if (url.pathname === '/api/posts/p-grok/stream') {
        return sseResponseFromChunks([
          'event: meta\ndata: {"provider":"gemini","model":"gemini-2.5-flash","category":"reasoning","routingReason":"reasoning cues","stickinessApplied":false,"cacheHit":false,"fallbackUsed":false,"contextTurns":1,"siblingCount":0,"checkpointMode":"none"}\n\n',
          'event: delta\ndata: {"chunk":"Grok final live response"}\n\n',
          `event: done\ndata: ${JSON.stringify({ post: grokSuccess })}\n\n`,
        ]);
      }

      if (url.pathname === '/api/posts/p-groq/stream') {
        return sseResponseFromChunks([
          `event: error\ndata: ${JSON.stringify({
            message: 'Provider groq rate limit reached — retry in a moment',
            failedPost: groqFailed,
          })}\n\n`,
        ]);
      }

      if (url.pathname === '/api/posts/ai-groq-failed/retry-ai' && method === 'POST') {
        retryAttempt += 1;
        if (retryAttempt === 1) {
          return jsonRes(
            { error: { code: 'RATE_LIMITED', message: 'Please wait a few seconds before retrying' } },
            429,
          );
        }
        return jsonRes(
          {
            aiPending: {
              pendingId: 'p-groq-retry',
              targetPostId: 'root-created',
              triggerTag: 'groq',
              retryOfPostId: 'ai-groq-failed',
            },
          },
          202,
        );
      }

      if (url.pathname === '/api/posts/p-groq-retry/stream') {
        return sseResponseFromChunks([
          'event: delta\ndata: {"chunk":"Groq recovered after retry"}\n\n',
          `event: done\ndata: ${JSON.stringify({ post: groqRetriedSuccess })}\n\n`,
        ]);
      }

      return jsonRes({ error: { code: 'NOT_FOUND', message: `Unhandled ${method} ${url.pathname}` } }, 404);
    });

    render(<App />);
    const main = await screen.findByRole('main');
    const composer = within(main).getByPlaceholderText(/what's happening/i);
    fireEvent.change(composer, { target: { value: 'Compare @grok and @groq', selectionStart: 23 } });

    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: /^post$/i }));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/post/root-created');
    });

    // Successful stream swapped to persisted PostCard with GrokXRayPill
    expect(await screen.findByText('Grok final live response')).toBeTruthy();
    expect(screen.getByText('gemini/gemini-2.5-flash')).toBeTruthy();

    // Failed sibling rendered FailedReplyCard with Retry button
    expect(await screen.findByText(/provider groq rate limit reached/i)).toBeTruthy();
    const retryBtn = screen.getByRole('button', { name: /^retry$/i });

    // First retry hits 429 cooldown and shows toast
    await act(async () => {
      fireEvent.click(retryBtn);
    });
    expect(await screen.findByText(/please wait a few seconds before retrying/i)).toBeTruthy();

    // Second retry succeeds and streams replacement post
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^retry$/i }));
    });
    expect(await screen.findByText('Groq recovered after retry')).toBeTruthy();
    expect(screen.queryByText(/provider groq rate limit reached/i)).toBeNull();
  });

  it('streams AI reply inline when replying on PostDetail and hides FailedReplyCard from non-trigger users', async () => {
    const viewer = makeViewer();
    window.localStorage.setItem('x_clone_user_id', viewer.id);
    window.history.pushState({}, '', '/post/focal-1');

    const focalPost = makePost({ id: 'focal-1', content: 'Root discussion' });
    const otherUsersFailedReply = makePost({
      id: 'failed-other',
      parentPostId: 'focal-1',
      rootPostId: 'focal-1',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: '',
      aiStatus: 'failed',
      aiFailure: {
        triggerTag: 'grok',
        triggerAuthorId: 'other-user-99',
        errorMessage: 'Secret failure for another user',
        retryable: true,
        attemptedProviders: ['gemini'],
      },
    });
    const humanReply = makePost({
      id: 'reply-human-1',
      parentPostId: 'focal-1',
      rootPostId: 'focal-1',
      content: '@grok summarize this thread',
    });
    const aiNestedReply = makePost({
      id: 'reply-ai-1',
      parentPostId: 'reply-human-1',
      rootPostId: 'focal-1',
      author: { id: 'ai-grok', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: 'Summary streamed inline',
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.pathname === '/api/auth/me') return jsonRes({ user: viewer });
      if (url.pathname === '/api/users/suggestions') return jsonRes({ users: [] });
      if (url.pathname === '/api/trends') return jsonRes({ trends: [], news: [] });
      if (url.pathname === '/api/notifications') return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.pathname === '/api/posts/focal-1' && method === 'GET') {
        return jsonRes({ post: focalPost, ancestors: [], replies: [otherUsersFailedReply] });
      }
      if (url.pathname === '/api/posts/focal-1/reply' && method === 'POST') {
        return jsonRes(
          {
            post: humanReply,
            aiPending: [
              { pendingId: 'p-inline', targetPostId: 'reply-human-1', triggerTag: 'grok' },
            ],
          },
          201,
        );
      }
      if (url.pathname === '/api/posts/p-inline/stream') {
        return sseResponseFromChunks([
          'event: delta\ndata: {"chunk":"Summary streamed inline"}\n\n',
          `event: done\ndata: ${JSON.stringify({ post: aiNestedReply })}\n\n`,
        ]);
      }
      return jsonRes({ error: { code: 'NOT_FOUND', message: `Unhandled ${method} ${url.pathname}` } }, 404);
    });

    render(<App />);
    expect(await screen.findByText('Root discussion')).toBeTruthy();
    expect(screen.queryByText('Secret failure for another user')).toBeNull();

    const replyBox = screen.getByPlaceholderText(/post your reply/i);
    fireEvent.change(replyBox, { target: { value: '@grok summarize this thread', selectionStart: 27 } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^reply$/i }));
    });

    expect(await screen.findByText('Summary streamed inline')).toBeTruthy();
  });
});
