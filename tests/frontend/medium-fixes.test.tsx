// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { PostDTO, UserDTO } from '@shared';
import App from '../../frontend/src/App';
import { PostComposer } from '../../frontend/src/components/post/PostComposer';
import { AuthProvider, useAuth } from '../../frontend/src/context/AuthContext';
import { FeedProvider, useFeed } from '../../frontend/src/context/FeedContext';
import { usePolling } from '../../frontend/src/hooks/usePolling';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const viewer: UserDTO = {
  id: 'u-1',
  username: 'iitg_dev',
  handle: 'iitg_dev',
  name: 'Aarav Mehta',
  bio: '',
  onboarded: true,
  isAI: false,
  followersCount: 1,
  followingCount: 1,
  postsCount: 1,
  createdAt: '2026-12-18T00:00:00.000Z',
};

function makePost(id: string, content: string, createdAt: string, author = { id: 'u-2', handle: 'friend_dev', name: 'Friend Dev', isAI: false }): PostDTO {
  return {
    id,
    author,
    content,
    deleted: false,
    parentPostId: null,
    rootPostId: null,
    repostOf: null,
    channel: 'general',
    hashtags: [],
    mentions: [],
    likesCount: 0,
    repostsCount: 0,
    repliesCount: 0,
    bookmarksCount: 0,
    views: 1,
    likedByMe: false,
    repostedByMe: false,
    bookmarkedByMe: false,
    aiMeta: null,
    createdAt,
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Medium frontend fixes (#18, #19, #20)', () => {
  it('clears pendingCount when usePolling receives 0 from server', async () => {
    const fetcher = vi.fn<() => Promise<number>>()
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(0);

    const { result } = renderHook(() => usePolling({ enabled: true, intervalMs: 60_000, fetcher }));

    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.pendingCount).toBe(3);

    await act(async () => {
      await result.current.checkNow();
    });
    expect(result.current.pendingCount).toBe(0);
  });

  it('clears stale feed posts on tab switch and advances sinceRef on createPost', async () => {
    window.localStorage.setItem('x_clone_user_id', viewer.id);
    window.history.pushState({}, '', '/home');

    const forYouPost = makePost('p-fy', 'For You only post', '2026-12-18T08:00:00.000Z');
    const createdPost = makePost('p-new', 'My modal post', '2026-12-18T09:00:00.000Z', {
      id: viewer.id,
      handle: viewer.handle,
      name: viewer.name,
      isAI: false,
    });
    const polledSince: string[] = [];
    let resolveFollowing!: (res: Response) => void;
    const followingPromise = new Promise<Response>((resolve) => {
      resolveFollowing = resolve;
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/auth/me') return jsonRes({ user: viewer });
      if (url.pathname === '/api/users/suggestions') return jsonRes({ users: [] });
      if (url.pathname === '/api/trends') return jsonRes({ trends: [], news: [] });
      if (url.pathname === '/api/notifications') return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.pathname === '/api/posts' && method === 'POST') {
        return jsonRes({ post: createdPost, aiPending: [] }, 201);
      }
      if (url.pathname === '/api/posts/feed') {
        const since = url.searchParams.get('since');
        if (since) {
          polledSince.push(since);
          return jsonRes({ posts: [], nextCursor: null, newCount: 0 });
        }
        if (url.searchParams.get('tab') === 'following') return followingPromise;
        return jsonRes({ posts: [forYouPost], nextCursor: null });
      }
      return jsonRes({}, 404);
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<App />);
    const main = await screen.findByRole('main');
    expect(await within(main).findByText('For You only post')).toBeTruthy();

    // Create post via AppShell compose modal (not Home inline composer)
    fireEvent.click(screen.getByRole('button', { name: /new post/i }));
    const dialog = screen.getByRole('dialog');
    const modalInput = within(dialog).getByRole('textbox');
    fireEvent.change(modalInput, { target: { value: 'My modal post', selectionStart: 13 } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /^post$/i }));
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000);
    });
    expect(polledSince[polledSince.length - 1]).toBe('2026-12-18T09:00:00.000Z');

    // Switch to Following — old For You post disappears immediately while loading
    fireEvent.click(within(main).getByRole('button', { name: /^following$/i }));
    expect(within(main).queryByText('For You only post')).toBeNull();

    await act(async () => {
      resolveFollowing(jsonRes({ posts: [], nextCursor: null }));
    });
    expect(await within(main).findByText('Your Following feed is quiet')).toBeTruthy();

    fireEvent.click(within(main).getByRole('button', { name: /browse for you/i }));
    expect(await within(main).findByText('For You only post')).toBeTruthy();
  });

  it('merges feed authors into @ autocomplete and inserts external tokens cleanly in StrictMode', async () => {
    const feedPost = makePost('p-1', 'hello', '2026-12-18T08:00:00.000Z', {
      id: 'u-friend',
      handle: 'alice_followed',
      name: 'Alice Followed',
      isAI: false,
    });
    const viewerPost = makePost('p-2', 'self', '2026-12-18T08:01:00.000Z', {
      id: viewer.id,
      handle: viewer.handle,
      name: viewer.name,
      isAI: false,
    });

    function Harness() {
      const { ingestPosts } = useFeed();
      return (
        <div>
          <button type="button" onClick={() => ingestPosts([feedPost, viewerPost])}>
            seed
          </button>
          <PostComposer
            authorName={viewer.name}
            authorHandle={viewer.handle}
            externalInsert={{ token: '@grok', seq: 1 }}
            onSubmit={vi.fn()}
          />
        </div>
      );
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonRes({ trends: [], news: [] }));

    render(
      <StrictMode>
        <AuthProvider>
          <FeedProvider>
            <Harness />
          </FeedProvider>
        </AuthProvider>
      </StrictMode>,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea.value).toBe('@grok ');

    fireEvent.click(screen.getByRole('button', { name: 'seed' }));
    fireEvent.change(textarea, { target: { value: '@ali', selectionStart: 4 } });
    expect(await screen.findByText('@alice_followed')).toBeTruthy();

    fireEvent.change(textarea, { target: { value: '@iitg', selectionStart: 5 } });
    expect(screen.queryByText('@iitg_dev')).toBeNull();
  });

  it('clears stale Explore search results immediately on typing or clearing', async () => {
    window.history.pushState({}, '', '/explore?q=first');
    const firstPost = makePost('p-1', 'First query result', '2026-12-18T08:00:00.000Z');
    const secondPost = makePost('p-2', 'Second query result', '2026-12-18T08:01:00.000Z');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      if (url.pathname === '/api/trends') return jsonRes({ trends: [], news: [] });
      if (url.pathname === '/api/search') {
        const q = url.searchParams.get('q');
        if (q === 'first') return jsonRes({ users: [], posts: [firstPost] });
        if (q === 'second') return jsonRes({ users: [], posts: [secondPost] });
        return jsonRes({ users: [], posts: [] });
      }
      return jsonRes({}, 404);
    });

    render(<App />);
    const main = await screen.findByRole('main');
    expect(await within(main).findByText('First query result')).toBeTruthy();

    const searchInput = within(main).getByRole('searchbox');
    fireEvent.change(searchInput, { target: { value: 'second' } });
    // Old result disappears immediately before debounce fires
    expect(within(main).queryByText('First query result')).toBeNull();
    expect(within(main).getByText('Searching…')).toBeTruthy();

    await waitFor(() => {
      expect(within(main).getByText('Second query result')).toBeTruthy();
    });

    fireEvent.change(searchInput, { target: { value: '' } });
    expect(within(main).queryByText('Second query result')).toBeNull();
    expect(within(main).getByText('Campus Notices')).toBeTruthy();
  });

  it('refreshes trends on hashtagged reply and on post delete', async () => {
    window.localStorage.setItem('x_clone_user_id', viewer.id);
    const parent = makePost('p-parent', 'Parent post', '2026-12-18T08:00:00.000Z');
    const plainReply: PostDTO = {
      ...makePost('p-r1', 'Plain reply', '2026-12-18T08:01:00.000Z'),
      parentPostId: parent.id,
      rootPostId: parent.id,
    };
    const tagReply: PostDTO = {
      ...makePost('p-r2', 'Reply #vitest', '2026-12-18T08:02:00.000Z'),
      parentPostId: parent.id,
      rootPostId: parent.id,
      hashtags: ['vitest'],
    };

    let trendsCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.toString(), 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/auth/me') return jsonRes({ user: viewer });
      if (url.pathname === '/api/users/suggestions') return jsonRes({ users: [] });
      if (url.pathname === '/api/notifications') return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.pathname === '/api/trends') {
        trendsCalls += 1;
        return jsonRes({ trends: [], news: [] });
      }
      if (url.pathname === `/api/posts/${parent.id}/reply` && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonRes({
          post: String(body.content).includes('#vitest') ? tagReply : plainReply,
          aiPending: [],
        }, 201);
      }
      if (url.pathname === `/api/posts/${tagReply.id}` && method === 'DELETE') {
        return jsonRes({ deletedId: tagReply.id, mode: 'hard' });
      }
      return jsonRes({}, 404);
    });

    const { result } = renderHook(() => ({ auth: useAuth(), feed: useFeed() }), {
      wrapper: ({ children }) => (
        <AuthProvider>
          <FeedProvider>{children}</FeedProvider>
        </AuthProvider>
      ),
    });

    await waitFor(() => {
      expect(result.current.auth.user?.id).toBe(viewer.id);
      expect(trendsCalls).toBe(1);
    });
    await act(async () => {
      await result.current.feed.replyToPost(parent.id, 'Plain reply');
    });
    expect(trendsCalls).toBe(1);

    await act(async () => {
      await result.current.feed.replyToPost(parent.id, 'Reply #vitest');
    });
    await waitFor(() => expect(trendsCalls).toBe(2));

    await act(async () => {
      await result.current.feed.deletePost(tagReply.id);
    });
    await waitFor(() => expect(trendsCalls).toBe(3));
  });
});
