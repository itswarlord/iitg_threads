// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { NotificationDTO, PostDTO, UserDTO } from '@shared';
import App from '../../frontend/src/App';
import {
  MOCK_NEWS,
  MOCK_NOTIFICATIONS,
  MOCK_POSTS,
  MOCK_TELEMETRY,
  MOCK_TRENDS,
  MOCK_USERS,
} from '../../frontend/src/mocks/seedData';

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setupMockApi() {
  const users: UserDTO[] = MOCK_USERS.map((u) =>
    u.handle === 'iitg_dev'
      ? {
          ...u,
          rollNumber: '230101042',
          flair: { branch: 'CSE', hostel: 'Kapili', yearLabel: '3rd Year' },
        }
      : { ...u },
  );
  const posts: PostDTO[] = MOCK_POSTS.map((p) => ({
    ...p,
    channel: p.channel ?? 'general',
    author: p.author ? { ...p.author } : null,
    repostOf: p.repostOf ? { ...p.repostOf } : null,
  }));
  const notifications: NotificationDTO[] = MOCK_NOTIFICATIONS.map((n) => ({ ...n }));

  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input.toString();
    const url = new URL(rawUrl, 'http://localhost');
    const path = url.pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const viewerId = headers.get('x-user-id');
    const viewer = users.find((u) => u.id === viewerId) ?? null;
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {};

    if (path.startsWith('/api/auth/roll/') && method === 'GET') {
      const roll = decodeURIComponent(path.replace('/api/auth/roll/', '')).toUpperCase();
      if (roll === '230101042') {
        return jsonRes({
          rollNumber: roll,
          name: 'Rohan Sharma',
          hostel: 'Kapili',
          branch: 'CSE',
          yearLabel: '3rd Year',
          matched: true,
        });
      }
      return jsonRes({
        rollNumber: roll,
        name: `Student ${roll.slice(-3)}`,
        hostel: 'Lohit',
        branch: 'ECE',
        yearLabel: '2nd Year',
        matched: false,
      });
    }

    if (path === '/api/auth/login' && method === 'POST') {
      const ident = String(body.username ?? '').trim().toLowerCase().replace(/^@/, '');
      const matched = users.find(
        (u) => !u.isAI && (u.username.toLowerCase() === ident || u.handle.toLowerCase() === ident),
      );
      if (!matched || body.password !== 'password123') {
        return jsonRes({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password' } }, 401);
      }
      return jsonRes({ user: matched });
    }

    if (path === '/api/auth/signup' && method === 'POST') {
      const roll = String(body.rollNumber ?? '').toUpperCase();
      const created: UserDTO = {
        id: `user-${users.length + 1}`,
        username: String(body.username).toLowerCase(),
        handle: String(body.username).toLowerCase(),
        name: roll === '230101042' ? 'Rohan Sharma' : String(body.username),
        bio: '',
        rollNumber: roll,
        flair:
          roll === '230101042'
            ? { hostel: 'Kapili', branch: 'CSE', yearLabel: '3rd Year' }
            : { hostel: 'Lohit', branch: 'ECE', yearLabel: '2nd Year' },
        onboarded: false,
        isAI: false,
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        isFollowing: false,
        createdAt: new Date().toISOString(),
      };
      users.push(created);
      return jsonRes({ user: created }, 201);
    }

    if (path === '/api/auth/me' && method === 'GET') {
      if (!viewer) {
        return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401);
      }
      return jsonRes({ user: viewer });
    }

    if (path === '/api/users/onboarding' && method === 'PUT') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      viewer.name = body.name;
      viewer.handle = body.handle;
      viewer.bio = body.bio ?? '';
      viewer.flair = {
        hostel: body.hostel || undefined,
        branch: body.branch || undefined,
        yearLabel: body.yearLabel || undefined,
      };
      viewer.onboarded = true;
      return jsonRes({ user: { ...viewer } });
    }

    if (path === '/api/users/suggestions' && method === 'GET') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      const limit = Number(url.searchParams.get('limit') ?? '5');
      return jsonRes({
        users: users.filter((u) => u.id !== viewer.id && !u.isFollowing).slice(0, limit),
      });
    }

    if (path === '/api/users/profile' && method === 'PUT') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      if (body.name !== undefined) viewer.name = body.name;
      if (body.bio !== undefined) viewer.bio = body.bio;
      if (body.hostel !== undefined || body.branch !== undefined || body.yearLabel !== undefined) {
        viewer.flair = {
          ...(viewer.flair ?? {}),
          ...(body.hostel !== undefined ? { hostel: body.hostel || undefined } : {}),
          ...(body.branch !== undefined ? { branch: body.branch || undefined } : {}),
          ...(body.yearLabel !== undefined ? { yearLabel: body.yearLabel || undefined } : {}),
        };
      }
      return jsonRes({ user: { ...viewer } });
    }

    if (path.startsWith('/api/users/') && path.endsWith('/follow') && method === 'POST') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      const targetId = path.split('/')[3];
      const target = users.find((u) => u.id === targetId);
      if (!target) return jsonRes({ error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
      target.isFollowing = !target.isFollowing;
      target.followersCount += target.isFollowing ? 1 : -1;
      return jsonRes({ following: target.isFollowing, followersCount: target.followersCount });
    }

    if (path.startsWith('/api/users/') && method === 'GET') {
      const handle = decodeURIComponent(path.replace('/api/users/', '')).toLowerCase();
      const target = users.find((u) => u.handle.toLowerCase() === handle);
      if (!target) return jsonRes({ error: { code: 'NOT_FOUND', message: 'User not found' } }, 404);
      const tab = url.searchParams.get('tab') ?? (target.isAI ? 'replies' : 'posts');
      const tabPosts = posts.filter((p) => {
        if (p.deleted || p.aiStatus === 'failed') return false;
        if (tab === 'likes') return p.likedByMe;
        if (p.author?.handle.toLowerCase() !== handle) return false;
        return tab === 'posts' ? p.parentPostId === null : p.parentPostId !== null;
      });
      const publicTarget = { ...target };
      if (!viewer || viewer.id !== target.id) {
        delete publicTarget.rollNumber;
      }
      return jsonRes({ user: publicTarget, posts: tabPosts, tab });
    }

    if (path === '/api/posts/feed' && method === 'GET') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      if (url.searchParams.get('since')) {
        return jsonRes({ posts: [], nextCursor: null, newCount: 0 });
      }
      const tab = url.searchParams.get('tab') ?? 'foryou';
      const channel = url.searchParams.get('channel') ?? 'all';
      const rootPosts = posts.filter(
        (p) =>
          p.parentPostId === null &&
          !p.deleted &&
          p.aiStatus !== 'failed' &&
          (channel === 'all' || (p.channel ?? 'general') === channel),
      );
      const filtered =
        tab === 'following'
          ? rootPosts.filter((p) => {
              const authorUser = users.find((u) => u.handle === p.author?.handle);
              return p.author?.id === viewer.id || authorUser?.isFollowing;
            })
          : rootPosts;
      return jsonRes({ posts: filtered, nextCursor: null });
    }

    if (path === '/api/posts' && method === 'POST') {
      if (!viewer) return jsonRes({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, 401);
      const quoted = body.repostOfId ? posts.find((p) => p.id === body.repostOfId) ?? null : null;
      const created: PostDTO = {
        id: `post-created-${posts.length + 1}`,
        author: { id: viewer.id, handle: viewer.handle, name: viewer.name, isAI: false },
        content: body.content,
        deleted: false,
        parentPostId: null,
        rootPostId: null,
        repostOf: quoted,
        channel: body.channel ?? 'general',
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
        createdAt: new Date().toISOString(),
      };
      posts.unshift(created);
      return jsonRes({ post: created, aiPending: [] }, 201);
    }

    if (path.match(/^\/api\/posts\/[^/]+\/bookmark$/) && method === 'POST') {
      const postId = path.split('/')[3];
      const target = posts.find((p) => p.id === postId);
      if (!target) return jsonRes({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
      target.bookmarkedByMe = !target.bookmarkedByMe;
      target.bookmarksCount += target.bookmarkedByMe ? 1 : -1;
      return jsonRes({ bookmarked: target.bookmarkedByMe, bookmarksCount: target.bookmarksCount });
    }

    if (path.match(/^\/api\/posts\/[^/]+\/retry-ai$/) && method === 'POST') {
      const postId = path.split('/')[3];
      return jsonRes(
        {
          aiPending: {
            pendingId: `pending-${postId}`,
            targetPostId: postId,
            triggerTag: 'grok',
            retryOfPostId: postId,
          },
        },
        202,
      );
    }

    if (path.match(/^\/api\/posts\/[^/]+$/) && method === 'GET') {
      const postId = path.split('/')[3];
      const focal = posts.find((p) => p.id === postId);
      if (!focal) return jsonRes({ error: { code: 'NOT_FOUND', message: 'Post not found' } }, 404);
      const ancestors: PostDTO[] = [];
      let cur = focal.parentPostId;
      while (cur) {
        const parent = posts.find((p) => p.id === cur);
        if (!parent) break;
        ancestors.unshift(parent);
        cur = parent.parentPostId;
      }
      const replies = posts.filter((p) => p.parentPostId === focal.id);
      return jsonRes({ post: focal, ancestors, replies });
    }

    if (path === '/api/bookmarks' && method === 'GET') {
      return jsonRes({
        posts: posts.filter((p) => !p.deleted && p.aiStatus !== 'failed' && p.bookmarkedByMe),
      });
    }

    if (path === '/api/search' && method === 'GET') {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
      const type = url.searchParams.get('type') ?? 'all';
      const channel = url.searchParams.get('channel') ?? 'all';
      const qTag = q.startsWith('#') ? q.slice(1) : q;
      return jsonRes({
        users:
          type === 'posts' || !q
            ? []
            : users.filter(
                (u) => u.handle.toLowerCase().includes(q) || u.name.toLowerCase().includes(q),
              ),
        posts:
          type === 'users'
            ? []
            : posts.filter(
                (p) =>
                  !p.deleted &&
                  p.aiStatus !== 'failed' &&
                  (channel === 'all' || (p.channel ?? 'general') === channel) &&
                  (!q || p.content.toLowerCase().includes(q) || p.hashtags.includes(qTag)),
              ),
      });
    }

    if (path === '/api/trends' && method === 'GET') {
      return jsonRes({ trends: MOCK_TRENDS, news: MOCK_NEWS });
    }

    if (path === '/api/notifications' && method === 'GET') {
      return jsonRes({
        notifications,
        unreadCount: notifications.filter((n) => !n.read).length,
      });
    }

    if (path === '/api/notifications/read' && method === 'POST') {
      const ids: string[] | undefined = body.ids;
      for (const n of notifications) {
        if (!ids || ids.length === 0 || ids.includes(n.id)) {
          n.read = true;
        }
      }
      return jsonRes({ unreadCount: notifications.filter((n) => !n.read).length });
    }

    if (path === '/api/grok/telemetry' && method === 'GET') {
      return jsonRes(MOCK_TELEMETRY);
    }

    if (path === '/api/grok/test-route' && method === 'POST') {
      const content = String(body.content ?? '');
      const isCoding = /TypeError|```/.test(content);
      return jsonRes({
        decision: isCoding
          ? {
              category: 'coding',
              primaryProvider: 'gemini',
              groqTier: null,
              fallbackChain: ['gemini', 'openrouter', 'groq'],
              stickinessApplied: false,
              routingReason: 'coding cues (+6) -> gemini',
              scores: { coding: 6, reasoning: 0, quick_qa: 0, creative: 0, general: 0 },
            }
          : {
              category: 'quick_qa',
              primaryProvider: 'groq',
              groqTier: 'fast',
              fallbackChain: ['groq', 'gemini', 'openrouter'],
              stickinessApplied: false,
              routingReason: 'quick Q&A (+6) -> groq (fast)',
              scores: { coding: 0, reasoning: 0, quick_qa: 6, creative: 0, general: 0 },
            },
      });
    }

    return jsonRes({ error: { code: 'NOT_FOUND', message: `Unhandled ${method} ${path}` } }, 404);
  });
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
  vi.restoreAllMocks();
});

function signInDemoAt(path: string) {
  window.localStorage.setItem('x_clone_user_id', 'user-iitg-dev');
  window.history.pushState({}, '', path);
  return render(<App />);
}

describe('Stage 2+3 Wired Screens & Routing', () => {
  it('fills demo credentials on Auth, toggles Sign Up/Log In, and logs into Home via REST API', async () => {
    setupMockApi();
    window.history.pushState({}, '', '/auth');
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /sign up/i }));
    expect(screen.getByRole('button', { name: /create account/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /fill demo account/i }));
    expect((screen.getByPlaceholderText(/username/i) as HTMLInputElement).value).toBe('iitg_dev');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^log in$/i }));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/home');
    });
    expect(await screen.findByRole('button', { name: /for you/i })).toBeTruthy();
    expect(window.localStorage.getItem('x_clone_user_id')).toBe('user-iitg-dev');
  });

  it('gates un-onboarded users to Onboarding and completes setup into Home', async () => {
    setupMockApi();
    window.history.pushState({}, '', '/auth');
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /sign up/i }));
    fireEvent.click(screen.getByRole('button', { name: '230101042' }));
    expect(await screen.findByText('Rohan Sharma')).toBeTruthy();
    expect(screen.getByText('Directory match')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText(/user id/i), {
      target: { value: 'fresh_coder' },
    });
    fireEvent.change(screen.getByPlaceholderText(/password/i), {
      target: { value: 'secret123' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create account/i }));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/onboarding');
    });
    expect(screen.getByText('230101042')).toBeTruthy();
    expect(screen.getByText(/only visible to you/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/display name/i), {
      target: { value: 'Fresh Coder' },
    });
    fireEvent.change(screen.getByLabelText(/handle/i), {
      target: { value: 'grok' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /finish setup/i }));
    });
    expect(screen.getByRole('alert').textContent).toMatch(/reserved/i);

    fireEvent.change(screen.getByLabelText(/handle/i), {
      target: { value: 'fresh_coder_1' },
    });
    fireEvent.change(screen.getByLabelText(/bio/i), {
      target: { value: 'Testing Stage 2 onboarding' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /finish setup/i }));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/home');
    });
  });

  it('switches Home tabs (For You / Following), filters by channel, and submits a Quote post via modal', async () => {
    const fetchSpy = setupMockApi();
    signInDemoAt('/home');
    const main = await screen.findByRole('main');

    await waitFor(() => {
      expect(within(main).getAllByRole('button', { name: /repost \(/i }).length).toBeGreaterThan(0);
    });

    const channelGroup = within(main).getByRole('group', { name: /filter feed by channel/i });
    fireEvent.click(within(channelGroup).getByRole('button', { name: /^academics$/i }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) =>
          (typeof url === 'string' ? url : url.toString()).includes('channel=academics'),
        ),
      ).toBe(true);
    });
    fireEvent.click(within(channelGroup).getByRole('button', { name: /^all$/i }));

    const followingTab = within(main).getByRole('button', { name: /^following$/i });
    fireEvent.click(followingTab);
    expect(await within(main).findByText(/monsoon 2026 grades/i)).toBeTruthy();

    const forYouTab = within(main).getByRole('button', { name: /^for you$/i });
    fireEvent.click(forYouTab);

    const repostButtons = await within(main).findAllByRole('button', { name: /repost \(/i });
    fireEvent.click(repostButtons[0]);
    fireEvent.click(within(main).getByRole('button', { name: /^quote$/i }));

    const dialog = screen.getByRole('dialog', { name: /quote post/i });
    const quoteInput = within(dialog).getByPlaceholderText(/add a comment/i);
    fireEvent.change(quoteInput, {
      target: { value: 'Great benchmark breakdown!', selectionStart: 26 },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /^post$/i }));
    });

    expect(await within(main).findByText('Great benchmark breakdown!')).toBeTruthy();
  });

  it('renders PostDetail thread lines, tombstones, Ask another model pills, X-Ray pill, and Retry AI', async () => {
    const fetchSpy = setupMockApi();
    const { unmount } = signInDemoAt('/post/post-thread-10');
    const main = await screen.findByRole('main');

    expect(await within(main).findByText('This post was deleted')).toBeTruthy();
    expect(main.querySelector('.bg-\\[\\#CFD9DE\\]')).not.toBeNull();
    expect(
      within(main).getAllByText((_, el) => el?.textContent?.includes('Replying to @') ?? false).length,
    ).toBeGreaterThan(0);

    const geminiPill = screen.getByRole('button', { name: /@gemini/i });
    fireEvent.click(geminiPill);
    const replyBox = screen.getByPlaceholderText(/post your reply/i) as HTMLTextAreaElement;
    expect(replyBox.value).toContain('@gemini');

    const xrayBtn = screen.getByRole('button', { name: /gemini\/gemini-2\.5-flash.*reasoning/i });
    fireEvent.click(xrayBtn);
    expect(screen.getByText(/Stickiness:/i)).toBeTruthy();

    unmount();

    signInDemoAt('/post/post-thread-1');
    const retryBtn = await screen.findByRole('button', { name: /^retry$/i });
    await act(async () => {
      fireEvent.click(retryBtn);
    });
    expect(
      fetchSpy.mock.calls.some(([url, init]) => {
        const u = typeof url === 'string' ? url : url.toString();
        return u.includes('/api/posts/post-thread-failed/retry-ai') && init?.method === 'POST';
      }),
    ).toBe(true);
  });

  it('filters Explore search across All / Users / Posts, browses channels with blank query, and responds to clickable #hashtags', async () => {
    const fetchSpy = setupMockApi();
    signInDemoAt('/explore');

    expect(await screen.findByText(/campus notices/i)).toBeTruthy();
    expect(screen.getByText(/campus trending/i)).toBeTruthy();

    const channelGroup = screen.getByRole('group', { name: /filter search by channel/i });
    fireEvent.click(within(channelGroup).getByRole('button', { name: /^academics$/i }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(([url]) => {
          const u = typeof url === 'string' ? url : url.toString();
          return u.includes('/api/search?') && u.includes('channel=academics') && !u.includes('q=');
        }),
      ).toBe(true);
    });
    fireEvent.click(within(channelGroup).getByRole('button', { name: /^all$/i }));

    const winterTrendBtn = await screen.findByRole('button', { name: /#winter2027/i });
    fireEvent.click(winterTrendBtn);

    await waitFor(() => {
      expect(screen.getAllByText(/academic erp/i).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getByRole('button', { name: /^users$/i }));
    const searchInput = screen.getByPlaceholderText(/search posts, #hashtags, or @users/i);
    fireEvent.change(searchInput, { target: { value: 'grok' } });

    expect(
      await screen.findByText(
        'Auto-routing AI on IITG Threads. Tag @grok to route across Gemini, Groq & OpenRouter.',
      ),
    ).toBeTruthy();
  });

  it('marks Notifications as read and removes unbookmarked items on Bookmarks', async () => {
    setupMockApi();
    const { unmount } = signInDemoAt('/notifications');

    const markAllBtn = (await screen.findByRole('button', {
      name: /mark all read/i,
    })) as HTMLButtonElement;
    await waitFor(() => expect(markAllBtn.disabled).toBe(false));

    await act(async () => {
      fireEvent.click(markAllBtn);
    });
    await waitFor(() => expect(markAllBtn.disabled).toBe(true));

    unmount();

    signInDemoAt('/bookmarks');
    const bookmarkButtons = await screen.findAllByRole('button', { name: /bookmark \(/i });
    const initialCount = bookmarkButtons.length;
    expect(initialCount).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(bookmarkButtons[0]);
    });
    await waitFor(() => {
      expect(screen.queryAllByRole('button', { name: /bookmark \(/i }).length).toBe(
        initialCount - 1,
      );
    });
  });

  it('renders human Profile with Edit Profile modal & tabs, plus AI profile (@grok)', async () => {
    const fetchSpy = setupMockApi();
    const { unmount } = signInDemoAt('/profile/iitg_dev');
    const main = await screen.findByRole('main');

    await waitFor(() => {
      expect(within(main).getAllByText('Aarav Sharma').length).toBeGreaterThan(0);
    });
    expect(within(main).getByText('230101042')).toBeTruthy();
    expect(within(main).getByText(/only visible to you/i)).toBeTruthy();
    expect(within(main).getAllByText('CSE').length).toBeGreaterThan(0);
    expect(within(main).getAllByText('Kapili').length).toBeGreaterThan(0);
    expect(within(main).getAllByText('3rd Year').length).toBeGreaterThan(0);

    fireEvent.click(within(main).getByRole('button', { name: /edit profile/i }));

    expect(screen.getByLabelText(/^hostel$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^branch$/i)).toBeTruthy();
    expect(screen.getByLabelText(/^year$/i)).toBeTruthy();

    const nameInput = screen.getByLabelText(/^name$/i);
    fireEvent.change(nameInput, { target: { value: 'Aarav S.' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    });
    expect((await within(main).findAllByText('Aarav S.')).length).toBeGreaterThan(0);

    fireEvent.click(within(main).getByRole('button', { name: /^replies$/i }));
    expect(await within(main).findByText(/auth errors too/i)).toBeTruthy();

    fireEvent.click(within(main).getByRole('button', { name: /^likes$/i }));
    await waitFor(() => {
      expect(within(main).getAllByRole('article').length).toBeGreaterThan(0);
    });

    unmount();

    const { unmount: unmountPulse } = signInDemoAt('/profile/campus_pulse');
    const pulseMain = await screen.findByRole('main');
    expect((await within(pulseMain).findAllByText('Campus Pulse')).length).toBeGreaterThan(0);
    expect(within(pulseMain).getAllByLabelText('Verified campus account').length).toBeGreaterThan(0);
    expect(within(pulseMain).queryByText(/only visible to you/i)).toBeNull();

    unmountPulse();

    fetchSpy.mockClear();
    signInDemoAt('/profile/grok');
    const grokMain = await screen.findByRole('main');
    expect((await within(grokMain).findAllByText('Grok')).length).toBeGreaterThan(0);
    expect(await within(grokMain).findByText(/auto-routing ai on iitg threads/i)).toBeTruthy();
    expect(within(grokMain).queryByText(/only visible to you/i)).toBeNull();
    // AI profiles default to Replies tab in a single request rather than refetching
    expect(await within(grokMain).findByText(/single-probe lock key/i)).toBeTruthy();
    expect(within(grokMain).queryByText(/no posts yet/i)).toBeNull();
    const grokProfileCalls = fetchSpy.mock.calls
      .map(([input]) => (typeof input === 'string' ? input : input.toString()))
      .filter((u) => u.includes('/api/users/grok'));
    expect(grokProfileCalls).toEqual(['/api/users/grok']);

    // Manual click on Posts still works
    fireEvent.click(within(grokMain).getByRole('button', { name: /^posts$/i }));
    expect(await within(grokMain).findByText(/no posts yet/i)).toBeTruthy();
  });

  it('increments focal repliesCount by +2 when two parallel AI replies finish in the same tick', async () => {
    const baseFetch = setupMockApi();
    const focal = MOCK_POSTS.find((p) => p.id === 'post-thread-1')!;
    const initialReplies = focal.repliesCount;

    let releaseBoth!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    const encoder = new TextEncoder();
    const makeStreamRes = (replyId: string, content: string) => {
      const donePost: PostDTO = {
        ...focal,
        id: replyId,
        author: MOCK_USERS.find((u) => u.handle === 'grok')!,
        content,
        parentPostId: focal.id,
        rootPostId: focal.id,
        repliesCount: 0,
        likesCount: 0,
        repostsCount: 0,
        bookmarksCount: 0,
        createdAt: new Date().toISOString(),
      };
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          void gate.then(() => {
            controller.enqueue(
              encoder.encode(`event: done\ndata: ${JSON.stringify({ post: donePost })}\n\n`),
            );
            controller.close();
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    };

    const origImpl = baseFetch.getMockImplementation()!;
    baseFetch.mockImplementation(async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input.toString();
      if (rawUrl.includes('/api/posts/pend-1/stream')) {
        return makeStreamRes('ai-reply-1', 'Parallel reply one');
      }
      if (rawUrl.includes('/api/posts/pend-2/stream')) {
        return makeStreamRes('ai-reply-2', 'Parallel reply two');
      }
      return origImpl(input, init);
    });

    window.localStorage.setItem('x_clone_user_id', 'user-iitg-dev');
    window.history.pushState(
      {
        usr: {
          aiPending: [
            { pendingId: 'pend-1', targetPostId: focal.id, triggerTag: 'grok' },
            { pendingId: 'pend-2', targetPostId: focal.id, triggerTag: 'gemini' },
          ],
        },
      },
      '',
      `/post/${focal.id}`,
    );
    render(<App />);

    const main = await screen.findByRole('main');
    await waitFor(() => {
      expect(within(main).getByRole('button', { name: `Reply (${initialReplies})` })).toBeTruthy();
    });

    // Wait for both SSE fetch requests to be initiated, then resolve both in the same tick.
    await waitFor(() => {
      const streamCalls = baseFetch.mock.calls.filter(([url]) =>
        (typeof url === 'string' ? url : url.toString()).includes('/stream'),
      );
      expect(streamCalls.length).toBe(2);
    });

    await act(async () => {
      releaseBoth();
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(await within(main).findByText('Parallel reply one')).toBeTruthy();
    expect(await within(main).findByText('Parallel reply two')).toBeTruthy();
    const repliesLabel = within(main).getByText(/^Replies$/i).parentElement!;
    expect(repliesLabel.textContent).toContain(`${initialReplies + 2}`);
  });

  it('renders Grok Command Center health, aggregates, recent decisions, refresh, and live Test Router', async () => {
    const fetchSpy = setupMockApi();
    signInDemoAt('/grok');

    expect(await screen.findByText('HALF_OPEN')).toBeTruthy();
    expect(screen.getByText(/12s cooldown/i)).toBeTruthy();
    expect(screen.getByText('14,820')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /refresh telemetry/i }));
    });
    const telemetryCalls = fetchSpy.mock.calls.filter(([url]) =>
      (typeof url === 'string' ? url : url.toString()).includes('/api/grok/telemetry'),
    );
    expect(telemetryCalls.length).toBeGreaterThanOrEqual(2);

    const promptInput = screen.getByPlaceholderText(/enter a prompt to preview/i);
    fireEvent.change(promptInput, {
      target: { value: 'Fix TypeError in async function ```const x = 1```' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /test route/i }));
    });

    expect(await screen.findByText(/primary:\s*gemini/i)).toBeTruthy();
    expect(screen.getByText(/category:\s*coding/i)).toBeTruthy();

    fireEvent.change(promptInput, {
      target: { value: 'What is the capital of Japan?' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /test route/i }));
    });
    expect(await screen.findByText(/primary:\s*groq/i)).toBeTruthy();
  });
});
