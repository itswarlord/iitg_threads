// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type {
  PostDTO,
  ProviderId,
  ThreadContextScanDTO,
  UserContextMRIDTO,
  UserDTO,
} from '@shared';
import { USER_ID_STORAGE_KEY } from '../../frontend/src/api/client';
import { ToastProvider } from '../../frontend/src/components/common/Toast';
import { GrokXRayPill } from '../../frontend/src/components/post/GrokXRayPill';
import { PostCard } from '../../frontend/src/components/post/PostCard';
import { ThreadMRIBar } from '../../frontend/src/components/post/ThreadMRIBar';
import { AlgorithmMRITab } from '../../frontend/src/components/profile/AlgorithmMRITab';
import { AuthProvider } from '../../frontend/src/context/AuthContext';
import { FeedProvider } from '../../frontend/src/context/FeedContext';
import Explore from '../../frontend/src/pages/Explore';
import Profile from '../../frontend/src/pages/Profile';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

const OWNER_USER: UserDTO = {
  id: 'u1',
  handle: 'gotham',
  username: 'gotham',
  name: 'Gotham',
  bio: 'CSE student',
  isAI: false,
  onboarded: true,
  rollNumber: '230101042',
  followersCount: 10,
  followingCount: 5,
  postsCount: 2,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const OTHER_USER: UserDTO = {
  ...OWNER_USER,
  id: 'u2',
  handle: 'arjun',
  username: 'arjun',
  name: 'Arjun',
  rollNumber: undefined,
};

const AI_USER: UserDTO = {
  ...OWNER_USER,
  id: 'ai1',
  handle: 'grok',
  username: 'grok',
  name: 'Grok',
  isAI: true,
  aiTag: 'grok',
  rollNumber: undefined,
};

function makeMRI(overrides: Partial<UserContextMRIDTO> = {}): UserContextMRIDTO {
  return {
    settings: {
      personalizeFeed: true,
      personalizeAI: true,
      mutedKeys: [],
    },
    tier1: {
      source: 'redis',
      windowSize: 20,
      events: [
        {
          id: 'ev1',
          type: 'like',
          weight: 2,
          channel: 'academics',
          targetHandle: 'grok',
          hashtags: ['dsa'],
          createdAt: '2026-12-23T08:00:00.000Z',
        },
      ],
      staticFlair: { branch: 'CSE', hostel: 'Kameng' },
      bio: 'CSE student',
    },
    tier2: {
      topChannels: [{ key: 'academics', label: 'Academics', score: 8.5 }],
      topHashtags: [{ key: 'dsa', label: '#dsa', score: 6.0 }],
      topAuthors: [{ userId: 'u2', handle: 'arjun', score: 4.0 }],
      aiCategories: [{ key: 'coding', label: 'Coding', score: 5.5 }],
      profileMarkdown:
        '# Campus Profile\n- **Focus**: `CSE` & [Docs](https://example.com) and [Bad](javascript:alert(1))\n<script>xss</script>',
      dossierMode: 'llm',
      dossierUpdatedAt: '2026-12-23T08:00:00.000Z',
      signalsUpdatedAt: '2026-12-23T08:00:00.000Z',
      usedPrior: false,
    },
    tier3: {
      nodes: [
        { id: 'user:u1', type: 'user', label: 'You', weight: 10 },
        { id: 'channel:academics', type: 'channel', label: 'Academics', weight: 8.5 },
        { id: 'tag:dsa', type: 'tag', label: '#dsa', weight: 6.0 },
      ],
      edges: [
        {
          src: 'user:u1',
          dst: 'channel:academics',
          edgeType: 'engages_channel',
          weight: 8.5,
          evidenceCount: 4,
        },
        {
          src: 'user:u1',
          dst: 'tag:dsa',
          edgeType: 'engages_tag',
          weight: 6.0,
          evidenceCount: 3,
        },
      ],
    },
    rankingDiff: [
      {
        postId: 'p1',
        preview: 'Dynamic programming tips',
        channel: 'academics',
        authorHandle: 'arjun',
        globalRank: 8,
        personalizedRank: 2,
        delta: 6,
        reason: 'Matches Academics + #dsa',
      },
    ],
    ...overrides,
  };
}

function makeThreadScan(): ThreadContextScanDTO {
  return {
    targetPostId: 'p3',
    defaultProvider: 'groq',
    userContextIncluded: true,
    providers: {
      groq: {
        provider: 'groq',
        totalBudget: 2800,
        usedChars: 1450,
        sections: {
          userContext: 320,
          rootQuote: 240,
          siblings: 180,
          tier2: 400,
          tier1: 210,
          trigger: 100,
        },
        roles: {
          p1: 'root',
          p2: 'tier1',
          p3: 'trigger',
          p4: 'dropped',
        },
        checkpointSummary: 'Thread discusses DP on trees.',
        checkpointMode: 'llm',
        checkpointPostId: 'p2',
        siblingPostIds: [],
        droppedPostIds: ['p4'],
        userContextPreview: '<user_context>Focus: Academics, #dsa</user_context>',
      },
      gemini: {
        provider: 'gemini',
        totalBudget: 6000,
        usedChars: 1650,
        sections: {
          userContext: 320,
          rootQuote: 240,
          siblings: 180,
          tier2: 600,
          tier1: 210,
          trigger: 100,
        },
        roles: {
          p1: 'root',
          p2: 'tier1',
          p3: 'trigger',
        },
        checkpointSummary: 'Thread discusses DP on trees.',
        checkpointMode: 'llm',
        checkpointPostId: 'p2',
        siblingPostIds: [],
        droppedPostIds: [],
        userContextPreview: '<user_context>Focus: Academics, #dsa</user_context>',
      },
      openrouter: {
        provider: 'openrouter',
        totalBudget: 6400,
        usedChars: 1650,
        sections: {
          userContext: 320,
          rootQuote: 240,
          siblings: 180,
          tier2: 600,
          tier1: 210,
          trigger: 100,
        },
        roles: {
          p1: 'root',
          p2: 'tier1',
          p3: 'trigger',
        },
        checkpointSummary: 'Thread discusses DP on trees.',
        checkpointMode: 'llm',
        checkpointPostId: 'p2',
        siblingPostIds: [],
        droppedPostIds: [],
        userContextPreview: '<user_context>Focus: Academics, #dsa</user_context>',
      },
    },
  };
}

describe('Dual MRI Scans & Personalization UI', () => {
  it('renders PostCard feedReason, mriRole badges, and GrokXRayPill Personalized/Inspect Context', () => {
    const onInspectContext = vi.fn();
    const post: PostDTO = {
      id: 'p-ai',
      author: { id: 'ai1', handle: 'grok', name: 'Grok', isAI: true, aiTag: 'grok' },
      content: 'Here is a breakdown of segment trees.',
      deleted: false,
      parentPostId: null,
      rootPostId: null,
      repostOf: null,
      channel: 'academics',
      hashtags: ['dsa'],
      mentions: [],
      likesCount: 3,
      repostsCount: 0,
      repliesCount: 1,
      bookmarksCount: 0,
      views: 42,
      likedByMe: false,
      repostedByMe: false,
      bookmarkedByMe: false,
      feedReason: 'Matches Academics & #dsa',
      aiMeta: {
        triggerTag: 'grok',
        providerUsed: 'groq',
        modelUsed: 'llama-3.3-70b',
        category: 'coding',
        routingReason: 'Coding query',
        stickinessApplied: false,
        fallbackUsed: false,
        fallbackChain: ['groq', 'gemini'],
        contextTurns: 2,
        siblingCount: 0,
        checkpointMode: 'none',
        contextChars: 900,
        promptTokens: 200,
        completionTokens: 120,
        latencyMs: 310,
        cacheHit: false,
        userContextApplied: true,
        userContextChars: 320,
      },
      createdAt: '2026-12-23T08:00:00.000Z',
    };

    const { rerender } = render(
      <MemoryRouter>
        <PostCard post={post} mriRole="root" onInspectContext={onInspectContext} />
      </MemoryRouter>,
    );

    expect(screen.getByText('Matches Academics & #dsa')).toBeTruthy();
    expect(screen.getByText('Pinned Root')).toBeTruthy();
    expect(screen.getByText('Personalized')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /inspect context/i }));
    expect(onInspectContext).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter>
        <PostCard post={post} mriRole="dropped" />
      </MemoryRouter>,
    );
    expect(screen.getByText('Outside Budget')).toBeTruthy();
  });

  it('switches provider budgets in ThreadMRIBar with 0 API calls and expands checkpoint/user context', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const onClose = vi.fn();
    const scan = makeThreadScan();

    function Wrapper() {
      const [provider, setProvider] = useState<ProviderId>(scan.defaultProvider);
      return (
        <ThreadMRIBar
          scan={scan}
          selectedProvider={provider}
          onSelectProvider={setProvider}
          onClose={onClose}
        />
      );
    }

    render(<Wrapper />);

    expect(screen.getByText('Live packing preview against current thread')).toBeTruthy();
    expect(screen.getByText('1450')).toBeTruthy();
    expect(screen.getByText('1 outside budget')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Gemini 6k' }));
    expect(screen.getByText('1650')).toBeTruthy();
    expect(screen.queryByText('1 outside budget')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /checkpoint & user context/i }));
    expect(screen.getByText('Thread discusses DP on trees.')).toBeTruthy();
    expect(screen.getByText('rollNumber never included')).toBeTruthy();
    expect(screen.getByText('<user_context>Focus: Academics, #dsa</user_context>')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close Context MRI' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides My Algorithm tab for non-owner and AI profiles, and shows it only for owner', async () => {
    window.localStorage.setItem(USER_ID_STORAGE_KEY, OWNER_USER.id);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/auth/me')) {
        return new Response(JSON.stringify({ user: OWNER_USER }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/users/suggestions')) {
        return new Response(JSON.stringify({ users: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/feed') || url.includes('/api/trends') || url.includes('/api/news')) {
        return new Response(JSON.stringify({ posts: [], trends: [], news: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/users/arjun')) {
        return new Response(JSON.stringify({ user: OTHER_USER, posts: [], tab: 'posts' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/users/grok')) {
        return new Response(JSON.stringify({ user: AI_USER, posts: [], tab: 'replies' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/users/gotham')) {
        return new Response(JSON.stringify({ user: OWNER_USER, posts: [], tab: 'posts' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/users/me/context')) {
        return new Response(JSON.stringify(makeMRI()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    // 1. Non-owner profile -> hidden
    render(
      <MemoryRouter initialEntries={['/profile/arjun']}>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <Routes>
                <Route path="/profile/:handle" element={<Profile />} />
              </Routes>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    await screen.findByText('@arjun');
    expect(screen.queryByRole('button', { name: 'My Algorithm' })).toBeNull();
    cleanup();

    // 2. AI profile -> hidden
    render(
      <MemoryRouter initialEntries={['/profile/grok']}>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <Routes>
                <Route path="/profile/:handle" element={<Profile />} />
              </Routes>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    await screen.findByText('@grok');
    expect(screen.queryByRole('button', { name: 'My Algorithm' })).toBeNull();
    cleanup();

    // 3. Owner profile -> visible
    render(
      <MemoryRouter initialEntries={['/profile/gotham']}>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <Routes>
                <Route path="/profile/:handle" element={<Profile />} />
              </Routes>
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    const algoTabBtn = await screen.findByRole('button', { name: 'My Algorithm' });
    fireEvent.click(algoTabBtn);
    await screen.findByText('Personalization Controls');
  });

  it('supports AlgorithmMRITab toggles, mute/unmute, 429 refresh, reset modal, SVG graph click, safe Markdown, and copy/download', async () => {
    let currentMRI = makeMRI();
    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: clipboardWrite },
      configurable: true,
    });
    const createObjectUrlSpy = vi.fn().mockReturnValue('blob:test');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectUrlSpy,
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectUrlSpy,
      configurable: true,
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/users/me/context' && method === 'GET') {
        return new Response(JSON.stringify(currentMRI), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/users/me/context/settings' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const nextSettings = { ...currentMRI.settings, ...body };
        const mutedSet = new Set<string>(nextSettings.mutedKeys);
        const base = makeMRI();
        currentMRI = {
          ...currentMRI,
          settings: nextSettings,
          tier2: {
            ...currentMRI.tier2,
            topChannels: base.tier2.topChannels.filter(
              (c) => !mutedSet.has(`channel:${c.key.toLowerCase()}`),
            ),
            topHashtags: base.tier2.topHashtags.filter(
              (t) => !mutedSet.has(`tag:${t.key.toLowerCase()}`),
            ),
          },
        };
        return new Response(JSON.stringify(currentMRI), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/api/users/me/context/refresh' && method === 'POST') {
        return new Response(
          JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Refresh rate-limited' } }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url === '/api/users/me/context' && method === 'DELETE') {
        currentMRI = makeMRI({
          tier1: { ...currentMRI.tier1, source: 'mongo_fallback', events: [] },
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const { container } = render(
      <ToastProvider>
        <AlgorithmMRITab userHandle="gotham" />
      </ToastProvider>,
    );

    await screen.findByText('Personalization Controls');

    // Safe Markdown rendering: no script tag, no javascript: link, valid https link present
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    const docsLink = screen.getByRole('link', { name: 'Docs' });
    expect(docsLink.getAttribute('href')).toBe('https://example.com');
    expect(screen.getByText('Groq AI')).toBeTruthy();
    expect(screen.getByText('Redis live')).toBeTruthy();

    // Toggles
    const feedSwitch = screen.getByRole('switch', { name: 'Personalize Feed' });
    fireEvent.click(feedSwitch);
    await waitFor(() => expect(feedSwitch.getAttribute('aria-checked')).toBe('false'));

    // Mute channel & hashtag
    fireEvent.click(screen.getByRole('button', { name: 'Mute Academics' }));
    await screen.findByRole('button', { name: 'Unmute Academics' });
    fireEvent.click(screen.getByRole('button', { name: 'Mute #dsa' }));
    await screen.findByRole('button', { name: 'Unmute #dsa' });

    // SVG graph node click
    const svg = screen.getByRole('img', { name: 'User interest graph' });
    const circles = svg.querySelectorAll('circle');
    expect(circles.length).toBe(3);
    fireEvent.click(circles[1]!);
    expect(screen.getByText('Academics (channel)')).toBeTruthy();
    expect(screen.getByText(/4 signals/)).toBeTruthy();

    // Copy & Download .md
    fireEvent.click(screen.getByRole('button', { name: /copy \.md/i }));
    await waitFor(() => expect(clipboardWrite).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /download \.md/i }));
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1);

    // Refresh 429 handling
    fireEvent.click(screen.getByRole('button', { name: /refresh dossier/i }));
    await waitFor(() => expect(screen.getAllByText('Refresh rate-limited').length).toBeGreaterThan(0));

    // Reset Graph modal + confirm
    fireEvent.click(screen.getByRole('button', { name: /reset graph/i }));
    const dialog = await screen.findByRole('dialog');
    const confirmBtn = within(dialog).getByRole('button', { name: 'Reset Graph' });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([u, i]) => u === '/api/users/me/context' && i?.method === 'DELETE',
        ),
      ).toBe(true);
    });
    await screen.findByText('Mongo fallback');
  });

  it('shows "For you" chip on personalized trends in Explore', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/trends')) {
        return new Response(
          JSON.stringify({
            trends: [
              { tag: 'dsa', count: 12, category: 'Academics', personalized: true },
              { tag: 'mess', count: 8, category: 'Hostels', personalized: false },
            ],
            news: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ posts: [], news: [], users: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(
      <MemoryRouter initialEntries={['/explore']}>
        <ToastProvider>
          <AuthProvider>
            <FeedProvider>
              <Explore />
            </FeedProvider>
          </AuthProvider>
        </ToastProvider>
      </MemoryRouter>,
    );

    await screen.findByText('#dsa');
    expect(screen.getAllByText('For you')).toHaveLength(1);
  });

  it('renders capitalized GrokXRayPill badges, token breakdown, and ThreadMRIBar un-stick behavior', () => {
    render(
      <GrokXRayPill
        meta={{
          triggerTag: 'grok',
          providerUsed: 'groq',
          modelUsed: 'openai/gpt-oss-20b',
          category: 'quick_qa',
          routingReason: 'Quick Q&A routed to Groq',
          stickinessApplied: false,
          fallbackUsed: true,
          fallbackChain: ['gemini'],
          contextTurns: 1,
          siblingCount: 0,
          checkpointMode: 'heuristic',
          contextChars: 1200,
          promptTokens: 300,
          completionTokens: 80,
          latencyMs: 420,
          cacheHit: true,
          userContextApplied: true,
          userContextChars: 169,
        }}
      />,
    );

    const pillBtn = screen.getByRole('button', { name: /openai\/gpt-oss-20b/i });
    expect(pillBtn.textContent).toContain('Quick Q&A');
    expect(pillBtn.textContent).toContain('Cached');
    expect(pillBtn.textContent).toContain('Fallback');
    expect(pillBtn.textContent).toContain('Personalized');

    fireEvent.click(pillBtn);
    expect(screen.getByText('Heuristic')).toBeTruthy();
    expect(screen.getByText('300 in / 80 out')).toBeTruthy();
    expect(screen.getByText('1,200 chars')).toBeTruthy();
    expect(screen.getByText('169 chars')).toBeTruthy();
    cleanup();

    const scan = makeThreadScan();
    function MRIHarness() {
      const [provider, setProvider] = useState<ProviderId>('gemini');
      return (
        <ThreadMRIBar
          scan={scan}
          selectedProvider={provider}
          onSelectProvider={setProvider}
          onClose={() => {}}
        />
      );
    }

    render(<MRIHarness />);
    const section = screen.getByRole('region', { name: 'Thread Context MRI' });
    expect(section.className).toContain('sticky');
    expect(screen.getByText('~413 tokens')).toBeTruthy();
    expect(screen.getByText('4,350 left')).toBeTruthy();
    expect(screen.getByText('All 3 fit')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /checkpoint & user context/i }));
    expect(section.className).toContain('relative');
    expect(section.className).not.toContain('sticky');
  });

  it('displays People You Engage With, neighbor names on graph edges, and clean negative signal labels in AlgorithmMRITab', async () => {
    const mri = makeMRI({
      tier1: {
        source: 'redis',
        windowSize: 30,
        events: [
          {
            id: 'e-unlike',
            type: 'unlike',
            weight: -3,
            channel: 'academics',
            targetHandle: 'acad_office',
            hashtags: ['winter2027'],
            createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
          },
          {
            id: 'e-ai',
            type: 'ai_prompt',
            weight: 4,
            aiCategory: 'quick_qa',
            hashtags: [],
            createdAt: new Date(Date.now() - 2 * 60_000).toISOString(),
          },
        ],
        staticFlair: { branch: 'CSE', hostel: 'Kapili' },
        bio: 'CSE student',
      },
    });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(mri), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    render(
      <ToastProvider>
        <AlgorithmMRITab userHandle="gotham" />
      </ToastProvider>,
    );

    const peopleHeading = await screen.findByText('People You Engage With');
    expect(within(peopleHeading.parentElement!).getByText('@arjun')).toBeTruthy();
    expect(screen.getByText('Unliked')).toBeTruthy();
    expect(screen.getByText('-3')).toBeTruthy();
    expect(screen.queryByText('+-3')).toBeNull();
    expect(screen.getByText('Asked AI')).toBeTruthy();

    const svg = screen.getByRole('img', { name: 'User interest graph' });
    fireEvent.click(svg.querySelectorAll('circle')[2]!);
    expect(screen.getByText(/Topic · You · 6\.0 · 3 signals/)).toBeTruthy();
  });
});
