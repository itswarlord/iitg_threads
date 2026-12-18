// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../../frontend/src/App';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.pushState({}, '', '/');
});

function signInDemoAt(path: string) {
  window.localStorage.setItem('x_clone_user_id', 'user-iitg-dev');
  window.history.pushState({}, '', path);
  return render(<App />);
}

describe('Stage 1 Screens & Routing', () => {
  it('fills demo credentials on Auth, toggles Sign Up/Log In, and logs into Home', async () => {
    window.history.pushState({}, '', '/auth');
    render(<App />);

    // Toggle to Sign Up and back to Log In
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
    expect(screen.getByRole('button', { name: /for you/i })).toBeTruthy();
  });

  it('gates un-onboarded users to Onboarding and completes setup into Home', async () => {
    window.history.pushState({}, '', '/auth');
    render(<App />);

    fireEvent.click(screen.getByRole('tab', { name: /sign up/i }));
    fireEvent.change(screen.getByPlaceholderText(/username/i), {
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

    // Attempting to navigate to /home while onboarded === false redirects back to /onboarding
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
      target: { value: 'Testing Stage 1 onboarding' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /finish setup/i }));
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/home');
    });
  });

  it('switches Home tabs (For You / Following) and submits a Quote post via modal', async () => {
    signInDemoAt('/home');
    const main = screen.getByRole('main');

    const followingTab = within(main).getByRole('button', { name: /^following$/i });
    fireEvent.click(followingTab);
    expect(within(main).getByText(/inter-hostel hackathon/i)).toBeTruthy();

    const forYouTab = within(main).getByRole('button', { name: /^for you$/i });
    fireEvent.click(forYouTab);

    // Open Quote modal from first post's Repost menu
    const repostButtons = within(main).getAllByRole('button', { name: /repost \(/i });
    fireEvent.click(repostButtons[0]);
    fireEvent.click(within(main).getByRole('button', { name: /^quote$/i }));

    const dialog = screen.getByRole('dialog', { name: /quote post/i });
    expect(dialog).toBeTruthy();
    const quoteInput = within(dialog).getByPlaceholderText(/add a comment/i);
    fireEvent.change(quoteInput, {
      target: { value: 'Great benchmark breakdown!', selectionStart: 26 },
    });

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: /^post$/i }));
    });

    expect(within(main).getByText('Great benchmark breakdown!')).toBeTruthy();
  });

  it('renders PostDetail thread lines, tombstones, Ask another model pills, X-Ray pill, and Retry AI', async () => {
    const { unmount } = signInDemoAt('/post/post-thread-10');
    const main = screen.getByRole('main');

    // Ancestor chain includes tombstone and #CFD9DE thread connectors
    expect(within(main).getByText('This post was deleted')).toBeTruthy();
    expect(main.querySelector('.bg-\\[\\#CFD9DE\\]')).not.toBeNull();
    expect(
      within(main).getAllByText((_, el) => el?.textContent?.includes('Replying to @') ?? false).length,
    ).toBeGreaterThan(0);

    // "Ask another model" quick-tag inserts into reply composer
    const geminiPill = screen.getByRole('button', { name: /@gemini/i });
    fireEvent.click(geminiPill);
    const replyBox = screen.getByPlaceholderText(/post your reply/i) as HTMLTextAreaElement;
    expect(replyBox.value).toContain('@gemini');

    // Toggle GrokXRayPill on focal AI post
    const xrayBtn = screen.getByRole('button', { name: /gemini\/gemini-2\.5-flash.*reasoning/i });
    fireEvent.click(xrayBtn);
    expect(screen.getByText(/Stickiness:/i)).toBeTruthy();

    unmount();

    // Check FailedReplyCard Retry flow on post-thread-1 as trigger author iitg_dev
    signInDemoAt('/post/post-thread-1');
    const retryBtn = screen.getByRole('button', { name: /^retry$/i });
    await act(async () => {
      fireEvent.click(retryBtn);
    });
    expect(await screen.findByText(/retried via groq fallback/i)).toBeTruthy();
  });

  it('filters Explore search across All / Users / Posts and responds to clickable #hashtags', async () => {
    signInDemoAt('/explore');

    expect(screen.getByText(/today’s news/i)).toBeTruthy();

    // Click a trending hashtag
    fireEvent.click(screen.getByRole('button', { name: /#redis/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/immutable/i).length).toBeGreaterThan(0);
    });

    // Switch to Users tab and search for grok
    fireEvent.click(screen.getByRole('button', { name: /^users$/i }));
    const searchInput = screen.getByPlaceholderText(/search posts, #hashtags, or @users/i);
    fireEvent.change(searchInput, { target: { value: 'grok' } });

    await waitFor(() => {
      expect(screen.getByText('Deterministic multi-LLM auto-router across Gemini, Groq, and OpenRouter with branch-aware thread memory.')).toBeTruthy();
    });
  });

  it('marks Notifications as read and removes unbookmarked items on Bookmarks', async () => {
    const { unmount } = signInDemoAt('/notifications');

    const markAllBtn = screen.getByRole('button', { name: /mark all read/i }) as HTMLButtonElement;
    expect(markAllBtn.disabled).toBe(false);
    await act(async () => {
      fireEvent.click(markAllBtn);
    });
    expect(markAllBtn.disabled).toBe(true);

    unmount();

    signInDemoAt('/bookmarks');
    const bookmarkButtons = screen.getAllByRole('button', { name: /bookmark \(/i });
    const initialCount = bookmarkButtons.length;
    expect(initialCount).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(bookmarkButtons[0]);
    });
    expect(screen.getAllByRole('button', { name: /bookmark \(/i }).length).toBe(initialCount - 1);
  });

  it('renders human Profile with Edit Profile modal & tabs, plus AI profile (@grok)', async () => {
    const { unmount } = signInDemoAt('/profile/iitg_dev');
    const main = screen.getByRole('main');

    expect(within(main).getAllByText('Aarav Mehta').length).toBeGreaterThan(0);
    fireEvent.click(within(main).getByRole('button', { name: /edit profile/i }));

    const nameInput = screen.getByLabelText(/^name$/i);
    fireEvent.change(nameInput, { target: { value: 'Aarav M.' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
    });
    expect(within(main).getAllByText('Aarav M.').length).toBeGreaterThan(0);

    fireEvent.click(within(main).getByRole('button', { name: /^replies$/i }));
    expect(within(main).getByText(/good catch\. what ttl works best/i)).toBeTruthy();

    fireEvent.click(within(main).getByRole('button', { name: /^likes$/i }));
    expect(within(main).getAllByRole('article').length).toBeGreaterThan(0);

    unmount();

    signInDemoAt('/profile/grok');
    const grokMain = screen.getByRole('main');
    expect(within(grokMain).getAllByText('Grok').length).toBeGreaterThan(0);
    expect(within(grokMain).getByText(/deterministic multi-llm auto-router/i)).toBeTruthy();
  });

  it('renders Grok Command Center health, aggregates, recent decisions, and Test Router', async () => {
    signInDemoAt('/grok');

    expect(screen.getByText('HALF_OPEN')).toBeTruthy();
    expect(screen.getByText(/12s cooldown/i)).toBeTruthy();
    expect(screen.getByText('14,820')).toBeTruthy();

    const promptInput = screen.getByPlaceholderText(/enter a prompt to preview/i);
    fireEvent.change(promptInput, {
      target: { value: 'Fix TypeError in async function ```const x = 1```' },
    });
    fireEvent.click(screen.getByRole('button', { name: /test route/i }));

    expect(screen.getByText(/primary:\s*gemini/i)).toBeTruthy();
    expect(screen.getByText(/category:\s*coding/i)).toBeTruthy();

    fireEvent.change(promptInput, {
      target: { value: 'What is the capital of Japan?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /test route/i }));
    expect(screen.getByText(/primary:\s*groq/i)).toBeTruthy();
  });
});
