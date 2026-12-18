// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PostDTO, UserDTO } from '@shared';
import App from '../../frontend/src/App';
import { ApiError, apiRequest } from '../../frontend/src/api/client';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const viewerUser: UserDTO = {
  id: 'u-1',
  username: 'iitg_dev',
  handle: 'iitg_dev',
  name: 'Aarav Mehta',
  bio: 'Systems & AI',
  onboarded: true,
  isAI: false,
  followersCount: 10,
  followingCount: 2,
  postsCount: 2,
  createdAt: '2026-12-18T00:00:00.000Z',
};

const suggestionUser: UserDTO = {
  id: 'u-2',
  username: 'grok',
  handle: 'grok',
  name: 'Grok',
  bio: 'AI Router',
  onboarded: true,
  isAI: true,
  aiTag: 'grok',
  followersCount: 500,
  followingCount: 0,
  postsCount: 20,
  isFollowing: false,
  createdAt: '2026-12-18T00:00:00.000Z',
};

function makePost(id: string, content: string): PostDTO {
  return {
    id,
    author: { id: 'u-3', handle: 'campus_pulse', name: 'Campus Pulse', isAI: false },
    content,
    deleted: false,
    parentPostId: null,
    rootPostId: null,
    repostOf: null,
    hashtags: [],
    mentions: [],
    likesCount: 5,
    repostsCount: 2,
    repliesCount: 1,
    bookmarksCount: 1,
    views: 42,
    likedByMe: false,
    repostedByMe: false,
    bookmarkedByMe: false,
    aiMeta: null,
    createdAt: '2026-12-18T08:00:00.000Z',
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('API Client, Optimistic Rollback, Pagination & Draft Preservation', () => {
  it('injects x-user-id header and parses unified error JSON into ApiError', async () => {
    window.localStorage.setItem('x_clone_user_id', 'user-abc');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonRes(
        { error: { code: 'RATE_LIMITED', message: 'Too many requests', details: { retryAfter: 5 } } },
        429,
      ),
    );

    let caught: unknown;
    try {
      await apiRequest('/api/posts', { method: 'POST', body: JSON.stringify({ content: 'hi' }) });
    } catch (err) {
      caught = err;
    }

    const [, init] = fetchSpy.mock.calls[0];
    expect(new Headers(init?.headers).get('x-user-id')).toBe('user-abc');
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many requests',
      details: { retryAfter: 5 },
    });
  });

  it('clears stale localStorage userId and redirects to /auth when /api/auth/me returns 401', async () => {
    window.localStorage.setItem('x_clone_user_id', 'stale-id');
    window.history.pushState({}, '', '/home');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/me')) {
        return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Invalid user' } }, 401);
      }
      if (url.includes('/api/trends')) return jsonRes({ trends: [], news: [] });
      return jsonRes({});
    });

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe('/auth');
    });
    expect(window.localStorage.getItem('x_clone_user_id')).toBeNull();
  });

  it('rolls back optimistic like, repost, bookmark, and follow on API failure with error toast', async () => {
    window.localStorage.setItem('x_clone_user_id', viewerUser.id);
    window.history.pushState({}, '', '/home');
    const post = makePost('p-1', 'Optimistic rollback check');

    let resolveLike!: (res: Response) => void;
    const likePromise = new Promise<Response>((resolve) => {
      resolveLike = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/auth/me')) return jsonRes({ user: viewerUser });
      if (url.includes('/api/users/suggestions')) return jsonRes({ users: [suggestionUser] });
      if (url.includes('/api/trends')) return jsonRes({ trends: [], news: [] });
      if (url.endsWith('/api/notifications')) return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.includes('/api/posts/feed')) return jsonRes({ posts: [post], nextCursor: null });
      if (url.endsWith('/api/posts/p-1/like') && method === 'POST') return likePromise;
      if (url.endsWith('/api/posts/p-1/repost') && method === 'POST') {
        return jsonRes({ error: { code: 'SERVER_ERROR', message: 'Repost failed' } }, 500);
      }
      if (url.endsWith('/api/posts/p-1/bookmark') && method === 'POST') {
        return jsonRes({ error: { code: 'SERVER_ERROR', message: 'Bookmark failed' } }, 500);
      }
      if (url.endsWith(`/api/users/${suggestionUser.id}/follow`) && method === 'POST') {
        return jsonRes({ error: { code: 'SERVER_ERROR', message: 'Follow failed' } }, 500);
      }
      return jsonRes({}, 404);
    });

    render(<App />);
    const main = await screen.findByRole('main');
    await within(main).findByText('Optimistic rollback check');

    // 1. Optimistic like increments immediately from 5 -> 6, then rolls back to 5 on failure
    fireEvent.click(within(main).getByRole('button', { name: 'Like (5)' }));
    expect(within(main).getByRole('button', { name: 'Like (6)' })).toBeTruthy();

    await act(async () => {
      resolveLike(jsonRes({ error: { code: 'SERVER_ERROR', message: 'Like failed' } }, 500));
    });
    expect(await screen.findByText('Like failed')).toBeTruthy();
    expect(within(main).getByRole('button', { name: 'Like (5)' })).toBeTruthy();

    // 2. Repost rollback
    fireEvent.click(within(main).getByRole('button', { name: 'Repost (2)' }));
    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: /^repost$/i }));
    });
    expect(await screen.findByText('Repost failed')).toBeTruthy();
    expect(within(main).getByRole('button', { name: 'Repost (2)' })).toBeTruthy();

    // 3. Bookmark rollback
    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: 'Bookmark (1)' }));
    });
    expect(await screen.findByText('Bookmark failed')).toBeTruthy();
    expect(within(main).getByRole('button', { name: 'Bookmark (1)' })).toBeTruthy();

    // 4. Follow rollback in RightSidebar
    const followBtn = screen.getByRole('button', { name: /^follow$/i });
    await act(async () => {
      fireEvent.click(followBtn);
    });
    expect(await screen.findByText('Follow failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^follow$/i })).toBeTruthy();
  });

  it('preserves typed draft and shows error toast when post, quote, or reply submission fails', async () => {
    window.localStorage.setItem('x_clone_user_id', viewerUser.id);
    window.history.pushState({}, '', '/home');
    const post = makePost('p-1', 'Base post');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith('/api/auth/me')) return jsonRes({ user: viewerUser });
      if (url.includes('/api/users/suggestions')) return jsonRes({ users: [] });
      if (url.includes('/api/trends')) return jsonRes({ trends: [], news: [] });
      if (url.endsWith('/api/notifications')) return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.includes('/api/posts/feed')) return jsonRes({ posts: [post], nextCursor: null });
      if (url.endsWith('/api/posts') && method === 'POST') {
        return jsonRes({ error: { code: 'SERVER_ERROR', message: 'Post rejected' } }, 500);
      }
      if (url.endsWith('/api/posts/p-1') && method === 'GET') {
        return jsonRes({ post, ancestors: [], replies: [] });
      }
      if (url.endsWith('/api/posts/p-1/reply') && method === 'POST') {
        return jsonRes({ error: { code: 'SERVER_ERROR', message: 'Reply rejected' } }, 500);
      }
      return jsonRes({}, 404);
    });

    const { unmount } = render(<App />);
    const main = await screen.findByRole('main');
    await within(main).findByText('Base post');

    // Home inline composer failure preserves draft
    const homeInput = within(main).getByPlaceholderText(/what's happening/i) as HTMLTextAreaElement;
    fireEvent.change(homeInput, { target: { value: 'Unsent home draft', selectionStart: 17 } });
    await act(async () => {
      fireEvent.click(within(main).getByRole('button', { name: /^post$/i }));
    });
    expect(await screen.findByText('Post rejected')).toBeTruthy();
    expect(homeInput.value).toBe('Unsent home draft');

    // QuoteModal failure preserves draft
    fireEvent.click(within(main).getByRole('button', { name: /repost \(2\)/i }));
    fireEvent.click(within(main).getByRole('button', { name: /^quote$/i }));
    const dialog = screen.getByRole('dialog', { name: /quote post/i });
    const quoteInput = within(dialog).getByPlaceholderText(/add a comment/i) as HTMLTextAreaElement;
    fireEvent.change(quoteInput, { target: { value: 'Unsent quote draft', selectionStart: 18 } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /^post$/i }));
    });
    expect(quoteInput.value).toBe('Unsent quote draft');

    unmount();

    // PostDetail reply failure preserves draft
    window.history.pushState({}, '', '/post/p-1');
    render(<App />);
    const replyInput = (await screen.findByPlaceholderText(
      /post your reply/i,
    )) as HTMLTextAreaElement;
    fireEvent.change(replyInput, { target: { value: 'Unsent reply draft', selectionStart: 18 } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^reply$/i }));
    });
    expect(await screen.findByText('Reply rejected')).toBeTruthy();
    expect(replyInput.value).toBe('Unsent reply draft');
  });

  it('supports cursor pagination and 25s since polling banner on Home', async () => {
    window.localStorage.setItem('x_clone_user_id', viewerUser.id);
    window.history.pushState({}, '', '/home');

    const page1Post = makePost('p-1', 'Page 1 post');
    const page2Post = makePost('p-2', 'Page 2 post');
    const freshPost = { ...makePost('p-3', 'Fresh polled post'), createdAt: '2026-12-18T09:00:00.000Z' };
    let feedRefreshed = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      if (url.pathname === '/api/auth/me') return jsonRes({ user: viewerUser });
      if (url.pathname === '/api/users/suggestions') return jsonRes({ users: [] });
      if (url.pathname === '/api/trends') return jsonRes({ trends: [], news: [] });
      if (url.pathname === '/api/notifications') return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.pathname === '/api/posts/feed') {
        if (url.searchParams.get('since')) {
          return jsonRes({ posts: [], nextCursor: null, newCount: 2 });
        }
        if (url.searchParams.get('cursor') === 'snap:abc:1') {
          return jsonRes({ posts: [page2Post], nextCursor: null });
        }
        return jsonRes({
          posts: feedRefreshed ? [freshPost, page1Post] : [page1Post],
          nextCursor: 'snap:abc:1',
        });
      }
      return jsonRes({}, 404);
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<App />);

    const main = await screen.findByRole('main');
    expect(await within(main).findByText('Page 1 post')).toBeTruthy();

    // Load page 2 via cursor pagination
    const moreBtn = within(main).getByRole('button', { name: /show more posts/i });
    await act(async () => {
      fireEvent.click(moreBtn);
    });
    expect(await within(main).findByText('Page 2 post')).toBeTruthy();
    expect(within(main).queryByRole('button', { name: /show more posts/i })).toBeNull();

    // Advance 25s to trigger since polling
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    const banner = await within(main).findByRole('button', { name: /show 2 new posts/i });

    feedRefreshed = true;
    await act(async () => {
      fireEvent.click(banner);
    });
    expect(await within(main).findByText('Fresh polled post')).toBeTruthy();
  });
});
