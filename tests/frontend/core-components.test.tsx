// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PostDTO, UserDTO } from '@shared';
import { RichText } from '../../frontend/src/components/common/RichText';
import { ToastProvider } from '../../frontend/src/components/common/Toast';
import { AppShell } from '../../frontend/src/components/layout/AppShell';
import { PostCard } from '../../frontend/src/components/post/PostCard';
import { PostComposer } from '../../frontend/src/components/post/PostComposer';
import { StreamingReplyCard } from '../../frontend/src/components/post/StreamingReplyCard';
import { AuthProvider, useAuth } from '../../frontend/src/context/AuthContext';
import { FeedProvider, useFeed } from '../../frontend/src/context/FeedContext';
import { useKeyboardShortcuts } from '../../frontend/src/hooks/useKeyboardShortcuts';
import { MOCK_NEWS, MOCK_POSTS, MOCK_TRENDS } from '../../frontend/src/mocks/seedData';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function ShortcutHarness({
  handlers,
}: {
  handlers: Parameters<typeof useKeyboardShortcuts>[0];
}) {
  useKeyboardShortcuts(handlers);
  return (
    <div>
      <input aria-label="search-input" />
      <textarea aria-label="post-textarea" />
      <div aria-label="editable-box" contentEditable suppressContentEditableWarning>
        hello
      </div>
    </div>
  );
}

describe('Stage 1 Core Components', () => {
  it('blocks javascript: URLs and raw HTML injection in RichText', () => {
    const onMentionClick = vi.fn();
    const onHashtagClick = vi.fn();

    const { container } = render(
      <MemoryRouter>
        <RichText
          content="Click javascript:alert(1) or https://example.com <script>bad</script> with @grok and #iitg"
          onMentionClick={onMentionClick}
          onHashtagClick={onHashtagClick}
        />
      </MemoryRouter>,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.textContent).toContain('<script>bad</script>');

    const safeLink = screen.getByRole('link', { name: /https:\/\/example\.com/i });
    expect(safeLink.getAttribute('href')).toBe('https://example.com');
    expect(safeLink.getAttribute('rel')).toContain('noopener');

    fireEvent.click(screen.getByRole('button', { name: '@grok' }));
    expect(onMentionClick).toHaveBeenCalledWith('grok');

    fireEvent.click(screen.getByRole('button', { name: '#iitg' }));
    expect(onHashtagClick).toHaveBeenCalledWith('iitg');
  });

  it('enforces 280 char limit and opens @grok autocomplete in PostComposer', () => {
    const onSubmit = vi.fn();
    render(
      <MemoryRouter>
        <PostComposer onSubmit={onSubmit} />
      </MemoryRouter>,
    );

    const submitBtn = screen.getByRole('button', { name: /^post$/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '@gr', selectionStart: 3 } });
    expect(screen.getByText('@grok')).toBeTruthy();

    fireEvent.change(textarea, { target: { value: 'x'.repeat(281), selectionStart: 281 } });
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: 'Hello @grok', selectionStart: 11 } });
    expect(submitBtn.disabled).toBe(false);
    fireEvent.click(submitBtn);
    expect(onSubmit).toHaveBeenCalledWith('Hello @grok', 'general');
  });

  it('runs keyboard shortcuts outside inputs and ignores them inside INPUT, TEXTAREA, and contentEditable', () => {
    const onCompose = vi.fn();
    const onSearch = vi.fn();
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onLike = vi.fn();
    const onEscape = vi.fn();

    render(
      <ShortcutHarness
        handlers={{
          onCompose,
          onSearch,
          onNext,
          onPrev,
          onLike,
          onEscape,
        }}
      />,
    );

    fireEvent.keyDown(document.body, { key: 'n' });
    fireEvent.keyDown(document.body, { key: '/' });
    fireEvent.keyDown(document.body, { key: 'j' });
    fireEvent.keyDown(document.body, { key: 'k' });
    fireEvent.keyDown(document.body, { key: 'l' });
    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(onCompose).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onLike).toHaveBeenCalledTimes(1);
    expect(onEscape).toHaveBeenCalledTimes(1);

    const input = screen.getByLabelText('search-input');
    const textarea = screen.getByLabelText('post-textarea');
    const editable = screen.getByLabelText('editable-box');

    fireEvent.keyDown(input, { key: 'n' });
    fireEvent.keyDown(textarea, { key: 'j' });
    fireEvent.keyDown(editable, { key: 'l' });

    expect(onCompose).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onLike).toHaveBeenCalledTimes(1);
  });

  it('renders PostCard actions, 2-option Repost/Quote menu, GrokXRayPill, ConfirmModal, and tombstones', () => {
    const onRepost = vi.fn();
    const onQuote = vi.fn();
    const onDelete = vi.fn();
    const aiPost = MOCK_POSTS.find((p) => p.id === 'post-thread-10')!;
    const tombstonePost = MOCK_POSTS.find((p) => p.deleted)!;

    render(
      <MemoryRouter>
        <PostCard
          post={aiPost}
          onRepost={onRepost}
          onQuote={onQuote}
          onDelete={onDelete}
        />
        <PostCard post={tombstonePost} />
      </MemoryRouter>,
    );

    expect(screen.getByText('This post was deleted')).toBeTruthy();

    // Expand GrokXRayPill
    const xrayBtn = screen.getByRole('button', { name: /gemini\/gemini-2\.5-flash/i });
    fireEvent.click(xrayBtn);
    expect(screen.getByText(/Stickiness:/i)).toBeTruthy();

    // Open Repost/Quote popover and choose Quote
    fireEvent.click(screen.getByRole('button', { name: /repost \(/i }));
    fireEvent.click(screen.getByRole('button', { name: /^quote$/i }));
    expect(onQuote).toHaveBeenCalledWith(aiPost);

    // Trigger delete ConfirmModal and confirm
    fireEvent.click(screen.getByRole('button', { name: /delete post/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(onDelete).toHaveBeenCalledWith(aiPost.id);
  });

  it('renders FailedReplyCard retry button, StreamingReplyCard, and 3-column AppShell', async () => {
    const onRetryAI = vi.fn();
    const failedPost = MOCK_POSTS.find((p) => p.aiStatus === 'failed')!;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/trends')) {
          return new Response(JSON.stringify({ trends: MOCK_TRENDS, news: MOCK_NEWS }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <MemoryRouter>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <AppShell title="Home">
                <StreamingReplyCard
                  triggerTag="grok"
                  content="Routing stream chunk..."
                  meta={{
                    provider: 'groq',
                    model: 'llama-3.1-8b-instant',
                    category: 'quick_qa',
                    routingReason: 'Quick Q&A -> groq',
                    stickinessApplied: false,
                    cacheHit: false,
                    fallbackUsed: false,
                    contextTurns: 1,
                    siblingCount: 0,
                    checkpointMode: 'none',
                  }}
                />
                <PostCard post={failedPost} onRetryAI={onRetryAI} />
              </AppShell>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Campus Notices/i)).toBeTruthy();
    expect(screen.getByText(/Campus Trending/i)).toBeTruthy();
    expect(screen.getByText(/Routing stream chunk/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetryAI).toHaveBeenCalledWith(failedPost.id);
    vi.unstubAllGlobals();
  });

  it('omits bottom hairline border on tombstones when showThreadLine is true', () => {
    const tombstonePost = MOCK_POSTS.find((p) => p.deleted)!;
    const { container } = render(
      <MemoryRouter>
        <PostCard post={tombstonePost} showThreadLine />
      </MemoryRouter>,
    );

    const tombstoneRow = container.firstElementChild as HTMLElement;
    expect(tombstoneRow.className).not.toContain('border-b');
    expect(container.querySelector('.bg-\\[\\#CFD9DE\\]')).not.toBeNull();
  });

  it('supports AuthContext signup, completeOnboarding, updateProfile, and toggleFollow via REST API', async () => {
    const demoUser: UserDTO = {
      id: 'user-iitg-dev',
      username: 'iitg_dev',
      handle: 'iitg_dev',
      name: 'Aarav Mehta',
      bio: 'Distributed systems',
      onboarded: true,
      isAI: false,
      followersCount: 412,
      followingCount: 6,
      postsCount: 14,
      createdAt: new Date().toISOString(),
    };
    const newUser: UserDTO = {
      id: 'user-new-1',
      username: 'new_student',
      handle: 'new_student',
      name: 'new_student',
      bio: '',
      onboarded: false,
      isAI: false,
      followersCount: 0,
      followingCount: 0,
      postsCount: 0,
      createdAt: new Date().toISOString(),
    };
    const suggestionUser: UserDTO = {
      id: 'user-ai-gemini',
      username: 'gemini',
      handle: 'gemini',
      name: 'Gemini',
      bio: 'AI',
      onboarded: true,
      isAI: true,
      aiTag: 'gemini',
      followersCount: 9610,
      followingCount: 1,
      postsCount: 205,
      isFollowing: false,
      createdAt: new Date().toISOString(),
    };

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    let followed = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/auth/signup')) return jsonRes({ user: newUser }, 201);
      if (url.includes('/api/users/suggestions')) return jsonRes({ users: [suggestionUser] });
      if (url.endsWith('/api/users/onboarding')) {
        return jsonRes({
          user: {
            ...newUser,
            name: 'New Student',
            handle: 'new_student_99',
            bio: 'Testing onboarding',
            onboarded: true,
          },
        });
      }
      if (url.endsWith('/api/users/profile')) {
        return jsonRes({
          user: { ...newUser, name: 'Updated Student', bio: 'Updated bio', onboarded: true },
        });
      }
      if (url.endsWith('/api/auth/login')) return jsonRes({ user: demoUser });
      if (url.endsWith('/api/users/user-ai-gemini/follow')) {
        followed = !followed;
        return jsonRes({ following: followed, followersCount: followed ? 9611 : 9610 });
      }
      return jsonRes({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await result.current.signup('230101042', 'new_student', 'secret123');
    });
    expect(result.current.needsOnboarding).toBe(true);

    let onboardedUser;
    await act(async () => {
      onboardedUser = await result.current.completeOnboarding({
        name: 'New Student',
        handle: 'new_student_99',
        bio: 'Testing onboarding',
        followUserIds: ['user-ai-grok'],
      });
    });
    expect(onboardedUser).toMatchObject({
      name: 'New Student',
      handle: 'new_student_99',
      bio: 'Testing onboarding',
      onboarded: true,
    });
    expect(result.current.needsOnboarding).toBe(false);

    let updatedProfile;
    await act(async () => {
      updatedProfile = await result.current.updateProfile({
        name: 'Updated Student',
        bio: 'Updated bio',
      });
    });
    expect(updatedProfile).toMatchObject({
      name: 'Updated Student',
      bio: 'Updated bio',
    });

    await act(async () => {
      await result.current.loginDemo();
    });
    const initialFollowingCount = result.current.user!.followingCount;

    let followRes;
    await act(async () => {
      followRes = await result.current.toggleFollow('user-ai-gemini');
    });
    expect(followRes).toEqual({ following: true, followersCount: 9611 });
    expect(result.current.user!.followingCount).toBe(initialFollowingCount + 1);

    await act(async () => {
      followRes = await result.current.toggleFollow('user-ai-gemini');
    });
    expect(followRes).toEqual({ following: false, followersCount: 9610 });
    expect(result.current.user!.followingCount).toBe(initialFollowingCount);
  });

  it('supports FeedContext post creation, reply, interactions, and leaf vs tombstone deletion via REST API', async () => {
    const demoUser: UserDTO = {
      id: 'user-iitg-dev',
      username: 'iitg_dev',
      handle: 'iitg_dev',
      name: 'Aarav Mehta',
      bio: '',
      onboarded: true,
      isAI: false,
      followersCount: 10,
      followingCount: 2,
      postsCount: 1,
      createdAt: new Date().toISOString(),
    };
    const rootPost: PostDTO = {
      id: 'post-new-1',
      author: { id: demoUser.id, handle: demoUser.handle, name: demoUser.name, isAI: false },
      content: 'Testing FeedContext #vitest',
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      channel: 'general',
      hashtags: ['vitest'],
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
    const replyPost: PostDTO = {
      ...rootPost,
      id: 'post-reply-1',
      content: 'Child reply',
      parentPostId: rootPost.id,
      rootPostId: rootPost.id,
      hashtags: [],
    };

    const jsonRes = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/auth/login')) return jsonRes({ user: demoUser });
      if (url.includes('/api/users/suggestions')) return jsonRes({ users: [] });
      if (url.includes('/api/trends')) return jsonRes({ trends: [], news: [] });
      if (url.endsWith('/api/notifications')) return jsonRes({ notifications: [], unreadCount: 0 });
      if (url.endsWith('/api/posts') && method === 'POST') {
        return jsonRes({ post: rootPost, aiPending: [] }, 201);
      }
      if (url.endsWith(`/api/posts/${rootPost.id}/like`)) return jsonRes({ liked: true, likesCount: 1 });
      if (url.endsWith(`/api/posts/${rootPost.id}/repost`)) return jsonRes({ reposted: true, repostsCount: 1 });
      if (url.endsWith(`/api/posts/${rootPost.id}/bookmark`)) return jsonRes({ bookmarked: true, bookmarksCount: 1 });
      if (url.endsWith(`/api/posts/${rootPost.id}/reply`)) return jsonRes({ post: replyPost, aiPending: [] }, 201);
      if (url.endsWith(`/api/posts/${rootPost.id}`) && method === 'DELETE') {
        return jsonRes({ deletedId: rootPost.id, mode: 'tombstone' });
      }
      if (url.endsWith(`/api/posts/${replyPost.id}`) && method === 'DELETE') {
        return jsonRes({ deletedId: replyPost.id, mode: 'hard' });
      }
      return jsonRes({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
    });

    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider>
        <FeedProvider>{children}</FeedProvider>
      </AuthProvider>
    );

    const { result } = renderHook(
      () => ({ auth: useAuth(), feed: useFeed() }),
      { wrapper },
    );

    await act(async () => {
      await result.current.auth.loginDemo();
    });

    let rootPostId = '';
    await act(async () => {
      const created = await result.current.feed.createPost('Testing FeedContext #vitest');
      rootPostId = created.post.id;
    });

    await act(async () => {
      await result.current.feed.toggleLike(rootPostId);
      await result.current.feed.toggleRepost(rootPostId);
      await result.current.feed.toggleBookmark(rootPostId);
    });

    const updated = result.current.feed.postsById[rootPostId]!;
    expect(updated.likedByMe).toBe(true);
    expect(updated.repostedByMe).toBe(true);
    expect(updated.bookmarkedByMe).toBe(true);

    let replyId = '';
    await act(async () => {
      const reply = await result.current.feed.replyToPost(rootPostId, 'Child reply');
      replyId = reply.post.id;
    });

    let deleteRootRes;
    await act(async () => {
      deleteRootRes = await result.current.feed.deletePost(rootPostId);
    });
    expect(deleteRootRes).toEqual({ deletedId: rootPostId, mode: 'tombstone' });
    expect(result.current.feed.postsById[rootPostId].deleted).toBe(true);

    let deleteLeafRes;
    await act(async () => {
      deleteLeafRes = await result.current.feed.deletePost(replyId);
    });
    expect(deleteLeafRes).toEqual({ deletedId: replyId, mode: 'hard' });
    expect(result.current.feed.postsById[replyId]).toBeUndefined();
  });

  it('shows sign-in error toast and redirects to /auth when guest tries to compose in AppShell', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ trends: [], news: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    render(
      <MemoryRouter initialEntries={['/explore']}>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <Routes>
                <Route
                  path="/explore"
                  element={
                    <AppShell title="Explore">
                      <div>Feed content</div>
                    </AppShell>
                  }
                />
                <Route path="/auth" element={<div>Auth Redirect Target</div>} />
              </Routes>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /new post/i }));
    expect(await screen.findByText(/please sign in to post/i)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Auth Redirect Target')).toBeTruthy();
  });
});
